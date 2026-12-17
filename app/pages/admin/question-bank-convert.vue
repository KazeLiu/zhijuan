<script setup lang="ts">
import { BANK_QUESTION_TYPE_LABELS, type BankImportResult, type BankQuestionType } from '#shared/types'
import {
  CONVERSION_FIELDS, QUESTION_CONVERSION_LIMIT, conversionFields, questionConversionPrompt,
  type ConversionDiagnostics, type ConversionField, type ConversionOutput, type ConversionQuestion, type ConversionRow,
} from '#shared/utils/question-conversion'
import { ApiClientError } from '~/composables/useApi'
import { conversionPreview, displayConversionField, reviewConversions, type ConversionReviewRow } from '~/utils/questionConversion'

definePageMeta({ layout: 'admin' })
useHead({ title: '知卷 · 题目转 JSON' })

const questions = ref('')
const answers = ref('')
const typeOrder = ['fill_blank', 'true_false', 'single_choice', 'multiple_choice', 'scenario'] as const satisfies readonly BankQuestionType[]
const activeType = ref<BankQuestionType | null>(null)
const promptType = ref<BankQuestionType>('fill_blank')
const customPrompts = reactive<Partial<Record<BankQuestionType, string>>>({})
function promptFor(type: BankQuestionType) { return customPrompts[type] ?? questionConversionPrompt(type) }
const prompt = computed({
  get: () => promptFor(promptType.value),
  set: (value: string) => {
    const type = promptType.value
    if (value === promptFor(type)) return
    customPrompts[type] = value
    if (type === activeType.value) clearConversion()
  },
})
const stage = ref<0 | 1 | 2>(0)
const first = shallowRef<ConversionRow[] | null>(null)
const second = shallowRef<ConversionRow[] | null>(null)
const passes = [{ index: 1, label: '第一次' }, { index: 2, label: '第二次' }] as const
interface ModelRunView { output?: string; diagnostics?: ConversionDiagnostics }
const modelRuns = reactive<Record<1 | 2, ModelRunView | null>>({ 1: null, 2: null })
const requestDetails = computed(() => passes.map((pass) => ({ ...pass, trace: modelRuns[pass.index]?.diagnostics })))
const requestLog = ref<ConversionDiagnostics[]>([])
const conversionError = ref('')
const rows = ref<ConversionReviewRow[]>([])
const onlyIssues = ref(false)
const expanded = ref('')
const result = shallowRef<BankImportResult | null>(null)
const checking = ref(false)
const committing = ref(false)
const importError = ref('')
const jsonOpen = ref(false)
const jsonBox = ref<HTMLTextAreaElement | null>(null)
const copyContent = ref({ label: 'JSON', text: '' })
const editor = ref<{ row: ConversionReviewRow; values: Record<ConversionField, string> } | null>(null)
const editorError = ref('')
let previewVersion = 0
let disposed = false
onScopeDispose(() => { disposed = true })

const pendingCount = computed(() => rows.value.filter((row) => row.pending).length)
const excludedCount = computed(() => rows.value.filter((row) => !row.pending && !row.current).length)
const runsAgree = computed(() => rows.value.every((row) => row.first && row.second && !row.differences.length))
const included = computed(() => rows.value.filter((row) => row.current !== null))
const json = computed(() => !pendingCount.value && included.value.length
  ? JSON.stringify(included.value.map((row) => row.current!.question), null, 2) : '')
const resultById = computed(() => new Map((result.value?.items ?? []).map((item) => [included.value[item.index - 1]?.id, item])))
const visibleRows = computed(() => onlyIssues.value ? rows.value.filter((row) => row.pending ||
  resultById.value.get(row.id)?.status === 'error' || row.id === expanded.value) : rows.value)
const allowedToGenerate = computed(() => Boolean(questions.value.trim() && answers.value.trim()) && !stage.value && !committing.value)
const retryPass = computed<1 | 2 | null>(() => {
  if (first.value?.length === 0 && second.value?.length) return 1
  if (second.value?.length === 0 && first.value?.length) return 2
  if (conversionError.value) return first.value === null ? 1 : 2
  return null
})
const emptyResultMessage = computed(() => {
  if (!first.value || !second.value || (first.value.length && second.value.length)) return ''
  if (!first.value.length && !second.value.length) return '两次都返回了空数组。请检查本批题型和原文，或拆小批后重新生成。'
  const empty = first.value.length ? '第二次' : '第一次'
  const kept = first.value.length ? '第一次' : '第二次'
  return `${empty}返回了空数组，${kept}的结果已保留。可以只重试${empty}，也可以逐题核对后采用。`
})
const generationStatus = computed(() => {
  if (stage.value === 1) return '第一次生成中…'
  if (stage.value === 2) return '第二次生成中…'
  if (first.value && !second.value) return `第一次返回 ${first.value.length} 项`
  if (second.value && !first.value) return `第二次返回 ${second.value.length} 项`
  return ''
})

