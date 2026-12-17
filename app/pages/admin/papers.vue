<script setup lang="ts">
import { DEFAULT_PAPER_LAYOUT, PAPER_FONTS, PAPER_LAYOUT_LIMITS, PAPER_WORD_MIME,
  type PaperDocument, type PaperLayout, type PaperListItem } from '#shared/types'
import { arrangePaperOptions, PAPER_FONT_STACKS } from '#shared/utils/paper-layout'

definePageMeta({ layout: 'admin' })
const layout = reactive<PaperLayout>({ ...DEFAULT_PAPER_LAYOUT })
useHead(() => ({
  title: '知卷 · 试卷列表',
  bodyAttrs: { class: 'paper-print-page' },
  style: [{ key: 'paper-page-size', media: 'print', textContent: `@page { size: A4; margin: ${layout.margin}mm; }` }],
}))

const endpoint = '/api/admin/papers'
const papers = shallowRef<PaperListItem[]>([])
const paper = shallowRef<PaperDocument | null>(null)
const selected = ref('')
const keyword = ref('')
const listLoading = ref(true)
const loading = ref(false)
const action = ref<'save' | 'export' | null>(null)
const listError = ref('')
const error = ref('')
let request = 0

const visiblePapers = computed(() => {
  const term = keyword.value.trim().toLowerCase()
  return term ? papers.value.filter(({ title }) => title.toLowerCase().includes(term)) : papers.value
})
const dirty = computed(() => {
  const saved = paper.value?.layout
  return saved ? Object.keys(saved).some((key) => layout[key as keyof PaperLayout] !== saved[key as keyof PaperLayout]) : false
})
const sheetStyle = computed(() => ({
  '--paper-font': PAPER_FONT_STACKS[layout.font],
  '--paper-size': layout.fontSize + 'pt',
  '--paper-leading': layout.lineHeight,
  '--paper-gap': layout.questionGap + 'pt',
  '--paper-margin': layout.margin + 'mm',
  '--paper-answer-weight': layout.boldAnswers ? 700 : 400,
}))
const layoutFields = [
  { key: 'fontSize', label: '字号（pt）' },
  { key: 'lineHeight', label: '行距（倍）' },
  { key: 'questionGap', label: '题间距（pt）' },
  { key: 'margin', label: '页边距（mm）' },
] as const

async function selectPaper(title: string) {
  if (dirty.value && selected.value !== title) {
    try {
      await ElMessageBox.confirm('当前试卷的排版还没有保存。切换后会放弃这些调整。', '切换试卷',
        { type: 'warning', confirmButtonText: '放弃并切换', cancelButtonText: '返回' })
    } catch { return }
  }
  const token = ++request
  selected.value = title
  paper.value = null
  loading.value = true
  error.value = ''
  try {
    const result = await apiFetch<PaperDocument>(endpoint + '/preview', { query: { title }, silent: true })
    if (token !== request) return
    paper.value = result
    Object.assign(layout, result.layout)
  } catch (cause) {
    if (token === request) error.value = describeApiError(cause, '无法读取该来源试卷')
  } finally { if (token === request) loading.value = false }
}

async function loadPapers() {
  listLoading.value = true
  listError.value = ''
  try {
    papers.value = await apiFetch<PaperListItem[]>(endpoint, { silent: true })
    const first = papers.value[0]
    if (first && !selected.value) void selectPaper(first.title)
  } catch (cause) { listError.value = describeApiError(cause, '无法读取来源试卷') }
  finally { listLoading.value = false }
}
onMounted(() => { void loadPapers() })

function setLayout(key: keyof typeof PAPER_LAYOUT_LIMITS, value: number | undefined) {
  if (value !== undefined && Number.isFinite(value)) layout[key] = value
}

async function saveLayout() {
  const current = paper.value
  if (!current || action.value) return
  action.value = 'save'
  error.value = ''
  try {
    const saved = await apiFetch<PaperLayout>(endpoint + '/layout', {
      method: 'PUT', body: { title: current.title, layout: { ...layout } }, silent: true,
    })
    if (paper.value === current) paper.value = { ...current, layout: saved }
    ElMessage.success('已保存这份试卷的排版')
  } catch (cause) { error.value = describeApiError(cause, '保存排版失败') }
  finally { action.value = null }
}

