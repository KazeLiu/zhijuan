<script setup lang="ts">
import type { MyMistakeFilters, MyMistakeQuestionDTO, Paginated, PracticeMistakeDTO, QuestionType } from '#shared/types'
import { QUESTION_TYPE_LABELS } from '#shared/types'
import { DEFAULT_PAGE_SIZE } from '#shared/constants'

useHead({ title: '知卷 · 错题本' })

const page = ref(1)
const source = ref<'exam' | 'practice'>('practice')
const activeOnly = ref(true)
const filters = reactive({ query: '', type: '' as QuestionType | '', paper: '' })
const applied = ref({ ...filters, source: source.value, activeOnly: activeOnly.value })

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
        page: page.value,
        source: applied.value.source,
        activeOnly: applied.value.activeOnly ? 'true' : undefined,
        query: applied.value.query || undefined,
        type: applied.value.type || undefined,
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

const drillRoute = computed(() => {
  const query: Record<string, string> = {
    source: 'mistakes',
    mode: 'answer',
    layout: 'scroll',
    autostart: '1',
  }
  if (applied.value.type) query.type = applied.value.type
  if (applied.value.paper.startsWith('paper:')) query.paperTitle = applied.value.paper.slice(6)
  return { path: '/practice', query }
})

function search(): void {
  selected.clear()
  page.value = 1
  applied.value = { ...filters, source: source.value, activeOnly: activeOnly.value, query: filters.query.trim() }
}

watch(source, () => {
  filters.paper = ''
  search()
})

watch(activeOnly, () => {
  search()
})

function reset(): void {
  Object.assign(filters, { query: '', type: '', paper: '' })
  activeOnly.value = true
  search()
}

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
  const title = item ? '移出这条错题？' : `移出选中的 ${targets.length} 条${source.value === 'exam' ? '考试错题' : '刷题错题'}？`
  const message = (otherPages ? `其中 ${otherPages} 条在其他页。` : '') + '移出后不再用于错题攻坚练习，原答卷和成绩不变。'
  try {
    await ElMessageBox.confirm(message, title, { confirmButtonText: '确认移出', cancelButtonText: '取消', type: 'warning' })
  } catch { return }
  removing.value = item ? mistakeKey(item) : 'batch'
  try {
    const { deletedCount } = await apiFetch<{ deletedCount: number }>('/api/me/mistakes', {
      method: 'DELETE', body: item ? targets[0] : { items: targets }, silent: true,
    })
    for (const target of targets) selected.delete(mistakeKey(target))
    if (deletedCount) ElMessage.success(`已移出 ${deletedCount} 条错题`)
    else ElMessage.info('所选记录已不在错题本中')
    await reload()
  } catch (cause) {
    ElMessage.error(describeApiError(cause, '移出错题失败，请重试'))
  } finally { removing.value = '' }
}
</script>