function clearConversion() {
  activeType.value = null
  first.value = null; second.value = null; rows.value = []; conversionError.value = ''; expanded.value = ''; onlyIssues.value = false
  modelRuns[1] = null; modelRuns[2] = null
  requestLog.value = []
}
watch([questions, answers], clearConversion)

function recordRun(pass: 1 | 2, run: ModelRunView) {
  modelRuns[pass] = run
  if (run.diagnostics) requestLog.value.push(run.diagnostics)
}

async function generate(type: BankQuestionType) {
  const currentPrompt = promptFor(type)
  if (!allowedToGenerate.value || !currentPrompt.trim()) return
  const rerun = activeType.value === type ? retryPass.value : null
  if (rerun) {
    if (rerun === 1) first.value = null
    else second.value = null
    modelRuns[rerun] = null
    rows.value = []; expanded.value = ''; onlyIssues.value = false
  } else clearConversion()
  activeType.value = type
  promptType.value = type
  conversionError.value = ''
  const body = { type, questions: questions.value, answers: answers.value, prompt: currentPrompt, includeOutput: true }
  async function run(pass: 1 | 2) {
    stage.value = pass
    try {
      const response = await apiFetch<ConversionOutput>('/api/admin/question-bank/convert', { method: 'POST', body: { ...body, pass }, silent: true })
      recordRun(pass, { output: response.output, diagnostics: response.diagnostics })
      return response.rows
    } catch (cause) {
      const details = cause instanceof ApiClientError ? cause.details : null
      if (details && typeof details === 'object') {
        const output = 'output' in details && typeof details.output === 'string' ? details.output : undefined
        const diagnostics = 'diagnostics' in details && details.diagnostics && typeof details.diagnostics === 'object' &&
          'id' in details.diagnostics && typeof details.diagnostics.id === 'string' ? details.diagnostics as ConversionDiagnostics : undefined
        recordRun(pass, { output, diagnostics })
      }
      throw cause
    }
  }
  try {
    if (first.value === null) first.value = await run(1)
    if (disposed) return
    if (second.value === null) second.value = await run(2)
    if (disposed) return
    rows.value = reviewConversions(first.value, second.value)
    onlyIssues.value = pendingCount.value > 0
    expanded.value = rows.value.find((row) => row.pending)?.id ?? rows.value[0]?.id ?? ''
  } catch (cause) {
    conversionError.value = `第${stage.value === 1 ? '一' : '二'}次生成失败：${describeApiError(cause)}`
  } finally { stage.value = 0 }
}

async function checkImport() {
  const text = json.value
  if (!text) return
  const version = ++previewVersion
  checking.value = true; importError.value = ''; result.value = null
  try {
    const preview = await apiFetch<BankImportResult>('/api/admin/question-bank/import', { method: 'POST', body: { text, commit: false }, silent: true })
    if (version !== previewVersion || text !== json.value) return
    result.value = preview
    if (preview.errorCount) {
      onlyIssues.value = true
      expanded.value = included.value[(preview.issues[0]?.index ?? 1) - 1]?.id ?? expanded.value
    } else { onlyIssues.value = false }
  } catch (cause) {
    if (version === previewVersion && text === json.value) importError.value = describeApiError(cause, '题库校验失败')
  } finally { if (version === previewVersion) checking.value = false }
}

watch(json, (value) => {
  previewVersion++; checking.value = false; result.value = null; importError.value = ''
  if (value) void checkImport()
})

async function importQuestions() {
  if (!json.value || !result.value?.readyCount || result.value.errorCount || result.value.committed || checking.value || committing.value) return
  committing.value = true; importError.value = ''
  try {
    const imported = await apiFetch<BankImportResult>('/api/admin/question-bank/import', {
      method: 'POST', body: { text: json.value, commit: true }, silent: true,
    })
    result.value = imported
    if (imported.errorCount) {
      onlyIssues.value = true
      expanded.value = included.value[(imported.issues[0]?.index ?? 1) - 1]?.id ?? expanded.value
    }
  } catch (cause) { importError.value = describeApiError(cause, '导入失败') }
  finally { committing.value = false }
}

