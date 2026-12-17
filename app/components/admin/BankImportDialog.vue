<script setup lang="ts">
import type { BankImportResult } from '#shared/types'
const open = defineModel<boolean>({ required: true })
const emit = defineEmits<{ imported: [] }>()
const text = ref('')
const result = ref<BankImportResult | null>(null)
const busy = ref(false)
const error = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const reportBox = ref<HTMLTextAreaElement | null>(null)
const reportText = computed(() => {
  const current = result.value
  const lines = error.value ? [error.value] : []
  if (current) {
    lines.push(`共 ${current.total} 项，可用 ${current.readyCount}，已导入 ${current.importedCount}，重复 ${current.duplicateCount}，问题 ${current.errorCount}`)
    lines.push(...current.issues.map((issue) => `[${issue.code}] ${issue.message}`))
  }
  return lines.join('\n')
})

/** 改过文本，旧预览就作废，避免按过期结果提交。 */
watch(text, () => { result.value = null; error.value = '' })

const STATUS_LABELS: Record<BankImportResult['items'][number]['status'], string> = {
  ready: '可用', duplicate: '重复跳过', error: '有问题',
}
const STATUS_TYPES: Record<BankImportResult['items'][number]['status'], 'success' | 'info' | 'danger'> = {
  ready: 'success', duplicate: 'info', error: 'danger',
}

async function format() {
  if (busy.value || !text.value.trim()) return
  busy.value = true; error.value = ''; result.value = null
  try {
    const formatted = await apiFetch<{ text: string; total: number }>('/api/admin/question-bank/import/format', {
      method: 'POST', body: { text: text.value }, silent: true,
    })
    text.value = formatted.text
    ElMessage.success(`已格式化 ${formatted.total} 道题目`)
  } catch (cause) { error.value = describeApiError(cause, '格式化失败，请检查 JSON 结构') }
  finally { busy.value = false }
}
async function preview() {
  if (busy.value || !text.value.trim()) return
  busy.value = true; error.value = ''
  try {
    result.value = await apiFetch<BankImportResult>('/api/admin/question-bank/import', {
      method: 'POST', body: { text: text.value, commit: false }, silent: true,
    })
  } catch (cause) { error.value = describeApiError(cause, '预览失败，请检查 JSON 结构') }
  finally { busy.value = false }
}
async function commit() {
  if (busy.value || !result.value || result.value.readyCount === 0) return
  busy.value = true; error.value = ''
  try {
    const imported = await apiFetch<BankImportResult>('/api/admin/question-bank/import', {
      method: 'POST', body: { text: text.value, commit: true }, silent: true,
    })
    result.value = imported
    ElMessage.success(`已导入 ${imported.importedCount} 道题目，跳过重复 ${imported.duplicateCount} 道`)
    emit('imported')
  } catch (cause) { error.value = describeApiError(cause, '导入失败，请重新预览') }
  finally { busy.value = false }
}
function pickFile() { fileInput.value?.click() }
async function readFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  busy.value = true
  try { text.value = await file.text(); ElMessage.success(`已读取 ${file.name}`) }
  catch { error.value = '读取文件失败，请直接粘贴 JSON 文本' }
  finally { (event.target as HTMLInputElement).value = ''; busy.value = false }
}
async function copyIssues() {
  if (!reportText.value) return
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(reportText.value); ElMessage.success('问题列表已复制'); return }
    catch { /* 内网 HTTP 或浏览器剪贴板权限受限时使用已显示的文本框。 */ }
  }
  reportBox.value?.focus(); reportBox.value?.select()
  let copied = false
  try { copied = document.execCommand('copy') } catch { /* 文本保持选中，仍可手动复制。 */ }
  if (copied) ElMessage.success('问题列表已复制')
  else ElMessage.warning('问题文本已选中，请按 Ctrl+C 复制')
}
</script>