<template>
  <section class="mistakes">
    <PageHeader
      title="我的错题本"
      description="反复磨练直到计数清零；可按当前筛选条件直接一键开刷。"
      back-to="/"
      back-text="返回通关看板"
    >
      <template #actions>
        <NuxtLink :to="drillRoute">
          <el-button type="primary">一键开刷错题</el-button>
        </NuxtLink>
        <el-button :loading="pending" :disabled="!!removing" @click="selected.clear(); reload()">刷新</el-button>
      </template>
    </PageHeader>

    <div class="mistakes__toolbar">
      <el-radio-group v-model="source" :disabled="!!removing" aria-label="错题来源">
        <el-radio-button value="practice">刷题错题</el-radio-button>
        <el-radio-button value="exam">考试错题</el-radio-button>
      </el-radio-group>

      <el-switch
        v-model="activeOnly"
        :disabled="!!removing"
        active-text="仅看未清零（计数 > 0）"
      />
    </div>

    <el-card shadow="never" class="mistakes__filters">
      <div class="mistakes__row">
        <el-input
          v-model="filters.query"
          :disabled="!!removing"
          placeholder="搜索题干关键词"
          clearable
          aria-label="题干关键词"
          @keyup.enter="search"
        />
        <el-select v-model="filters.type" :disabled="!!removing" placeholder="全部题型" aria-label="题型筛选" @change="search">
          <el-option label="全部题型" value="" />
          <el-option v-for="(label, type) in QUESTION_TYPE_LABELS" :key="type" :label="label" :value="type" />
        </el-select>
        <el-select v-model="filters.paper" :disabled="!!removing" filterable placeholder="全部试卷" aria-label="试卷筛选" @change="search">
          <el-option label="全部试卷" value="" />
          <el-option-group v-if="source === 'exam' && data?.filters.exams.length" label="考试场次">
            <el-option v-for="exam in data.filters.exams" :key="exam.examId" :label="exam.examTitle" :value="`exam:${exam.examId}`" />
          </el-option-group>
          <el-option-group v-if="data?.filters.papers.length" label="归档真题">
            <el-option v-for="title in data.filters.papers" :key="title" :label="title" :value="`paper:${title}`" />
          </el-option-group>
        </el-select>
      </div>
      <div class="mistakes__controls">
        <el-button type="primary" plain :disabled="!!removing" @click="search">筛选</el-button>
        <el-button text :disabled="!!removing" @click="reset">重置</el-button>
        <span v-if="data" class="mistakes__total zj-muted">共 {{ data.total }} 条记录</span>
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
      :title="activeOnly && !hasFilters ? '当前来源没有未清零错题' : '没有符合条件的错题'"
      :description="hasFilters
        ? '换一组筛选条件试试，或关闭「仅看未清零」查看历史记录。'
        : applied.source === 'practice'
          ? '刷题答错的题会自动记录在这里；你可以切换查看「考试错题」或去模拟一套真题。'
          : '考试交卷公开答案后的错题会记录在这里；你可以切换查看「刷题错题」。'"
      :action-text="hasFilters ? '清除筛选' : activeOnly ? '查看含已清零的全部错题' : '去刷题特训'"
      :action-to="!hasFilters && !activeOnly ? '/practice' : undefined"
      @action="hasFilters ? reset() : (activeOnly = false)"
    />

    <template v-else>
      <div v-if="items.length" class="mistakes__batch" role="group" aria-label="批量管理错题">
        <el-checkbox
          :model-value="selectedOnPage === items.length"
          :indeterminate="selectedOnPage > 0 && selectedOnPage < items.length"
          :disabled="!!removing"
          @change="selectPage($event === true)"
        >
          全选本页
        </el-checkbox>
        <el-button v-if="selected.size" link type="primary" :disabled="!!removing" @click="selected.clear()">清空选择</el-button>
        <el-button type="danger" plain size="small" :loading="removing === 'batch'" :disabled="!selected.size || !!removing" @click="remove()">
          移出所选{{ selected.size ? `（${selected.size}）` : '' }}
        </el-button>
      </div>

      <article v-for="(item, index) in items" :key="mistakeKey(item)" class="mk" :class="{ 'mk--selected': selected.has(mistakeKey(item)) }">
        <header class="mk__head">
          <el-checkbox
            :model-value="selected.has(mistakeKey(item))"
            :aria-label="`选择本页第 ${index + 1} 条错题`"
            :disabled="!!removing"
            @change="selectItem(item, $event === true)"
          />
          <template v-if="'attemptId' in item">
            <span class="mk__exam">{{ item.examTitle }}</span>
            <span class="mk__position zj-muted">第 {{ item.position }} 题</span>
          </template>
          <el-tag size="small" effect="plain">{{ QUESTION_TYPE_LABELS[item.type] }}</el-tag>
          <span
            class="mk__count zj-tabular"
            :class="item.mistakeCount > 0 ? 'mk__count--active' : 'mk__count--clear'"
          >
            {{ item.mistakeCount > 0 ? `待磨 ×${item.mistakeCount}` : '已清零' }}
          </span>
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
          <li v-for="option in item.options" :key="option.id">
            <span class="mk__opt-id">{{ option.id }}.</span> {{ option.text }}
          </li>
        </ul>

        <div class="mk__compare">
          <div class="mk__ans mk__ans--wrong">
            <span class="mk__ans-label">我的答案</span>
            <span :class="{ 'mk__unanswered': 'attemptId' in item && item.unanswered }">{{ describeReviewAnswer(item) }}</span>
          </div>
          <div class="mk__ans mk__ans--right">
            <span class="mk__ans-label">正确答案</span>
            <strong>{{ describeReviewCorrectAnswer(item) }}</strong>
          </div>
        </div>

        <p v-if="'attemptId' in item && item.manualReviewed" class="mk__manual zj-muted">
          自动判分 {{ formatScoreUnits(item.autoScoreUnits) }} 分，已人工复核为 {{ formatScoreUnits(item.earnedScoreUnits) }} 分
        </p>

        <footer class="mk__actions">
          <NuxtLink v-if="'attemptId' in item" :to="`/attempts/${item.attemptId}/result`" class="mk__link">查看整份成绩</NuxtLink>
          <el-button text size="small" :loading="removing === mistakeKey(item)" :disabled="!!removing" @click="remove(item)">移出错题本</el-button>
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
  max-width: 1020px;
  margin: 0 auto;
}

