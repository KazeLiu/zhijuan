import { MODEL_REQUEST_TIMEOUT_MS } from '../../shared/constants'
import type { ThinkingLevel } from '../../shared/types/admin'
import type { CompletionTrace } from '../../shared/utils/question-conversion'
import { throwApi } from '../utils/respond'

export interface ModelConfig {
  baseUrl: string
  apiKey: string
  modelId: string
  thinkingLevel: ThinkingLevel
}

interface ChatMessage {
  role: 'system' | 'user'
  content: string
}

interface ChatCompletionOptions {
  timeoutMs?: number
  temperature?: number
  trace?: CompletionTrace
}

// Compatibility with the vLLM/Qwen providers supported by the old client.
const reasoningEffort = { low: 'low', medium: 'medium', high: 'xhigh' } as const
const thinkingUnsupported = new Set<string>()

export function normalizeBaseUrl(raw: string): string {
  let url: URL
  try { url = new URL(raw) }
  catch { throwApi('INVALID_BASE_URL', '模型接口地址必须是合法的 HTTP(S) URL') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throwApi('INVALID_BASE_URL', '模型接口地址只需填写 HTTP(S) 基地址，例如以 /v1 结尾的地址')
  }
  return url.href.replace(/\/+$/u, '')
}

function connectionError(error: unknown): never {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    throwApi('UPSTREAM_TIMEOUT', '模型服务响应超时，请缩小批次后重试')
  }
  throwApi('UPSTREAM_ERROR', '无法连接模型服务，请检查接口地址与网络')
}

function checkStatus(status: number) {
  if (status === 401 || status === 403) throwApi('UPSTREAM_AUTH', '模型服务鉴权失败，请检查 API Key')
  if (status === 429) throwApi('UPSTREAM_RATE_LIMIT', '模型服务限流，请稍后重试')
  if (status < 200 || status >= 300) throwApi('UPSTREAM_ERROR', `模型服务返回 HTTP ${status}，请检查接口地址、模型 ID 与服务状态`)
}

export async function listModels({ baseUrl, apiKey }: Pick<ModelConfig, 'baseUrl' | 'apiKey'>): Promise<string[]> {
  const url = `${normalizeBaseUrl(baseUrl)}/models`
  let response: Response
  let text: string
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(60_000), redirect: 'error',
      headers: { Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    })
    text = await response.text()
  } catch (error) { connectionError(error) }
  checkStatus(response.status)
  let body: { data?: unknown } | null
  try { body = JSON.parse(text) }
  catch { throwApi('UPSTREAM_INVALID_RESPONSE', '模型服务返回的响应不是合法 JSON') }
  if (!Array.isArray(body?.data)) throwApi('UPSTREAM_INVALID_RESPONSE', '模型清单缺少 data 数组')
  const ids = new Set<string>()
  for (const item of body.data as unknown[]) {
    if (item && typeof item === 'object' && 'id' in item && typeof item.id === 'string' && item.id.trim()) ids.add(item.id.trim())
  }
  return [...ids].sort((a, b) => a.localeCompare(b))
}

/** 复用旧客户端的 OpenAI 兼容协议，仅保留转换页使用的非流式补全。 */
export async function requestChatCompletion(
  config: ModelConfig, messages: ChatMessage[], { timeoutMs = MODEL_REQUEST_TIMEOUT_MS, temperature, trace }: ChatCompletionOptions = {},
): Promise<string> {
  const { baseUrl, modelId, apiKey, thinkingLevel } = config
  const signal = AbortSignal.timeout(timeoutMs)
  async function send(withThinking: boolean) {
    const thinkingEnabled = withThinking ? thinkingLevel !== 'off' : undefined
    const effort = thinkingEnabled && thinkingLevel !== 'off' ? reasoningEffort[thinkingLevel] : undefined
    const body = { model: modelId, messages, stream: false,
      temperature,
      ...(thinkingEnabled !== undefined ? { chat_template_kwargs: { enable_thinking: thinkingEnabled } } : {}),
      reasoning_effort: effort,
    }
    const started = performance.now()
    const attempt: CompletionTrace['attempts'][number] = { durationMs: 0, thinkingEnabled, reasoningEffort: effort }
    trace?.attempts.push(attempt)
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST', signal, redirect: 'error',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify(body),
      })
      attempt.httpStatus = response.status
      attempt.requestId = response.headers.get('x-request-id') ?? undefined
      return { status: response.status, text: await response.text() }
    } catch (error) { connectionError(error) }
    finally { attempt.durationMs = Math.round(performance.now() - started) }
  }

  const withThinking = !thinkingUnsupported.has(baseUrl)
  let response = await send(withThinking)
  if (withThinking && response.status === 400 && /chat_template_kwargs|reasoning_effort/u.test(response.text)) {
    thinkingUnsupported.add(baseUrl)
    response = await send(false)
  }
  checkStatus(response.status)

  let body: {
    id?: unknown
    model?: unknown
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown }
    choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }>
  } | null
  try { body = JSON.parse(response.text) }
  catch { throwApi('UPSTREAM_INVALID_RESPONSE', '模型服务返回的响应不是合法 JSON') }
  const choice = Array.isArray(body?.choices) ? body.choices[0] : undefined
  if (trace) {
    if (typeof body?.id === 'string') trace.completionId = body.id
    if (typeof body?.model === 'string') trace.responseModel = body.model
    if (typeof choice?.finish_reason === 'string') trace.finishReason = choice.finish_reason
    if (typeof body?.usage?.prompt_tokens === 'number') trace.promptTokens = body.usage.prompt_tokens
    if (typeof body?.usage?.completion_tokens === 'number') trace.completionTokens = body.usage.completion_tokens
  }
  const content = choice?.message?.content
  if (choice?.finish_reason === 'length') {
    throwApi('UPSTREAM_INVALID_RESPONSE', '模型输出达到长度上限，请将题目和答案分批后重试',
      typeof content === 'string' && content.trim() ? { output: content } : undefined)
  }
  if (typeof content !== 'string' || !content.trim()) throwApi('UPSTREAM_INVALID_RESPONSE', '模型没有返回正文')
  return content
}