function choose(row: ConversionReviewRow, candidate: ConversionRow | null) {
  row.current = candidate
  row.pending = false
}

function keepBoth(row: ConversionReviewRow) {
  if (!row.pending || !row.first || !row.second) return
  choose(row, row.first)
  rows.value.splice(rows.value.indexOf(row) + 1, 0, {
    id: `kept-${row.id}`, second: row.second, current: row.second, differences: [], pending: false,
  })
}

function edit(row: ConversionReviewRow) {
  const candidate = row.current ?? row.first ?? row.second
  const draft = candidate?.question
  const values = { type: '', question: '', material: '', options: '', answer: '', explanation: '' }
  for (const field of conversionFields) {
    const value = draft?.[field]
    if (value !== undefined && value !== null) values[field] = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  }
  const normalizedType = candidate?.normalized?.type
  values.type = typeof normalizedType === 'string' ? normalizedType : BANK_QUESTION_TYPE_LABELS[values.type as keyof typeof BANK_QUESTION_TYPE_LABELS] ?? values.type
  const options = draft?.options
  if (Array.isArray(options) && options.every((option) => typeof option === 'string') &&
    !options.some((option) => /[\r\n]/u.test(option)) && !/^[\[{]/u.test(options[0]?.trimStart() ?? '')) {
    values.options = options.join('\n')
  }
  editor.value = { row, values }
  editorError.value = ''
}

function parseArray(text: string, label: string): unknown[] {
  let value: unknown
  try { value = JSON.parse(text) }
  catch { throw new Error(`${label}需要是合法的 JSON 数组`) }
  if (!Array.isArray(value)) throw new Error(`${label}需要是 JSON 数组`)
  return value
}

function saveEdit() {
  if (!editor.value) return
  const { row, values } = editor.value
  const { type, question, material, options, answer, explanation } = values
  const scenario = type === '情景题'
  const choice = type === '单选题' || type === '多选题'
  if (!Object.values(BANK_QUESTION_TYPE_LABELS).some((label) => label === type)) { editorError.value = '请选择题型'; return }
  try {
    const draft: ConversionQuestion = {
      type,
      question: scenario ? parseArray(question, '子题') : question,
      options: scenario ? parseArray(options, '选项') : choice
        ? (/^[\[{]/u.test(options.trimStart()) ? JSON.parse(options) as unknown : options.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean)) : [],
      answer: scenario || (type === '填空题' || type === '多选题') && answer.trimStart().startsWith('[')
        ? parseArray(answer, '标准答案') : answer.trim() || null,
      ...(scenario ? { material } : {}),
      ...(!scenario && explanation ? { explanation } : {}),
    }
    choose(row, { question: draft })
    editor.value = null
  } catch (cause) { editorError.value = describeApiError(cause) }
}

async function copyText(value: string, label: string) {
  if (!value) return
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); ElMessage.success(`已复制 ${label}`); return }
    catch { /* 内网 HTTP 或剪贴板权限受限时显示可复制的原文。 */ }
  }
  copyContent.value = { label, text: value }
  jsonOpen.value = true
}

function copyDiagnostics() {
  return copyText(JSON.stringify(requestLog.value, null, 2), '请求诊断')
}

function selectJson() { jsonBox.value?.focus(); jsonBox.value?.select() }
function fieldText(row: ConversionRow | null | undefined, field: ConversionField, compare = false) {
  const preview = conversionPreview(row)
  return displayConversionField(field, preview[field], compare && field === 'question' ? undefined : preview.type)
}
function previewFields(row: ConversionRow) {
  const preview = conversionPreview(row)
  return conversionFields.filter((field) => {
    const value = preview[field]
    return field === 'answer' || (Array.isArray(value) ? value.length > 0 : Boolean(value))
  })
}
function previewTitle(row: ConversionRow | null) {
  const preview = conversionPreview(row)
  return displayConversionField('question', preview.material ?? preview.question, preview.type)
}
</script>

