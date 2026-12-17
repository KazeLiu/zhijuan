<script setup lang="ts">
import type { BankItemSummary, BankListDTO, BankQuestionType, BankStatus } from '#shared/types'
import { BANK_QUESTION_TYPE_LABELS, BANK_STATUS_LABELS } from '#shared/types'
import { DEFAULT_PAGE_SIZE, MAX_BANK_PAGE_SIZE } from '#shared/constants'
definePageMeta({ layout: 'admin' })
useHead({ title: '知卷 · 题库' })
const route = useRoute()
const page = ref(1)
const pageSize = ref(DEFAULT_PAGE_SIZE)
const filters = reactive({ query: typeof route.query.q === 'string' ? route.query.q.slice(0, 200).trim() : '',
  paperSource: '', type: '' as BankQuestionType | '', status: '' as BankStatus | '', errorProneOnly: false })
const applied = ref({ ...filters })
let searchTimer: ReturnType<typeof setTimeout> | undefined

const { data, pending, error, refresh } = useAsyncData<BankListDTO>('zj-admin-bank', () => apiFetch<BankListDTO>('/api/admin/question-bank', {
  query: { page: page.value, pageSize: pageSize.value, query: applied.value.query || undefined, paperSource: applied.value.paperSource || undefined,
    type: applied.value.type || undefined, status: applied.value.status || undefined,
    errorProneOnly: applied.value.errorProneOnly ? true : undefined },
  silent: true,
}), { server: false, immediate: false, watch: [page, pageSize, applied] })
// 等首屏接管结束后再取列表，避免刷新时加载状态与服务端 HTML 不一致。
onMounted(() => { void refresh() })

const items = computed(() => data.value?.items ?? [])
const total = computed(() => data.value?.total ?? 0)
const drawer = reactive({ open: false, id: '', intent: 'view' as 'view' | 'edit' | 'create' })
const importOpen = ref(false)
const duplicatesOpen = ref(false)
const paperSourceOpen = ref(false)
const selected = ref<BankItemSummary[]>([])
const deleting = ref(false)
const operationError = ref('')

function openItem(id = '', intent: 'view' | 'edit' | 'create' = 'view') {
  drawer.id = id; drawer.intent = intent; drawer.open = true
}
watch(() => route.query.itemId, (value) => { if (typeof value === 'string' && value) openItem(value) }, { immediate: true })

