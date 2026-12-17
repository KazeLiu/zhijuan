import { randomUUID } from 'node:crypto'
import { BANK_QUESTION_TYPE_LABELS, BANK_QUESTION_TYPES } from '../../../../shared/types/question-bank'
import { QUESTION_CONVERSION_LIMIT, type ConversionDiagnostics, type ConversionOutput } from '../../../../shared/utils/question-conversion'
import { requestChatCompletion } from '../../../ai/client'
import { parseConversionResponse } from '../../../services/question-conversion'
import { readModelConfig } from '../../../services/settings'
import { requireAdmin } from '../../../services/session'
import { useDb } from '../../../utils/db'
import { ApiFailure, failFrom, ok, throwApi } from '../../../utils/respond'
import { isPlainObject, readJsonObject } from '../../../utils/validate'

let converting = false
// 转录任务使用低温度，减少模型默认采样带来的波动。
const CONVERSION_TEMPERATURE = 0.1

export default defineEventHandler(async (event) => {
  try {
    requireAdmin(event, Date.now())
    const { questions, answers, prompt, type, includeOutput = false, pass } = await readJsonObject(event)
    if (typeof questions !== 'string' || !questions.trim() || questions.length > QUESTION_CONVERSION_LIMIT ||
      typeof answers !== 'string' || !answers.trim() || answers.length > QUESTION_CONVERSION_LIMIT) {
      throwApi('VALIDATION_FAILED', '请分别填写题目原文和标准答案，每栏最多 50,000 字符')
    }
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000) {
      throwApi('VALIDATION_FAILED', '请填写转换提示词，最多 8,000 字符')
    }
    const selected = BANK_QUESTION_TYPES.find((item) => item === type)
    if (type !== undefined && !selected) throwApi('VALIDATION_FAILED', '请选择本批题目的题型')
    if (typeof includeOutput !== 'boolean') throwApi('VALIDATION_FAILED', 'includeOutput 应为布尔值')
    if (pass !== undefined && pass !== 1 && pass !== 2) throwApi('VALIDATION_FAILED', 'pass 应为 1 或 2')
    if (converting) throwApi('JOB_BUSY', '另一条转换请求仍在生成，请稍后重试本次')

    const { config, missing } = readModelConfig(useDb())
    if (!config) throwApi('MODEL_NOT_CONFIGURED', '请先在「模型设置」填写并保存接口地址和模型 ID', { missing })

    const system = selected ? `本批题型：${BANK_QUESTION_TYPE_LABELS[selected]}。\n${prompt}` : prompt
    const user = `【题目原文】\n${questions}\n\n【标准答案】\n${answers}`
    const diagnostics: ConversionDiagnostics = {
      id: randomUUID(), pass, startedAt: new Date().toISOString(), durationMs: 0,
      model: config.modelId, questionsChars: questions.length, answersChars: answers.length,
      systemChars: system.length, userMessageChars: user.length,
      temperature: CONVERSION_TEMPERATURE, thinkingLevel: config.thinkingLevel, completion: { attempts: [] },
    }
    const started = performance.now()
    let output: string | undefined
    converting = true
    try {
      output = await requestChatCompletion(config, [{ role: 'system', content: system }, { role: 'user', content: user }],
        { temperature: diagnostics.temperature, trace: diagnostics.completion })
      const rows = parseConversionResponse(output, includeOutput)
      diagnostics.rowCount = rows.length
      return includeOutput ? ok<ConversionOutput>(event, { output, rows, diagnostics }) : ok(event, rows)
    } catch (error) {
      diagnostics.errorCode = error instanceof ApiFailure ? error.code : 'INTERNAL_ERROR'
      if (includeOutput && error instanceof ApiFailure) {
        throwApi(error.code, error.message, {
          ...(isPlainObject(error.details) ? error.details : {}),
          ...(output !== undefined ? { output } : {}), diagnostics,
        })
      }
      throw error
    } finally {
      converting = false
      diagnostics.durationMs = Math.round(performance.now() - started)
      console.info('[question-conversion]', JSON.stringify(diagnostics))
    }
  } catch (error) { return failFrom(event, error) }
})