<template>
  <section class="convert-page">
    <PageHeader title="题目转 JSON" back-to="/admin/question-bank" back-text="题库" />

    <el-card shadow="never" class="convert-page__input">
      <div class="convert-page__columns">
        <label class="convert-page__field">题目原文
          <el-input v-model="questions" type="textarea" :rows="9" :maxlength="QUESTION_CONVERSION_LIMIT" show-word-limit
            :disabled="!!stage || committing" aria-label="题目原文" placeholder="粘贴同一题型的原题，保留原顺序" />
        </label>
        <label class="convert-page__field">标准答案
          <el-input v-model="answers" type="textarea" :rows="9" :maxlength="QUESTION_CONVERSION_LIMIT" show-word-limit
            :disabled="!!stage || committing" aria-label="标准答案" placeholder="按原题顺序粘贴标准答案" />
        </label>
      </div>
      <div class="convert-page__actions" role="group" aria-label="按题型生成并比对">
        <el-button v-for="type in typeOrder" :key="type" type="primary" :plain="activeType !== type"
          :loading="!!stage && activeType === type" :disabled="!allowedToGenerate || customPrompts[type]?.trim() === ''"
          @click="generate(type)">生成{{ BANK_QUESTION_TYPE_LABELS[type] }}</el-button>
      </div>
      <p v-if="generationStatus" class="convert-page__progress zj-muted" aria-live="polite">{{ generationStatus }}</p>
      <details class="convert-page__prompt">
        <summary>查看提示词</summary>
        <el-radio-group v-model="promptType" class="convert-page__prompt-types" aria-label="提示词题型" :disabled="!!stage || committing">
          <el-radio-button v-for="type in typeOrder" :key="type" :value="type">{{ BANK_QUESTION_TYPE_LABELS[type] }}</el-radio-button>
        </el-radio-group>
        <el-input v-model="prompt" type="textarea" :rows="8" :maxlength="8000" :disabled="!!stage || committing" aria-label="转换提示词" />
      </details>
      <el-alert v-if="conversionError || emptyResultMessage" :type="conversionError ? 'error' : 'warning'"
        :title="conversionError || emptyResultMessage" :closable="false" show-icon>
        <el-button v-if="retryPass && activeType" link type="primary" :disabled="!allowedToGenerate" @click="activeType && generate(activeType)">
          {{ retryPass === 1 ? '重试第一次' : '重试第二次' }}
        </el-button>
      </el-alert>
      <details v-if="modelRuns[1]?.output !== undefined || modelRuns[2]?.output !== undefined" class="convert-page__output" :open="Boolean(conversionError || emptyResultMessage)">
        <summary>模型原始输出</summary>
        <div class="convert-page__columns">
          <label v-for="pass in passes" :key="pass.index" class="convert-page__field">{{ pass.label }}
            <textarea :value="modelRuns[pass.index]?.output ?? ''" readonly rows="8" class="convert-page__json" spellcheck="false"
              :aria-label="`${pass.label}模型原始输出`"
              :placeholder="stage === pass.index ? '生成中…' : conversionError && retryPass === pass.index ? '本次未收到模型正文' : '尚未生成'" />
          </label>
        </div>
      </details>
      <details v-if="requestLog.length" class="convert-page__output" :open="Boolean(conversionError || emptyResultMessage)">
        <summary>请求详情 <span class="zj-muted">{{ requestLog.length }} 条</span></summary>
        <div class="convert-page__columns">
          <section v-for="{ index, label, trace } in requestDetails" :key="index" class="convert-page__request">
            <div class="convert-page__status">
              <strong>{{ label }}</strong>
              <el-tag v-if="trace" size="small" :type="trace.errorCode ? 'danger' : trace.rowCount === 0 ? 'warning' : 'success'">
                {{ trace.errorCode ?? `返回 ${trace.rowCount} 项` }}
              </el-tag>
            </div>
            <dl v-if="trace" class="convert-page__preview">
              <dt>模型</dt><dd>{{ trace.model }}<template v-if="trace.completion.responseModel && trace.completion.responseModel !== trace.model"> → {{ trace.completion.responseModel }}</template></dd>
              <dt>请求正文字符数</dt><dd>题目 {{ trace.questionsChars }} · 答案 {{ trace.answersChars }} · 系统提示 {{ trace.systemChars }}</dd>
              <dt>请求温度</dt><dd>{{ trace.temperature }}</dd>
              <dt>输入 / 输出 token</dt><dd>{{ trace.completion.promptTokens ?? '—' }} / {{ trace.completion.completionTokens ?? '—' }}</dd>
              <dt>结束原因</dt><dd>{{ trace.completion.finishReason ?? '上游未返回' }}</dd>
              <dt>开始时间</dt><dd><time :datetime="trace.startedAt">{{ formatDateTimeSeconds(Date.parse(trace.startedAt), browserTimeZone()) }}</time></dd>
              <dt>总耗时</dt><dd>{{ trace.durationMs }} ms</dd>
              <dt>模型接口</dt>
              <dd>
                <div v-for="(attempt, offset) in trace.completion.attempts" :key="offset">
                  {{ attempt.httpStatus ? `HTTP ${attempt.httpStatus}` : '未收到 HTTP 状态' }} · {{ attempt.durationMs }} ms ·
                  {{ attempt.thinkingEnabled === undefined ? '未传思考参数' : attempt.thinkingEnabled ? `思考 ${attempt.reasoningEffort ?? '开启'}` : '思考关闭' }}
                  <div v-if="attempt.requestId"><code>{{ attempt.requestId }}</code></div>
                </div>
              </dd>
              <dt>知卷请求 ID</dt><dd><code>{{ trace.id }}</code></dd>
              <template v-if="trace.completion.completionId"><dt>模型回包 ID</dt><dd><code>{{ trace.completion.completionId }}</code></dd></template>
            </dl>
            <span v-else class="zj-muted">{{ stage === index ? '请求中…' : '暂无请求详情' }}</span>
          </section>
        </div>
        <div class="convert-page__actions"><el-button @click="copyDiagnostics">复制诊断日志</el-button></div>
      </details>
    </el-card>

    <section v-if="rows.length" aria-label="题目预览">
      <div class="convert-page__result-bar">
        <div class="convert-page__status" aria-live="polite">
          <h2>题目预览 <span class="zj-muted">{{ rows.length }} 项</span></h2>
          <el-tag v-if="pendingCount" type="warning">{{ pendingCount }} 项待核对</el-tag>
          <el-tag v-else-if="excludedCount" type="info">已排除 {{ excludedCount }} 项</el-tag>
          <el-tag v-else-if="runsAgree" type="success">两次一致</el-tag>
          <span v-if="checking" class="zj-muted">正在检查题库重复和格式…</span>
          <template v-if="result">
            <el-tag type="success">{{ result.committed ? `已导入 ${result.importedCount}` : `可导入 ${result.readyCount}` }}</el-tag>
            <el-tag v-if="result.duplicateCount" type="info">重复跳过 {{ result.duplicateCount }}</el-tag>
            <el-tag v-if="result.errorCount" type="danger">{{ result.errorCount }} 项有问题</el-tag>
          </template>
        </div>
        <el-checkbox v-if="pendingCount || result?.errorCount" v-model="onlyIssues">仅看差异和问题</el-checkbox>
      </div>

      <el-alert v-if="importError" type="error" :title="importError" :closable="false" show-icon>
        <el-button v-if="!result" text type="primary" :disabled="checking" @click="checkImport">重新校验</el-button>
      </el-alert>
      <div class="convert-page__list">
        <article v-for="row in visibleRows" :key="row.id" class="convert-page__row" :class="{ 'is-pending': row.pending }">
          <button type="button" class="convert-page__row-trigger" :aria-expanded="expanded === row.id" @click="expanded = expanded === row.id ? '' : row.id">
            <span class="convert-page__row-title">{{ previewTitle(row.current ?? row.first ?? row.second ?? null) }}</span>
            <el-tag v-if="row.pending" type="warning" size="small">待核对</el-tag>
            <el-tag v-else-if="!row.current" type="info" size="small">已排除</el-tag>
            <el-tag v-else-if="resultById.get(row.id)?.status === 'error'" type="danger" size="small">入库问题</el-tag>
            <el-tag v-else-if="resultById.get(row.id)?.status === 'duplicate'" type="info" size="small">重复题</el-tag>
          </button>

          <div v-if="expanded === row.id" class="convert-page__detail">
            <div class="convert-page__columns convert-page__sources">
              <details><summary>题目原文</summary><div>{{ questions }}</div></details>
              <details><summary>标准答案原文</summary><div>{{ answers }}</div></details>
            </div>
            <div v-if="row.pending && row.first && row.second" class="convert-page__diff">
              <div class="convert-page__diff-head"><span>字段</span><strong>第一次</strong><strong>第二次</strong></div>
              <div v-for="field in row.differences" :key="field" class="convert-page__diff-row">
                <strong>{{ CONVERSION_FIELDS[field] }}</strong>
                <span>{{ fieldText(row.first, field, true) }}</span>
                <span>{{ fieldText(row.second, field, true) }}</span>
              </div>
            </div>
            <p v-else-if="row.pending" class="convert-page__missing">
              {{ row.first ? '仅第一次结果有此题，未在第二次结果中找到对应题目。' : '仅第二次结果有此题，未在第一次结果中找到对应题目。' }}
            </p>
            <dl v-if="row.current && (!row.pending || !row.first || !row.second)" class="convert-page__preview">
              <template v-for="field in previewFields(row.current)" :key="field">
                <dt>{{ CONVERSION_FIELDS[field] }}</dt><dd>{{ fieldText(row.current, field) }}</dd>
              </template>
            </dl>
            <el-alert v-if="resultById.get(row.id)?.status === 'error'" type="error" :title="resultById.get(row.id)?.message" :closable="false" />
            <div v-if="!result?.committed || resultById.get(row.id)?.status === 'error'" class="convert-page__actions">
              <el-button v-if="row.pending && row.first" :disabled="committing" @click="choose(row, row.first)">采用第一次</el-button>
              <el-button v-if="row.pending && row.second" :disabled="committing" @click="choose(row, row.second)">采用第二次</el-button>
              <el-button v-if="row.pending && (row.differences.includes('question') || row.differences.includes('material'))" :disabled="committing" @click="keepBoth(row)">两题都保留</el-button>
              <el-button :disabled="committing" @click="edit(row)">{{ row.current ? '手动修改' : '手动补录' }}</el-button>
              <el-button v-if="row.pending || row.current" text :disabled="committing" @click="choose(row, null)">排除本题</el-button>
            </div>
          </div>
        </article>
      </div>

      <div class="convert-page__footer">
        <span aria-live="polite" class="zj-muted">{{ pendingCount ? '请先处理所有差异。' : result?.errorCount ? '请先修正或排除有问题的题目。' : '' }}</span>
        <div class="convert-page__actions">
          <el-button :disabled="!json || !result || !!result.errorCount || committing" @click="copyText(json, 'JSON')">复制 JSON</el-button>
          <el-button type="primary" :loading="committing" :disabled="!result?.readyCount || !!result.errorCount || result.committed || checking"
            @click="importQuestions">{{ result?.committed ? '本批已处理' : result?.readyCount ? `导入 ${result.readyCount} 项到题库` : '导入题库' }}</el-button>
        </div>
      </div>
    </section>

    <el-dialog :model-value="!!editor" title="编辑题目" width="min(760px, 94vw)"
      :close-on-click-modal="false" @update:model-value="(open) => { if (!open) editor = null }">
      <div v-if="editor" class="convert-page__editor">
        <label class="convert-page__field">题型
          <el-select v-model="editor.values.type" aria-label="题型">
            <el-option v-for="label in BANK_QUESTION_TYPE_LABELS" :key="label" :label="label" :value="label" />
          </el-select>
        </label>
        <label v-if="editor.values.type === '情景题'" class="convert-page__field">情景材料
          <el-input v-model="editor.values.material" type="textarea" :rows="4" aria-label="情景材料" />
        </label>
        <label class="convert-page__field">{{ editor.values.type === '情景题' ? '子题（JSON 数组）' : '题干' }}
          <el-input v-model="editor.values.question" type="textarea" :rows="3" aria-label="题干或子题" />
        </label>
        <label v-if="['单选题', '多选题', '情景题'].includes(editor.values.type)" class="convert-page__field">{{ editor.values.type === '情景题' ? '选项（每道子题一组 JSON 数组）' : '选项（每行一项）' }}
          <el-input v-model="editor.values.options" type="textarea" :rows="4" aria-label="选项" :placeholder="editor.values.type === '情景题' ? '例如 [[&quot;甲&quot;,&quot;乙&quot;]]' : '按原顺序填写'" />
        </label>
        <label class="convert-page__field">{{ editor.values.type === '情景题' ? '标准答案（按子题顺序的 JSON 数组）' : '标准答案' }}
          <el-input v-model="editor.values.answer" type="textarea" :rows="2" aria-label="标准答案" :placeholder="editor.values.type === '填空题' ? '多空示例：[&quot;第一空&quot;,&quot;第二空&quot;]' : ''" />
        </label>
        <label v-if="editor.values.type !== '情景题' && editor.values.explanation" class="convert-page__field">解析
          <el-input v-model="editor.values.explanation" type="textarea" :rows="2" aria-label="解析" />
        </label>
        <el-alert v-if="editorError" type="error" :title="editorError" :closable="false" show-icon />
      </div>
      <template #footer><el-button @click="editor = null">取消</el-button><el-button type="primary" @click="saveEdit">保存修改</el-button></template>
    </el-dialog>

    <el-dialog v-model="jsonOpen" :title="`复制 ${copyContent.label}`" width="min(840px, 94vw)" @opened="selectJson">
      <textarea ref="jsonBox" :value="copyContent.text" readonly rows="12" class="convert-page__json" :aria-label="`可复制的${copyContent.label}`" />
      <template #footer><el-button @click="selectJson">选中文本</el-button><el-button type="primary" @click="jsonOpen = false">关闭</el-button></template>
    </el-dialog>
  </section>