<template>
  <el-dialog v-model="open" title="JSON 导入题库" width="min(1100px, 96vw)" top="4vh" append-to-body :close-on-click-modal="false">
    <el-alert type="info" :closable="false" show-icon class="bank-import__notice"
      title="粘贴一个 JSON 数组，或连续粘贴多段 JSON 后点“格式化”。题型可写中文全称：填空题 / 单选题 / 多选题 / 判断题 / 情景题。" />
    <div class="bank-import__toolbar">
      <el-button :disabled="busy" @click="pickFile">选择 JSON 文件</el-button>
      <el-button :disabled="busy || !text.trim()" @click="format">格式化 JSON</el-button>
      <el-button type="primary" :disabled="busy || !text.trim()" :loading="busy" @click="preview">预览</el-button>
      <span class="zj-muted">{{ text.length }} 字符</span>
      <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="readFile">
    </div>
    <el-input v-model="text" type="textarea" class="bank-import__text" :rows="20" :disabled="busy" spellcheck="false"
      placeholder='[{"type":"单选题","question":"…","options":["A 项","B 项"],"answer":"A"}]' />
    <el-alert v-if="error" type="error" :closable="false" :title="error" show-icon class="bank-import__notice" />

    <template v-if="result">
      <div class="bank-import__summary">
        <el-tag type="info">共 {{ result.total }} 道</el-tag>
        <el-tag type="success">可用 {{ result.readyCount }}</el-tag>
        <el-tag type="info">重复 {{ result.duplicateCount }}</el-tag>
        <el-tag type="danger">问题 {{ result.errorCount }}</el-tag>
        <el-tag v-if="result.committed" type="success">已导入 {{ result.importedCount }}</el-tag>
      </div>
      <el-table :data="result.items" size="small" max-height="320" class="bank-import__table">
        <el-table-column prop="index" label="#" width="56" />
        <el-table-column prop="type" label="题型" width="100" />
        <el-table-column label="题干" min-width="240">
          <template #default="{ row }"><span class="bank-import__question">{{ row.question || '—' }}</span></template>
        </el-table-column>
        <el-table-column label="结果" width="110">
          <template #default="{ row }"><el-tag size="small" :type="STATUS_TYPES[row.status as keyof typeof STATUS_TYPES]">{{ STATUS_LABELS[row.status as keyof typeof STATUS_LABELS] }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="message" label="说明" min-width="180" />
      </el-table>
      <template v-if="result.issues.length">
        <h4 class="bank-import__heading">问题清单</h4>
        <el-table :data="result.issues" size="small" max-height="240">
          <el-table-column prop="index" label="题号" width="72" />
          <el-table-column label="子题" width="72">
            <template #default="{ row }">{{ row.subIndex ?? '—' }}</template>
          </el-table-column>
          <el-table-column prop="field" label="字段" width="120" />
          <el-table-column prop="message" label="问题" min-width="260" />
          <el-table-column prop="code" label="代码" width="180" />
        </el-table>
      </template>
    </template>
    <textarea v-if="reportText" ref="reportBox" :value="reportText" readonly rows="4" class="bank-import__report" aria-label="可复制的导入结果与问题列表" />

    <template #footer>
      <div class="bank-import__actions">
        <el-button @click="copyIssues" :disabled="!reportText">复制问题列表</el-button>
        <el-button @click="open = false">关闭</el-button>
        <el-button type="primary" :loading="busy" :disabled="!result || result.readyCount === 0 || result.committed || busy" @click="commit">
          {{ result?.committed ? '本批已处理' : result ? `导入可用 ${result.readyCount} 题` : '导入可用题' }}
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.bank-import__notice { margin-bottom: 12px; }
.bank-import__toolbar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.bank-import__text :deep(textarea) {
  min-height: 50vh;
  font-family: var(--zj-mono);
  font-size: 15px;
  line-height: 1.6;
  resize: vertical;
}
.bank-import__summary { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 16px 0 8px; }
.bank-import__heading { margin: 16px 0 8px; }
.bank-import__question { white-space: pre-wrap; overflow-wrap: anywhere; }
.bank-import__report { display: block; box-sizing: border-box; width: 100%; margin-top: 12px; padding: 12px; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); background: var(--zj-surface-muted); color: var(--zj-text); font: 14px/1.6 var(--zj-mono); resize: vertical; }
.bank-import__actions { display: flex; justify-content: flex-end; gap: 12px; flex-wrap: wrap; }
</style>