function search() {
  clearTimeout(searchTimer)
  applied.value = { ...filters, query: filters.query.trim(), paperSource: filters.paperSource.trim() }
  page.value = 1
}
function scheduleSearch() {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(search, 300)
}
onBeforeUnmount(() => clearTimeout(searchTimer))
function filterPaper(title: string) {
  filters.paperSource = title
  search()
}
function reset() {
  Object.assign(filters, { query: '', paperSource: '', type: '', status: '', errorProneOnly: false })
  search()
}
function changePageSize(value: number) { pageSize.value = value; page.value = 1 }
function rate(item: BankItemSummary) {
  return item.mistakeStats.errorRate === null ? '—' : `${(item.mistakeStats.errorRate * 100).toFixed(1)}%`
}
async function reload() {
  await refresh()
  const maxPage = Math.max(1, Math.ceil(total.value / pageSize.value))
  if (page.value > maxPage) { page.value = maxPage; await refresh() }
}
async function deleteSelected() {
  if (!selected.value.length || deleting.value) return
  try {
    await ElMessageBox.confirm(`确定删除选中的 ${selected.value.length} 道题目？删除不可恢复，已生成的试卷与答卷不受影响。`, '批量删除题库题目',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' })
  } catch { return }
  deleting.value = true; operationError.value = ''
  try {
    const result = await apiFetch<{ deletedCount: number }>('/api/admin/question-bank/batch-delete', {
      method: 'POST', body: { items: selected.value.map((item) => ({ itemId: item.id, expectedVersion: item.version })) }, silent: true,
    })
    selected.value = []
    ElMessage.success(`已删除 ${result.deletedCount} 道题目`)
    await reload()
  } catch (cause) { operationError.value = describeApiError(cause, '批量删除失败') }
  finally { deleting.value = false }
}
watch([data, page, pageSize], () => { selected.value = [] })
</script>

<template>
  <div class="bank-page">
    <PageHeader title="题库" description="入库后可用于组卷，编辑不影响已有试卷">
      <template #actions>
        <NuxtLink v-slot="{ href, navigate }" to="/admin/question-bank-convert" custom>
          <el-button tag="a" class="bank-page__convert" :href="href" @click="navigate">题目转 JSON</el-button>
        </NuxtLink>
        <el-button @click="importOpen = true">JSON 导入</el-button>
        <el-button @click="paperSourceOpen = true">AI 归类</el-button>
        <el-button @click="duplicatesOpen = true">重复题</el-button>
        <el-button type="primary" @click="openItem('', 'create')">人工新增</el-button>
        <el-button :loading="pending" @click="reload">刷新</el-button>
      </template>
    </PageHeader>

    <el-alert v-if="operationError" type="error" :closable="false" :title="operationError" show-icon class="bank-page__notice" />

    <el-card class="bank-page__filters" shadow="never">
      <div class="bank-page__controls">
        <el-input v-model="filters.query" placeholder="搜索题干" aria-label="搜索题干" clearable class="bank-page__query" @input="scheduleSearch" @clear="search" @keyup.enter="search" />
        <el-input v-model="filters.paperSource" placeholder="原卷名称" aria-label="按原卷名称筛选" clearable class="bank-page__query" @input="scheduleSearch" @clear="search" @keyup.enter="search" />
        <el-select v-model="filters.type" placeholder="全部题型" aria-label="题型" clearable class="bank-page__select" @change="search">
          <el-option v-for="(label, type) in BANK_QUESTION_TYPE_LABELS" :key="type" :label="label" :value="type" />
        </el-select>
        <el-select v-model="filters.status" placeholder="全部状态" aria-label="状态" clearable class="bank-page__select" @change="search">
          <el-option v-for="(label, status) in BANK_STATUS_LABELS" :key="status" :label="label" :value="status" />
        </el-select>
        <el-checkbox v-model="filters.errorProneOnly" @change="search">仅看错题</el-checkbox>
        <el-button @click="reset">重置</el-button>
      </div>
    </el-card>

    <StatePanel v-if="error" state="error" title="题库加载失败" :description="describeApiError(error, '请稍后重试')" retry-text="重试" @retry="reload" />
    <StatePanel v-else-if="!data" state="loading" title="正在读取题库…" />
    <StatePanel v-else-if="!items.length" state="empty" title="暂无题目"
      description="可粘贴 JSON 批量导入，或人工新增题目。" action-text="清除筛选" @action="reset" />
    <template v-else>
      <div v-if="selected.length" class="bank-page__selection">
        <span>已选 {{ selected.length }} 道</span>
        <el-button type="danger" plain :loading="deleting" @click="deleteSelected">删除所选</el-button>
      </div>
      <el-table :data="items" class="bank-page__table" @selection-change="(rows: BankItemSummary[]) => selected = rows">
        <el-table-column type="selection" width="44" fixed="left" :selectable="() => !pending && !deleting" />
        <el-table-column label="题目" min-width="208" fixed="left">
          <template #default="{ row }">
            <el-button link type="primary" class="bank-page__stem" @click="openItem(row.id)">{{ formatQuestionStem(row.stem, row.type) }}</el-button>
            <div class="bank-page__meta zj-muted">
              <span>{{ BANK_QUESTION_TYPE_LABELS[row.type as BankQuestionType] }}</span>
              <span v-if="row.scenarioQuestionCount">· {{ row.scenarioQuestionCount }} 道子题</span>
              <span v-if="row.mistakeStats.isErrorProne" class="bank-page__mistake">错题</span>
            </div>
            <div v-if="row.paperSources.length" class="bank-page__papers">
              <el-button v-for="title in row.paperSources" :key="title" link type="primary" size="small" @click="filterPaper(title)">{{ title }}</el-button>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="80">
          <template #default="{ row }"><el-tag size="small" :type="row.status === 'active' ? 'success' : 'info'">{{ BANK_STATUS_LABELS[row.status as BankStatus] }}</el-tag></template>
        </el-table-column>
        <el-table-column label="交卷" width="80">
          <template #default="{ row }">{{ row.mistakeStats.sampleSize }} 人次</template>
        </el-table-column>
        <el-table-column label="错误率" width="72">
          <template #default="{ row }">{{ rate(row as BankItemSummary) }}</template>
        </el-table-column>
        <el-table-column label="更新时间" width="152">
          <template #default="{ row }">{{ formatDateTime(row.updatedAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="104">
          <template #default="{ row }">
            <div class="bank-page__row-actions">
              <el-button link type="primary" @click="openItem(row.id)">详情</el-button>
              <el-button link type="primary" @click="openItem(row.id, 'edit')">编辑</el-button>
            </div>
          </template>
        </el-table-column>
      </el-table>
      <div class="bank-page__pager">
        <el-pagination :current-page="page" :page-size="pageSize" :total="total" background
          layout="total, sizes, prev, pager, next" :page-sizes="[20, 50, 100, 200, MAX_BANK_PAGE_SIZE]"
          @update:current-page="page = $event" @update:page-size="changePageSize" />
      </div>
    </template>

    <AdminBankItemDrawer v-model="drawer.open" :item-id="drawer.id" :intent="drawer.intent" @changed="reload" />
    <AdminBankImportDialog v-model="importOpen" @imported="reload" />
    <AdminBankPaperSourceDialog v-model="paperSourceOpen" @changed="reload" />
    <AdminBankDuplicatesDialog v-model="duplicatesOpen" @changed="reload" @edit="openItem($event, 'edit')" />
  </div>
</template>

<style scoped>
.bank-page { display: grid; gap: var(--zj-section-gap); }
.bank-page__convert { text-decoration: none; }
.bank-page :deep(.page-header) { margin-bottom: 0; }
.bank-page :deep(.page-header__actions .el-button + .el-button),
.bank-page__controls :deep(.el-button + .el-button),
.bank-page__row-actions :deep(.el-button + .el-button) { margin-inline-start: 0; }
.bank-page__notice { margin-bottom: -8px; }
.bank-page__controls { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.bank-page__query { flex: 1 1 128px; min-width: 128px; max-width: 260px; }
.bank-page__controls :deep(.el-checkbox) { margin-inline-end: 0; }
.bank-page__select { width: 116px; }
.bank-page__selection { display: flex; align-items: center; gap: 12px; }
.bank-page__table { font-variant-numeric: tabular-nums; }
.bank-page__stem { white-space: normal; height: auto; text-align: left; justify-content: flex-start; }
.bank-page__meta { display: flex; align-items: center; gap: 4px 8px; flex-wrap: wrap; margin-top: 4px; font-size: 13px; }
.bank-page__mistake { color: var(--zj-danger); }
.bank-page__papers { display: flex; flex-wrap: wrap; gap: 4px 8px; margin-top: 4px; }
.bank-page__papers :deep(.el-button) { max-width: 100%; height: auto; margin: 0; white-space: normal; overflow-wrap: anywhere; text-align: left; }
.bank-page__row-actions { display: flex; gap: 8px; }
.bank-page__pager { display: flex; justify-content: flex-end; }
@media (max-width: 650px) {
  .bank-page__query { flex-basis: 100%; max-width: none; }
  .bank-page__select { flex: 1 1 calc(50% - 6px); min-width: 0; width: 0; }
}
</style>