async function exportWord() {
  if (!paper.value || action.value) return
  const { title } = paper.value
  action.value = 'export'
  error.value = ''
  try {
    const query = new URLSearchParams({
      title, font: layout.font, fontSize: String(layout.fontSize), lineHeight: String(layout.lineHeight),
      questionGap: String(layout.questionGap), margin: String(layout.margin), boldAnswers: String(layout.boldAnswers),
    })
    await downloadFile(endpoint + '/export?' + query.toString(), title + '（含答案）.docx', PAPER_WORD_MIME)
  } catch (cause) { error.value = describeApiError(cause, '无法导出 Word') }
  finally { action.value = null }
}

async function printPaper() {
  if (!paper.value || action.value) return
  await nextTick()
  window.print()
}
</script>

<template>
  <div class="paper-workbench">
    <PageHeader title="试卷列表" description="按原卷来源预览、导出和打印含答案的试卷" class="paper-screen-only">
      <template #actions>
        <el-button :disabled="!paper || !!action" :loading="action === 'export'" @click="exportWord">导出 Word</el-button>
        <el-button type="primary" :disabled="!paper || !!action" @click="printPaper">打印</el-button>
      </template>
    </PageHeader>

    <StatePanel v-if="listError" state="error" title="试卷列表加载失败" :description="listError"
      retry-text="重试" class="paper-screen-only" @retry="loadPapers" />
    <StatePanel v-else-if="listLoading" state="loading" title="正在读取来源试卷…" class="paper-screen-only" />
    <StatePanel v-else-if="!papers.length" state="empty" title="还没有来源试卷" description="在题库给题目添加原卷来源后，这里会按卷名归档"
      action-to="/admin/question-bank" action-text="前往题库" class="paper-screen-only" />
    <div v-else class="paper-workbench__body">
      <aside class="paper-workbench__sidebar paper-screen-only">
        <el-card shadow="never" aria-label="来源试卷">
          <el-input v-model="keyword" clearable aria-label="搜索试卷名称" placeholder="搜索试卷名称" />
          <div v-if="visiblePapers.length" class="paper-list">
            <button v-for="item in visiblePapers" :key="item.title" type="button" class="paper-list__item"
              :aria-pressed="selected === item.title" :disabled="!!action"
              @click="selected !== item.title && selectPaper(item.title)">
              <span>{{ item.title }}</span><span class="paper-list__count">{{ item.count }} 项</span>
            </button>
          </div>
          <p v-else class="zj-muted">未找到匹配的试卷</p>
        </el-card>

        <el-card v-if="paper" shadow="never">
          <div class="paper-layout__heading">
            <h2>排版</h2><span class="zj-muted">{{ dirty ? '未保存' : 'A4' }}</span>
          </div>
          <el-form label-position="top" :disabled="!!action" @submit.prevent>
            <el-form-item label="正文字体">
              <el-select v-model="layout.font" aria-label="正文字体" class="paper-layout__input">
                <el-option v-for="font in PAPER_FONTS" :key="font" :label="font" :value="font" />
              </el-select>
            </el-form-item>
            <div class="paper-layout__fields">
              <el-form-item v-for="field in layoutFields" :key="field.key" :label="field.label">
                <el-input-number :model-value="layout[field.key]" v-bind="PAPER_LAYOUT_LIMITS[field.key]" :aria-label="field.label"
                  class="paper-layout__input" @update:model-value="setLayout(field.key, $event)" />
              </el-form-item>
            </div>
            <el-checkbox v-model="layout.boldAnswers">答案加粗</el-checkbox>
            <div class="paper-layout__actions">
              <el-button size="small" @click="Object.assign(layout, DEFAULT_PAPER_LAYOUT)">恢复默认</el-button>
              <el-button type="primary" size="small" :disabled="!dirty" :loading="action === 'save'" @click="saveLayout">保存排版</el-button>
            </div>
          </el-form>
        </el-card>
      </aside>

      <div class="paper-workbench__preview">
        <el-alert v-if="error && paper" type="error" :title="error" :closable="false" show-icon class="paper-screen-only" />
        <StatePanel v-if="loading" state="loading" title="正在排版…" class="paper-screen-only" />
        <StatePanel v-else-if="!paper && error" state="error" title="试卷读取失败" :description="error"
          retry-text="重试" class="paper-screen-only" @retry="selectPaper(selected)" />
        <article v-else-if="paper" class="paper-sheet" :style="sheetStyle" aria-label="打印预览">
          <h2 class="paper-sheet__title">{{ paper.title }}</h2>
          <template v-for="item in paper.items" :key="item.id">
            <h3 v-if="item.sectionTitle" class="paper-sheet__section-title">{{ item.sectionTitle }}</h3>
            <div class="paper-sheet__item" :class="{ 'paper-sheet__item--scenario': item.material !== null, 'paper-sheet__item--fill-blank': item.type === 'fill_blank' }">
              <div v-if="item.material !== null" class="paper-sheet__material">
                <p>{{ item.number }}. 情景材料</p>
                <p>{{ item.material }}</p>
              </div>
              <div v-for="question in item.questions" :key="question.number" class="paper-sheet__question">
                <p><span>{{ question.number }}</span><span v-for="(run, index) in question.stem" :key="index"
                  :class="{ 'paper-sheet__answer': run.answer }">{{ run.text }}</span></p>
                <p v-for="(line, index) in arrangePaperOptions(question.options, layout)" :key="index" class="paper-sheet__options">{{ line }}</p>
              </div>
            </div>
          </template>
        </article>
      </div>
    </div>
  </div>