</template>

<style scoped>
.convert-page__input { margin-bottom: var(--zj-section-gap); }
.convert-page__columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.convert-page__field { display: grid; gap: 8px; font-weight: 600; min-width: 0; }
.convert-page__field :deep(textarea) { font-weight: 400; }
.convert-page__editor { display: grid; gap: 12px; }
.convert-page__prompt, .convert-page__output { margin-top: 12px; }
.convert-page__prompt-types { margin-bottom: 8px; }
.convert-page__progress { margin: 8px 0 0; text-align: end; }
.convert-page__request { min-width: 0; padding: 12px; background: var(--el-fill-color-lighter); border-radius: var(--zj-radius); }
.convert-page__request dl { margin: 8px 0 0; }
.convert-page summary { cursor: pointer; width: fit-content; margin-bottom: 8px; }
.convert-page__input :deep(.el-alert) { margin-top: 12px; }
.convert-page__result-bar, .convert-page__status, .convert-page__actions, .convert-page__footer {
  display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap;
}
.convert-page__result-bar, .convert-page__footer { justify-content: space-between; }
.convert-page__status h2 { font-size: 18px; margin: 0; }
.convert-page__status h2 span { font-size: 14px; font-weight: 400; margin-inline-start: 4px; }
.convert-page__input .convert-page__actions, .convert-page__detail .convert-page__actions { justify-content: flex-end; margin-top: 12px; }
.convert-page__actions :deep(.el-button + .el-button) { margin-left: 0; }
.convert-page__list { margin-top: 12px; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); background: var(--zj-surface); }
.convert-page__row + .convert-page__row { border-top: 1px solid var(--zj-border); }
.convert-page__row-trigger { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 44px; padding: 10px 16px;
  border: 0; background: transparent; color: inherit; text-align: start; cursor: pointer; font: inherit; }