.mistakes__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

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
  align-items: center;
  gap: 10px;
}

.mistakes__total {
  margin-left: auto;
  font-size: 13.5px;
}

.mistakes__batch {
  position: sticky;
  top: 60px;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  margin-bottom: 12px;
  border-radius: var(--zj-radius-sm);
  background: rgba(244, 246, 249, 0.94);
  backdrop-filter: blur(8px);
  border: 1px solid var(--zj-border);
  overflow-x: auto;
}

.mistakes__batch .el-checkbox { margin-inline-end: auto; flex-shrink: 0; }
.mk__head .el-checkbox { margin-inline-end: 0; }

.mistakes__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 18px;
}

.mk {
  padding: 18px 20px;
  border: 1px solid var(--zj-border);
  border-radius: var(--zj-radius);
  background: var(--zj-surface);
  box-shadow: var(--zj-shadow-sm);
  transition: border-color 150ms ease;
}

.mk--selected {
  border-color: var(--zj-primary);
  box-shadow: 0 0 0 2px rgba(21, 94, 117, 0.1);
}

.mk + .mk {
  margin-top: 12px;
}

.mk__head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.mk__exam { font-weight: 600; font-size: 14.5px; }
.mk__position { font-size: 13px; }
.mk__score { margin-left: auto; font-weight: 600; font-size: 14px; }

.mk__count {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
}

.mk__count--active {
  background: var(--zj-warning-weak);
  color: var(--zj-warning);
  border: 1px solid var(--zj-warning-border);
}

.mk__count--clear {
  background: var(--zj-success-weak);
  color: var(--zj-success);
  border: 1px solid var(--zj-success-border);
}

.mk__stem {
  margin: 12px 0 10px;
  font-size: 15.5px;
  font-weight: 500;
  line-height: 1.7;
  color: var(--zj-text);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.mk__material {
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: var(--zj-radius-sm);
  background: var(--zj-surface-muted);
  border: 1px solid var(--zj-border);
  border-left: 3px solid var(--zj-primary);
}

.mk__material-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--zj-text-muted);
}

.mk__material-body {
  margin: 6px 0 0;
  font-size: 14.5px;
  line-height: 1.72;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.mk__options {
  margin: 0 0 12px;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 4px;
  font-size: 14.5px;
  line-height: 1.65;
  color: var(--zj-text-regular);
}

.mk__opt-id {
  font-weight: 600;
  color: var(--zj-primary);
}

.mk__compare {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-top: 10px;
}

.mk__ans {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 14px;
  border-radius: var(--zj-radius-sm);
  font-size: 14px;
  word-break: break-word;
}

.mk__ans--wrong {
  background: var(--zj-danger-weak);
  border: 1px solid var(--zj-danger-border);
}

.mk__ans--right {
  background: var(--zj-success-weak);
  border: 1px solid var(--zj-success-border);
}

.mk__ans-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--zj-text-muted);
}

.mk__unanswered {
  color: var(--zj-text-muted);
}

.mk__manual {
  margin: 8px 0 0;
  font-size: 13px;
}

.mk__explanation {
  margin-top: 10px;
  padding: 10px 14px;
  border-radius: var(--zj-radius-sm);
  background: var(--zj-surface-muted);
  border-left: 3px solid var(--zj-border-strong);
  font-size: 14px;
  line-height: 1.7;
  color: var(--zj-text-regular);
  white-space: pre-wrap;
}

.mk__explanation span {
  font-weight: 600;
  color: var(--zj-text);
}

.mk__actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.mk__actions .el-button { margin-inline-start: auto; }
.mk__link { font-size: 13.5px; font-weight: 500; }

@media (max-width: 768px) {
  .mistakes__row,
  .mk__compare {
    grid-template-columns: 1fr;
  }
}
</style>