</template>

<style scoped>
.paper-workbench { display: grid; gap: 16px; }
.paper-workbench :deep(.page-header) { margin-bottom: 0; }
.paper-workbench__body { display: grid; grid-template-columns: 272px minmax(0, 1fr); gap: 20px; align-items: start; }
.paper-workbench__sidebar, .paper-workbench__preview { display: grid; gap: 12px; }
.paper-list { display: grid; gap: 4px; margin-top: 12px; max-height: 38vh; overflow-y: auto; }
.paper-list__item { display: flex; gap: 8px; align-items: baseline; justify-content: space-between; padding: 8px; border: 0;
  text-align: left; border-radius: 4px; background: transparent; color: var(--zj-text); cursor: pointer; }
.paper-list__item span:first-child { min-width: 0; overflow-wrap: anywhere; }
.paper-list__item:hover { background: var(--zj-surface-muted); }
.paper-list__item[aria-pressed="true"] { background: var(--zj-primary-weak); color: var(--zj-primary); }
.paper-list__count { flex: none; color: var(--zj-text-muted); font-size: 13px; }
.paper-layout__heading, .paper-layout__actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.paper-layout__heading { margin-bottom: 12px; }
.paper-layout__heading h2 { margin: 0; font-size: 16px; }
.paper-layout__fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 8px; }
.paper-layout__input { width: 100%; }
.paper-layout__actions { justify-content: flex-end; margin-top: 12px; }
.paper-layout__actions :deep(.el-button + .el-button) { margin-inline-start: 0; }
.paper-sheet { width: min(100%, 210mm); margin-inline: auto; padding: var(--paper-margin); border: 1px solid var(--zj-border);
  background: #fff; color: #111; font-family: var(--paper-font); font-size: var(--paper-size); line-height: var(--paper-leading);
  overflow-wrap: anywhere; }
.paper-sheet__title { margin: 0 0 8pt; text-align: center; font-size: calc(var(--paper-size) + 5pt); }
.paper-sheet__section-title { margin: 0 0 3pt; font-size: calc(var(--paper-size) + 1.5pt); }
.paper-sheet__item + .paper-sheet__section-title { margin-top: 8pt; }
.paper-sheet p { margin: 0; white-space: pre-wrap; }
.paper-sheet__item + .paper-sheet__item { margin-top: var(--paper-gap); }
.paper-sheet__question + .paper-sheet__question { margin-top: 2pt; }
.paper-sheet__material { margin-bottom: 3pt; }
.paper-sheet__item--scenario .paper-sheet__question { padding-inline-start: 6pt; }
.paper-sheet__options { padding-inline-start: 12pt; }
.paper-sheet__answer { font-weight: var(--paper-answer-weight); }
.paper-sheet__item--fill-blank .paper-sheet__answer {
  text-decoration: underline;
  text-decoration-thickness: 0.07em;
  text-underline-offset: 0.14em;
  text-decoration-skip-ink: none;
}
@media (max-width: 1080px) {
  .paper-workbench__body { grid-template-columns: minmax(0, 1fr); }
}
@media print {
  :global(.paper-print-page) { background: #fff; }
  :global(.paper-print-page .admin-sidebar),
  :global(.paper-print-page .admin-topbar),
  :global(.paper-print-page .admin-role-alert),
  :global(.paper-print-page .el-overlay),
  .paper-screen-only { display: none !important; }
  :global(.paper-print-page .admin-shell),
  :global(.paper-print-page .admin-body),
  :global(.paper-print-page .admin-main),
  .paper-workbench, .paper-workbench__body, .paper-workbench__preview { display: block; min-height: 0; padding: 0; margin: 0; }
  .paper-sheet { width: auto; margin: 0; border: 0; padding: 0; }
  .paper-sheet__title, .paper-sheet__section-title, .paper-sheet__material { break-after: avoid; }
  .paper-sheet__question { break-inside: avoid; }
}
</style>
