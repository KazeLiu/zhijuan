<script setup lang="ts">
import type { MyMistakeFilters, MyMistakeQuestionDTO, Paginated, PracticeMistakeDTO, QuestionType } from '#shared/types'
import { QUESTION_TYPE_LABELS } from '#shared/types'
import { DEFAULT_PAGE_SIZE } from '#shared/constants'

useHead({ title: '知卷 · 我的错题' })

const page = ref(1)
const source = ref<'exam' | 'practice'>('exam')
const filters = reactive({ query: '', type: '' as QuestionType | '', paper: '' })
const applied = ref({ ...filters, source: source.value })
type Mistake = MyMistakeQuestionDTO | PracticeMistakeDTO
type MistakePage = Paginated<Mistake> & { filters: MyMistakeFilters }
type MistakeTarget = { id: string; attemptId?: string }
const selected = reactive(new Map<string, MistakeTarget>())
const removing = ref('')

const { data, error, pending, refresh } = await useAsyncData<MistakePage>(
  'zj-my-mistakes',
  () =>
    apiFetch<MistakePage>('/api/me/mistakes', {
      query: {
        page: page.value, source: applied.value.source, query: applied.value.query || undefined, type: applied.value.type || undefined,
        examId: applied.value.paper.startsWith('exam:') ? applied.value.paper.slice(5) : undefined,
        paperTitle: applied.value.paper.startsWith('paper:') ? applied.value.paper.slice(6) : undefined,
      },
      silent: true,
    }),
  { server: true, watch: [page, applied] },
)

const items = computed(() => data.value?.items ?? [])
const hasFilters = computed(() => !!(applied.value.query || applied.value.type || applied.value.paper))
const selectedOnPage = computed(() => items.value.filter((item) => selected.has(mistakeKey(item))).length)

function search(): void {
  selected.clear()
  page.value = 1
  applied.value = { ...filters, source: source.value, query: filters.query.trim() }
}
watch(source, () => {
  filters.paper = ''
  search()
})

function reset(): void {
  Object.assign(filters, { query: '', type: '', paper: '' })
  search()
}

/** 数据变化后页码可能越界，回退到最后一页 */
async function reload(): Promise<void> {
  await refresh()
  if (data.value && page.value > data.value.totalPages) page.value = data.value.totalPages
}

function mistakeKey(item: MistakeTarget): string {
  return item.attemptId ? `${item.attemptId}:${item.id}` : item.id
}

function mistakeTarget(item: Mistake): MistakeTarget {
  return 'attemptId' in item ? { id: item.id, attemptId: item.attemptId } : { id: item.id }
}

function selectItem(item: Mistake, checked: boolean) {
  const key = mistakeKey(item)
  if (checked) selected.set(key, mistakeTarget(item))
  else selected.delete(key)
}

function selectPage(checked: boolean) {
  for (const item of items.value) selectItem(item, checked)
}