.convert-page__row-trigger:hover { background: var(--zj-surface-muted); }
.convert-page__row.is-pending .convert-page__row-trigger { background: var(--el-color-warning-light-9); }
.convert-page__row-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.convert-page__detail { padding: 12px 16px 16px; }
.convert-page__missing { color: var(--el-color-warning-dark-2); }
.convert-page__sources { margin-bottom: 12px; }
.convert-page__sources details { min-width: 0; }
.convert-page__sources details div { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 14rem; overflow-y: auto;
  padding: 8px 12px; background: var(--zj-surface-muted); }
.convert-page__diff-head, .convert-page__diff-row { display: grid; grid-template-columns: minmax(66px, 0.24fr) repeat(2, minmax(0, 1fr)); gap: 8px 12px; padding: 8px 12px; }
.convert-page__diff-row { background: var(--el-color-warning-light-9); border-top: 1px solid var(--el-color-warning-light-7); }
.convert-page__diff-row span, .convert-page__preview dd { white-space: pre-wrap; overflow-wrap: anywhere; }
.convert-page__preview { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 8px 16px; margin: 4px 0 12px; }
.convert-page__preview dt { color: var(--zj-text-muted); }
.convert-page__preview dd { margin: 0; }
.convert-page__footer { position: sticky; bottom: 0; padding: 12px 0; background: var(--zj-bg); }
.convert-page__json { width: 100%; padding: 12px; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); font: 14px/1.6 var(--zj-mono); resize: vertical; }
@media (max-width: 650px) { .convert-page__columns { grid-template-columns: minmax(0, 1fr); } }
</style>