async function remove(item?: Mistake): Promise<void> {
  if (removing.value || pending.value) return
  const targets = item ? [mistakeTarget(item)] : [...selected.values()]
  if (!targets.length) return
  const otherPages = item ? 0 : targets.length - selectedOnPage.value
  const title = item ? '删除这条错题？' : `删除选中的 ${targets.length} 条${source.value === 'exam' ? '考试错题' : '刷题错题'}？`
  const message = (otherPages ? `其中 ${otherPages} 条在其他页。` : '') + '删除后不再用于错题优先练习，原答卷和成绩不变。'
  try {
    await ElMessageBox.confirm(message, title, { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' })
  } catch { return }
  removing.value = item ? mistakeKey(item) : 'batch'
  try {
    const { deletedCount } = await apiFetch<{ deletedCount: number }>('/api/me/mistakes', {
      method: 'DELETE', body: item ? targets[0] : { items: targets }, silent: true,
    })
    for (const target of targets) selected.delete(mistakeKey(target))
    if (deletedCount) ElMessage.success(`已删除 ${deletedCount} 条错题`)
    else ElMessage.info('所选记录已不在我的错题中')
    await reload()
  } catch (cause) {
    ElMessage.error(describeApiError(cause, '删除错题失败，请重试'))
  } finally { removing.value = '' }
}
</script>

<template>
  <section class="mistakes">
    <PageHeader
      title="我的错题"
      back-to="/my-attempts"
      back-text="我的记录"
    >
      <template #actions>
        <el-button :loading="pending" :disabled="!!removing" @click="selected.clear(); reload()">刷新</el-button>
      </template>
    </PageHeader>

    <el-radio-group v-model="source" :disabled="!!removing" aria-label="错题来源" class="mistakes__source">
      <el-radio-button value="exam">考试错题</el-radio-button>
      <el-radio-button value="practice">刷题错题</el-radio-button>
    </el-radio-group>

    <el-card shadow="never" class="mistakes__filters">
      <div class="mistakes__row">
        <el-input
          v-model="filters.query"
          :disabled="!!removing"
          placeholder="搜索题干"
          clearable
          aria-label="题干关键词"
          @keyup.enter="search"
        />
        <el-select v-model="filters.type" :disabled="!!removing" placeholder="全部题型" aria-label="题型筛选">
          <el-option label="全部题型" value="" />
          <el-option v-for="(label, type) in QUESTION_TYPE_LABELS" :key="type" :label="label" :value="type" />
        </el-select>
        <el-select v-model="filters.paper" :disabled="!!removing" filterable placeholder="全部试卷" aria-label="试卷筛选" @change="search">
          <el-option label="全部试卷" value="" />
          <el-option-group v-if="source === 'exam' && data?.filters.exams.length" label="考试场次">
            <el-option v-for="exam in data.filters.exams" :key="exam.examId" :label="exam.examTitle" :value="`exam:${exam.examId}`" />
          </el-option-group>
          <el-option-group v-if="data?.filters.papers.length" label="归档原卷">
            <el-option v-for="title in data.filters.papers" :key="title" :label="title" :value="`paper:${title}`" />
          </el-option-group>
        </el-select>
      </div>
      <div class="mistakes__controls">
        <el-button type="primary" plain :disabled="!!removing" @click="search">查询</el-button>
        <el-button text :disabled="!!removing" @click="reset">重置</el-button>
      </div>
    </el-card>

    <StatePanel v-if="pending" state="loading" :loading-rows="4" />

    <StatePanel
      v-else-if="error"
      state="error"
      title="加载错题失败"
      :description="describeApiError(error, '请稍后重试')"
      @retry="reload()"
    />

    <StatePanel
      v-else-if="data && data.total === 0"
      state="empty"
      title="没有符合条件的错题"
      :description="hasFilters ? '换一组筛选条件试试。' : applied.source === 'practice' ? '刷题答错后会记录在这里。' : ''"
      :action-text="hasFilters ? '清除筛选' : ''"
      @action="reset"
    />

    <template v-else>
      <div v-if="items.length" class="mistakes__batch" role="group" aria-label="批量管理错题">
        <el-checkbox :model-value="selectedOnPage === items.length" :indeterminate="selectedOnPage > 0 && selectedOnPage < items.length"
          :disabled="!!removing" @change="selectPage($event === true)">全选本页</el-checkbox>
        <el-button v-if="selected.size" link type="primary" :disabled="!!removing" @click="selected.clear()">清空选择</el-button>
        <el-button type="danger" plain :loading="removing === 'batch'" :disabled="!selected.size || !!removing" @click="remove()">
          删除所选{{ selected.size ? `（${selected.size}）` : '' }}
        </el-button>
      </div>
      <article v-for="(item, index) in items" :key="mistakeKey(item)" class="mk" :class="{ 'mk--selected': selected.has(mistakeKey(item)) }">
        <header class="mk__head">
          <el-checkbox :model-value="selected.has(mistakeKey(item))" :aria-label="`选择本页第 ${index + 1} 条错题`"
            :disabled="!!removing" @change="selectItem(item, $event === true)" />
          <template v-if="'attemptId' in item">
            <span class="mk__exam">{{ item.examTitle }}</span>
            <span class="mk__position">第 {{ item.position }} 题</span>
          </template>
          <el-tag size="small" effect="plain">{{ QUESTION_TYPE_LABELS[item.type] }}</el-tag>
          <el-tag size="small" :type="item.mistakeCount ? 'warning' : 'info'" effect="plain">错题计数 {{ item.mistakeCount }}</el-tag>
          <template v-if="'attemptId' in item">
            <el-tag v-if="item.manualReviewed" size="small" type="warning" effect="plain">人工复核</el-tag>
            <span class="mk__score zj-tabular">
              {{ formatScoreUnits(item.earnedScoreUnits) }} / {{ formatScoreUnits(item.maxScoreUnits) }} 分
            </span>
          </template>
        </header>

        <div v-if="item.scenario" class="mk__material">
          <span class="mk__material-head">
            情景材料
            <span class="zj-muted">第 {{ item.scenario.index }} / {{ item.scenario.total }} 小题</span>
          </span>
          <p class="mk__material-body">{{ item.scenario.material }}</p>
        </div>

        <p class="mk__stem">{{ formatQuestionStem(item.stem, item.type) }}</p>

        <ul v-if="item.type === 'single_choice' || item.type === 'multiple_choice'" class="mk__options">
          <li v-for="option in item.options" :key="option.id">{{ option.id }}. {{ option.text }}</li>
        </ul>

        <dl class="mk__rows">
          <div class="mk__row">
            <dt>我的答案</dt>
            <dd :class="{ 'mk__unanswered': 'attemptId' in item && item.unanswered }">{{ describeReviewAnswer(item) }}</dd>
          </div>
          <div class="mk__row">
            <dt>正确答案</dt>
            <dd>{{ describeReviewCorrectAnswer(item) }}</dd>
          </div>
          <div v-if="'attemptId' in item && item.manualReviewed" class="mk__row">
            <dt>自动判分</dt>
            <dd>{{ formatScoreUnits(item.autoScoreUnits) }} 分（已人工改为 {{ formatScoreUnits(item.earnedScoreUnits) }} 分）</dd>
          </div>
          <div v-if="item.explanation" class="mk__row">
            <dt>解析</dt>
            <dd class="mk__explanation">{{ item.explanation }}</dd>
          </div>
        </dl>

        <footer class="mk__actions">
          <NuxtLink v-if="'attemptId' in item" :to="`/attempts/${item.attemptId}/result`" class="mk__link">查看整份成绩</NuxtLink>
          <el-button text size="small" :loading="removing === mistakeKey(item)" :disabled="!!removing" @click="remove(item)">删除</el-button>
        </footer>
      </article>

      <div class="mistakes__pager">
        <el-pagination
          background
          :disabled="!!removing"
          layout="prev, pager, next, total"
          :current-page="data?.page ?? 1"
          :page-size="data?.pageSize ?? DEFAULT_PAGE_SIZE"
          :total="data?.total ?? 0"
          @current-change="page = $event"
        />
      </div>
    </template>
  </section>
</template>

<style scoped>
.mistakes {
  max-width: 1040px;
  margin: 0 auto;
}

.mistakes__source,
.mistakes__filters {
  margin-bottom: 16px;
}

.mistakes__row {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 0.8fr) minmax(0, 1fr);
  gap: 12px;
  margin-bottom: 12px;
}

.mistakes__controls {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.mistakes__batch {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 12px;
  padding-block: 8px;
  margin-bottom: 8px;
  background: var(--zj-bg);
  overflow-x: auto;
}

.mistakes__batch .el-checkbox { margin-inline-end: auto; flex-shrink: 0; }
.mk__head .el-checkbox { margin-inline-end: 0; }

.mistakes__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

.mk {
  padding: 16px;
  border: 1px solid var(--zj-border);
  border-radius: var(--zj-radius);
  background: var(--zj-surface);
}

.mk--selected { border-color: var(--zj-primary); }

.mk + .mk {
  margin-top: 12px;
}

.mk__head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.mk__exam {
  font-weight: 500;
}

.mk__position {
  font-size: 13px;
}

.mk__score {
  margin-left: auto;
  font-weight: 500;
}

.mk__stem {
  margin: 12px 0 8px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.mk__material {
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: var(--zj-radius);
  background: var(--zj-surface-muted);
  border: 1px solid var(--zj-border);
}

.mk__material-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 500;
  color: var(--zj-text-muted);
}

.mk__material-body {
  margin: 8px 0 0;
  font-size: 15px;
  line-height: 1.75;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.mk__options {
  margin: 0 0 8px;
  padding-left: 24px;
  line-height: 1.7;
  color: var(--zj-text-muted);
}

.mk__rows {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mk__row {
  display: flex;
  gap: 12px;
}

.mk__row dt {
  flex: 0 0 72px;
  color: var(--zj-text-muted);
}

.mk__row dd {
  margin: 0;
  flex: 1 1 auto;
  min-width: 0;
  word-break: break-word;
}

.mk__unanswered {
  color: var(--zj-text-muted);
}

.mk__explanation {
  line-height: 1.7;
}

.mk__actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
}

.mk__actions .el-button { margin-inline-start: auto; }

.mk__link {
  color: var(--zj-primary);
  font-size: 13px;
}

@media (max-width: 768px) {
  .mistakes__row {
    grid-template-columns: 1fr;
  }

  .mk__row {
    flex-direction: column;
    gap: 4px;
  }

  .mk__row dt { flex-basis: auto; }
}
</style>
