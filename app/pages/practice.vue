<script setup lang="ts">
import { MAX_TITLE_CHARS } from '#shared/constants'
import { BANK_QUESTION_TYPES, BANK_QUESTION_TYPE_LABELS, type BankQuestionType, type CandidateAnswer,
  type PaperListItem, type PracticeFeedback, type PracticeGroupFeedback, type PracticeQuestionGroup, type PracticeQueue } from '#shared/types'
import type { AnswerProgress } from '~/utils/answer'

useHead({ title: '知卷 · 刷题模式' })
const settingsKey = 'zj.practice.settings'
const settings = reactive({ types: [...BANK_QUESTION_TYPES] as BankQuestionType[], prioritizeMistakes: true, quantity: null as number | null,
  mode: 'answer' as 'answer' | 'hint' | 'review', source: 'random' as 'random' | 'paper' | 'mistakes', paperTitle: '' })
const phase = ref<'setup' | 'practice' | 'summary'>('setup')
const busy = ref(false)
const error = ref('')
const queue = shallowRef<PracticeQueue['items']>([])
interface PracticePage extends PracticeQuestionGroup {
  answers: Array<CandidateAnswer | null>
  feedback?: PracticeGroupFeedback
  unavailable?: string
  skipped?: boolean
}
const round = reactive({ index: 0, pages: [] as Array<PracticePage | undefined>, elapsed: 0, exhausted: false })
const countdown = ref(0)
const progress = ref<HTMLElement | null>(null)
const layout = ref<'scroll' | 'paper'>('scroll')
const paperSubmitted = ref(false)
const navDrawer = ref(false)
const viewed = reactive(new Set<number>())
const { paperRoot, paperIndex, jumpToPaperQuestion, finishPaperJump } = usePaperPosition((index) => {
  if (showAnswers.value && round.pages[index]?.questions.length) viewed.add(index)
})
let startedAt = 0
let timer: ReturnType<typeof setInterval> | undefined
let advanceTimer: ReturnType<typeof setInterval> | undefined
const page = computed(() => round.pages[round.index])
const current = computed(() => queue.value[round.index])
const total = computed(() => queue.value.length)
const showAnswers = computed(() => settings.mode === 'review')
const stats = computed(() => {
  return { viewed: viewed.size,
    answered: round.pages.filter((entry) => entry?.feedback).length,
    correct: round.pages.filter((entry) => entry?.feedback?.correct).length,
    skipped: round.pages.filter((entry) => entry?.skipped).length }
})
const statuses = computed<AnswerProgress[]>(() => queue.value.map((_item, index) => {
  if (showAnswers.value) return viewed.has(index) ? 'answered' : 'unanswered'
  const entry = round.pages[index]
  if (!entry || entry.unavailable) return 'unanswered'
  const parts = entry.questions.map((question, child) => answerProgress(question, entry.answers[child]))
  if (parts.every((status) => status === 'unanswered')) return 'unanswered'
  return parts.every((status) => status === 'answered') ? 'answered' : 'partial'
}))
const navigationStatuses = computed(() => statuses.value.map((status, index) =>
  round.pages[index]?.feedback?.correct === false ? 'wrong' : status))
const completedOnPaper = computed(() => statuses.value.filter((status) => status === 'answered').length)
const paperDrafts = computed(() => queue.value.flatMap((item, index) => {
  const entry = round.pages[index]
  if (!entry || entry.feedback || entry.unavailable) return []
  const answers = entry.answers.map(normalizeAnswerForSubmit)
  return answers.some(Boolean) ? [{ index, item: { ...item, answers } }] : []
}))
const elapsed = computed(() => `${Math.floor(round.elapsed / 60)} 分 ${round.elapsed % 60} 秒`)
const accuracy = computed(() => stats.value.answered ? (stats.value.correct / stats.value.answered * 100).toFixed(1) + '%' : '—')
const last = computed(() => round.index === total.value - 1)
const canSubmit = computed(() => !!page.value?.answers.length && !page.value.answers.some(isAnswerEmpty))
const canAdvance = computed(() => page.value && (page.value.feedback || page.value.unavailable || showAnswers.value))
const nextLabel = computed(() => countdown.value ? `下一题(${countdown.value})`
  : page.value?.unavailable ? '跳过继续' : !showAnswers.value && last.value ? '查看结果' : '下一题')

function correctChoice(question: PracticeQuestionGroup['questions'][number], result: PracticeFeedback): string {
  if (result.correct || question.type === 'fill_blank') return ''
  const { type, options } = question
  const { optionIds, blanks } = result.correctAnswer
  return type === 'true_false' ? describeCorrectAnswer(type, options, optionIds, blanks) : [...optionIds].sort().join('')
}
const groups = computed(() => {
  const indices = layout.value === 'paper' ? queue.value.map((_item, index) => index) : [round.index]
  return indices.flatMap((index) => {
    const entry = round.pages[index]
    if (!entry) return []
    const cards = entry.questions.map((question, child) => {
      const result = entry.feedback?.parts[child]
      return { question, result, choiceAnswer: result ? correctChoice(question, result) : '' }
    })
    return [{ index, entry, cards, scenario: entry.questions[0]?.scenario }]
  })
})

const endpoint = '/api/me/practice'
const { data: papers, status: papersStatus, error: papersError, refresh: loadPapers } = useAsyncData<PaperListItem[]>(
  'zj-practice-papers', () => apiFetch<PaperListItem[]>(endpoint + '/papers', { silent: true }), { immediate: false, server: false },
)
const byPaper = computed(() => settings.source === 'paper')
const mistakesOnly = computed(() => settings.source === 'mistakes')
const selection = computed(() => ({ types: [...settings.types],
  ...(mistakesOnly.value ? { mistakesOnly: true } : {}),
  ...(byPaper.value ? { paperTitle: settings.paperTitle } : {}) }))
const availability = reactive({ maximum: null as number | null, pending: false, error: '' })
const requestedQuantity = ref<string | null>(null)
const quantityText = computed(() => {
  if (requestedQuantity.value !== null) return requestedQuantity.value
  const maximum = availability.maximum
  return maximum ? String(Math.min(settings.quantity ?? maximum, maximum)) : ''
})
const quantity = computed(() => Number(quantityText.value))
const canStart = computed(() => availability.maximum !== null && Number.isSafeInteger(quantity.value)
  && quantity.value > 0 && quantity.value <= availability.maximum)
const quantityError = computed(() => availability.maximum && requestedQuantity.value !== null
  && quantityText.value && !canStart.value ? `请输入 1 至 ${availability.maximum} 的整数` : '')
const selectionHint = computed(() => {
  if (byPaper.value) return '按试卷顺序出题'
  if (mistakesOnly.value) return availability.maximum ? `可练错题 ${availability.maximum} 道，按计数加权抽取` : ''
  return '本轮随机抽题，不重复'
})
let countRequest = 0

function restoreSettings() {
  let saved: unknown
  try { saved = JSON.parse(localStorage.getItem(settingsKey) ?? 'null') }
  catch { return }
  if (!saved || typeof saved !== 'object') return
  if ('types' in saved && Array.isArray(saved.types)) {
    const types = new Set(saved.types)
    const selected = BANK_QUESTION_TYPES.filter((type) => types.has(type))
    if (selected.length) settings.types = selected
  }
  if ('source' in saved && (saved.source === 'paper' || saved.source === 'mistakes')) settings.source = saved.source
  if ('paperTitle' in saved && typeof saved.paperTitle === 'string' && saved.paperTitle.length <= MAX_TITLE_CHARS) {
    settings.paperTitle = saved.paperTitle
  }
  if ('mode' in saved && (saved.mode === 'hint' || saved.mode === 'review')) settings.mode = saved.mode
  if ('prioritizeMistakes' in saved && typeof saved.prioritizeMistakes === 'boolean') settings.prioritizeMistakes = saved.prioritizeMistakes
  if ('quantity' in saved && typeof saved.quantity === 'number' && Number.isSafeInteger(saved.quantity) && saved.quantity > 0) {
    settings.quantity = saved.quantity
  }
  if ('layout' in saved && saved.layout === 'paper') layout.value = saved.layout
}

onMounted(() => {
  restoreSettings()
  watch([settings, layout], () => {
    try { localStorage.setItem(settingsKey, JSON.stringify({ ...settings, layout: layout.value })) }
    catch { /* 浏览器禁用存储时，本页仍可正常练习。 */ }
  })
  watch(byPaper, (enabled) => { if (enabled) void loadPapers() }, { immediate: true })
  watch(papers, (list) => {
    if (list && !list.some((paper) => paper.title === settings.paperTitle)) settings.paperTitle = ''
  })
  watch(selection, () => {
    error.value = ''
    requestedQuantity.value = null
    void refreshMaximum()
  }, { immediate: true })
})

function setQuantity(value: string) {
  if (!/^\d*$/u.test(value)) return
  requestedQuantity.value = value
  if (!value) settings.quantity = null
  else if (canStart.value) settings.quantity = quantity.value
  error.value = ''
}

async function refreshMaximum() {
  const request = ++countRequest
  const scope = selection.value
  Object.assign(availability, { maximum: null, pending: false, error: '' })
  if (!scope.types.length || scope.paperTitle === '') return
  availability.pending = true
  try {
    const { maximum } = await apiFetch<{ maximum: number }>(endpoint,
      { method: 'POST', body: { action: 'count', ...scope }, silent: true })
    if (request === countRequest) availability.maximum = maximum
  } catch (cause) {
    if (request === countRequest) availability.error = describeApiError(cause, '可刷题数读取失败')
  } finally {
    if (request === countRequest) availability.pending = false
  }
}

function tick() { round.elapsed = Math.floor((Date.now() - startedAt) / 1000) }
function stopAdvance() { clearInterval(advanceTimer); countdown.value = 0 }
function scheduleAdvance(seconds = 3) {
  stopAdvance()
  countdown.value = seconds
  const deadline = Date.now() + seconds * 1000
  advanceTimer = setInterval(() => {
    countdown.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
    if (!countdown.value) next()
  }, 1000)
}
function finish(exhausted = false) {
  if (!showAnswers.value) tick()
  clearInterval(timer)
  stopAdvance()
  round.exhausted = exhausted
  phase.value = 'summary'
}
onBeforeUnmount(() => { countRequest++; clearInterval(timer); stopAdvance() })
onBeforeRouteLeave(async () => {
  if (phase.value !== 'practice' || paperSubmitted.value) return true
  if (busy.value) return false
  const remaining = countdown.value
  stopAdvance()
  try {
    await ElMessageBox.confirm('离开会结束本轮刷题。想先看本轮小结，可点「结束本次」。', '离开刷题模式',
      { type: 'warning', confirmButtonText: '离开', cancelButtonText: '继续刷题' })
    return true
  } catch {
    if (remaining) scheduleAdvance(remaining)
    return false
  }
})

function handleQuestionError(cause: unknown, message: string) {
  const detail = describeApiError(cause, message)
  if (cause instanceof ApiClientError && cause.code === 'QUESTION_BANK_ITEM_UNAVAILABLE') {
    if (page.value) page.value.unavailable = detail
    else round.pages[round.index] = { questions: [], answers: [], unavailable: detail }
  } else error.value = detail
}

async function loadGroup() {
  if (!current.value || busy.value) return
  if (page.value) {
    if (showAnswers.value && page.value.questions.length) viewed.add(round.index)
    return
  }
  busy.value = true
  error.value = ''
  try {
    const result = await apiFetch<PracticeQuestionGroup>(endpoint,
      { method: 'POST', body: { action: 'question', ...current.value, showAnswers: settings.mode !== 'answer' }, silent: true })
    round.pages[round.index] = { questions: result.questions, answers: result.questions.map(() => null) }
    if (showAnswers.value) viewed.add(round.index)
  } catch (cause) { handleQuestionError(cause, '题目读取失败，请重试') }
  finally { busy.value = false }
}

async function loadPaper() {
  const missing = queue.value.flatMap((item, index) => round.pages[index] ? [] : [{ item, index }])
  if (!missing.length) return
  const groups = await apiFetch<Array<PracticeQuestionGroup | null>>(endpoint, {
    method: 'POST', body: { action: 'questions-paper', items: missing.map(({ item }) => item), showAnswers: settings.mode !== 'answer' }, silent: true,
  })
  missing.forEach(({ index }, offset) => {
    const group = groups[offset]
    round.pages[index] = group
      ? { questions: group.questions, answers: group.questions.map(() => null) }
      : { questions: [], answers: [], unavailable: '这道题暂不能练习', skipped: true }
  })
}

async function changeLayout(value: 'scroll' | 'paper') {
  if (busy.value || value === layout.value || paperSubmitted.value) return
  stopAdvance()
  error.value = ''
  if (value === 'paper') {
    busy.value = true
    try { await loadPaper() }
    catch (cause) { error.value = describeApiError(cause, '考卷读取失败，请重试'); return }
    finally { busy.value = false }
    layout.value = value
    await nextTick()
    jumpToPaperQuestion(round.index)
  } else {
    const index = paperIndex() ?? round.index
    layout.value = value
    await turnTo(index)
  }
}

async function start() {
  if (!canStart.value || busy.value) return
  busy.value = true; error.value = ''
  try {
    const body = { action: 'start', ...selection.value, quantity: quantity.value,
      ...(settings.source === 'random' ? { prioritizeMistakes: settings.prioritizeMistakes } : {}) }
    const result = await apiFetch<PracticeQueue>(endpoint, { method: 'POST', body, silent: true })
    queue.value = result.items
    Object.assign(round, { index: 0, pages: [], elapsed: 0, exhausted: false })
    viewed.clear()
    paperSubmitted.value = false
    if (layout.value === 'paper') {
      try { await loadPaper() }
      catch (cause) {
        layout.value = 'scroll'
        error.value = describeApiError(cause, '考卷读取失败，请重新开始刷题') + '。下次将以滚动模式打开。'
        return
      }
    }
    phase.value = 'practice'
    if (!showAnswers.value) {
      startedAt = Date.now()
      timer = setInterval(tick, 1000)
    }
  } catch (cause) {
    error.value = describeApiError(cause, '无法开始刷题，请重试')
    if (cause instanceof ApiClientError && cause.code === 'VALIDATION_FAILED') await refreshMaximum()
  }
  finally { busy.value = false }
  if (phase.value === 'practice' && layout.value === 'scroll') await loadGroup()
}

async function submit() {
  const entry = page.value
  if (busy.value || !current.value || !entry || entry.feedback || entry.unavailable || showAnswers.value || !canSubmit.value) return
  busy.value = true; error.value = ''
  try {
    entry.feedback = await apiFetch<PracticeGroupFeedback>(endpoint,
      { method: 'POST', body: { action: 'answer-group', ...current.value, answers: entry.answers }, silent: true })
    if (entry.feedback.correct) scheduleAdvance()
  } catch (cause) { handleQuestionError(cause, '答案提交失败，请重试') }
  finally { busy.value = false }
}

async function submitPaper() {
  if (busy.value || paperSubmitted.value || showAnswers.value) return
  const drafts = paperDrafts.value
  if (!drafts.length && !stats.value.answered) return
  const pending = statuses.value.filter((status) => status === 'partial').length
  const missed = statuses.value.filter((status) => status === 'unanswered').length
  if (pending || missed) {
    try {
      await ElMessageBox.confirm(`未完成 ${pending} 题，未答 ${missed} 题。只批改已填写的作答，确定提交吗？`, '提交练习卷',
        { confirmButtonText: '提交', cancelButtonText: '继续答题', type: 'warning' })
    } catch { return }
  }
  busy.value = true
  error.value = ''
  try {
    if (drafts.length) {
      const results = await apiFetch<Array<PracticeGroupFeedback | null>>(endpoint, {
        method: 'POST', body: { action: 'answer-paper', items: drafts.map(({ item }) => item) }, silent: true,
      })
      drafts.forEach(({ index }, offset) => {
        const entry = round.pages[index]!
        const result = results[offset]
        if (result) entry.feedback = result
        else Object.assign(entry, { unavailable: '这道题已更新，本次未批改', skipped: true })
      })
    }
    paperSubmitted.value = true
    finish(true)
  } catch (cause) {
    error.value = describeApiError(cause, '考卷提交失败，请重试')
  } finally { busy.value = false }
}

async function reviewPaper() {
  round.index = 0
  phase.value = 'practice'
  await nextTick()
  jumpToPaperQuestion(0)
}

async function goTo(index: number) {
  if (busy.value) return
  if (layout.value === 'paper') {
    round.index = index
    jumpToPaperQuestion(index, navDrawer.value)
  }
  navDrawer.value = false
  if (layout.value === 'scroll') await turnTo(index)
}

async function turnTo(index: number) {
  stopAdvance()
  error.value = ''
  round.index = index
  void nextTick(() => progress.value?.scrollIntoView({ block: 'start' }))
  await loadGroup()
}

function previous() {
  if (!busy.value && round.index > 0) void turnTo(round.index - 1)
}

function next() {
  if (phase.value !== 'practice' || busy.value || !canAdvance.value) return
  if (page.value?.unavailable) page.value.skipped = true
  if (last.value) finish(true)
  else void turnTo(round.index + 1)
}

function reset() {
  error.value = ''
  requestedQuantity.value = null
  phase.value = 'setup'
  if (byPaper.value) void loadPapers()
  void refreshMaximum()
}
</script>

<template>
  <div class="practice" :class="{ 'practice--active': phase === 'practice' }">
    <PageHeader title="刷题模式" back-to="/" back-text="返回考试列表" />

    <el-card v-if="phase === 'setup'" shadow="never" class="practice__panel">
      <el-form label-position="top" :disabled="busy" @submit.prevent="start">
        <el-form-item label="题目来源">
          <el-radio-group v-model="settings.source" aria-label="题目来源" class="practice__modes">
            <el-radio value="random">随机刷题</el-radio>
            <el-radio value="paper">按试卷刷题</el-radio>
            <el-radio value="mistakes">错题集</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="byPaper" label="选择试卷" :error="papersError ? describeApiError(papersError, '无法读取试卷列表') : ''">
          <div class="practice__paper-picker">
            <el-select v-model="settings.paperTitle" aria-label="选择试卷" filterable
              :loading="papersStatus === 'pending'" :disabled="!!papersError"
              :placeholder="papersStatus === 'success' && !papers?.length ? '暂无可练习的试卷' : '搜索或选择试卷'">
              <el-option v-for="paper in papers" :key="paper.title" :label="paper.title" :value="paper.title" />
            </el-select>
            <el-button v-if="papersError" @click="loadPapers()">重试</el-button>
          </div>
        </el-form-item>
        <el-form-item label="练习题型">
          <el-checkbox-group v-model="settings.types" aria-label="练习题型" class="practice__types">
            <el-checkbox v-for="type in BANK_QUESTION_TYPES" :key="type" :value="type">{{ BANK_QUESTION_TYPE_LABELS[type] }}</el-checkbox>
          </el-checkbox-group>
        </el-form-item>
        <el-form-item label="练习方式">
          <el-radio-group v-model="settings.mode" aria-label="练习方式" class="practice__modes">
            <el-radio value="answer">普通答题</el-radio>
            <el-radio value="hint">提示模式</el-radio>
            <el-radio value="review">显示答案</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="settings.source === 'random'">
          <el-checkbox v-model="settings.prioritizeMistakes">优先做我的错题</el-checkbox>
        </el-form-item>
        <el-alert v-if="error" type="error" :title="error" :closable="false" show-icon />
        <el-alert v-else-if="availability.error" type="error" :title="availability.error" :closable="false" show-icon>
          <el-button size="small" @click="refreshMaximum">重试</el-button>
        </el-alert>
        <el-alert v-else-if="availability.maximum === 0" type="info" :closable="false" show-icon
          :title="mistakesOnly ? '所选题型没有计数大于 0 的可练错题' : '所选范围没有可练习的题目'" />
        <div class="practice__actions">
          <span class="zj-muted" role="status">{{ quantityError || selectionHint }}</span>
          <div class="practice__buttons">
            <el-input class="practice__quantity" :model-value="quantityText" inputmode="numeric" aria-label="本轮题数"
              :aria-invalid="!!quantityError" :disabled="availability.maximum === null || availability.maximum === 0"
              :placeholder="availability.pending ? '正在读取题量…' : availability.maximum === null ? '本轮题数' : `最多 ${availability.maximum} 题`"
              @update:model-value="setQuantity" />
            <el-button type="primary" native-type="submit" :loading="busy" :disabled="!canStart">开始刷题</el-button>
          </div>
        </div>
      </el-form>
    </el-card>

    <template v-else-if="phase === 'practice'">
      <div ref="progress" class="practice__progress" :class="{ 'practice__progress--paper': layout === 'paper' }">
        <span v-if="byPaper" class="practice__paper-name">{{ settings.paperTitle }}</span>
        <span v-else-if="mistakesOnly" class="practice__paper-name">错题集</span>
        <span>{{ showAnswers ? '已看' : '已答' }}
          <strong>{{ showAnswers ? stats.viewed : layout === 'paper' ? completedOnPaper : stats.answered }} / {{ total }}</strong>
        </span>
        <span v-if="!showAnswers" class="zj-muted">{{ elapsed }}</span>
        <div class="practice__buttons practice__view-controls">
          <CandidateAnswerLayoutSwitch v-if="!paperSubmitted" :model-value="layout" :disabled="busy" @update:model-value="changeLayout" />
          <el-button class="practice__nav-toggle" :disabled="busy" @click="navDrawer = true">题号</el-button>
          <el-button v-if="paperSubmitted" @click="phase = 'summary'">返回小结</el-button>
          <el-button v-else :disabled="busy" @click="finish()">结束本次</el-button>
        </div>
      </div>
      <div class="practice__workspace">
        <div class="practice__body">
          <div v-if="groups.length" :key="layout" ref="paperRoot" :class="{ 'zj-answer-sheet': layout === 'paper' }">
            <section v-for="{ index, entry, cards, scenario } in groups" :key="index" class="practice__group"
              :data-paper-index="layout === 'paper' ? index : undefined" :tabindex="layout === 'paper' ? -1 : undefined" @focusin="round.index = index">
              <section v-if="scenario" class="practice__scenario">
                <header>
                  <span class="zj-tabular">{{ layout === 'paper' ? `${index + 1}.` : `第 ${index + 1} / ${total} 题` }}</span>
                  <el-tag size="small" effect="plain" type="success">情景题</el-tag>
                </header>
                <p>{{ scenario.material }}</p>
              </section>
              <template v-for="({ question, result, choiceAnswer }, child) in cards" :key="question.id">
                <CandidateAttemptQuestionCard
                  :model-value="showAnswers ? question.shownAnswer ?? null : entry.answers[child] ?? null"
                  @update:model-value="entry.answers[child] = $event"
                  :question="question" :index="index" :total="total" :grouped="!!scenario" :paper="layout === 'paper'"
                  :hint-answer="settings.mode === 'hint' ? question.shownAnswer : undefined"
                  :graded-blanks="result?.correctAnswer.blanks"
                  :disabled="busy || !!entry.feedback || !!entry.unavailable || paperSubmitted"
                  :read-only="showAnswers" :reviewed="!!result || paperSubmitted" practice />
                <div v-if="result" class="practice__feedback"
                  :class="{ 'practice__feedback--correct': result.correct }" :role="layout === 'scroll' && !scenario ? 'status' : undefined">
                  <strong>{{ result.correct ? '答对了' : '答错了' }}</strong>
                  <template v-if="!result.correct">
                    <div v-if="choiceAnswer" class="practice__correct-answer">正确答案：{{ choiceAnswer }}</div>
                    <div v-if="result.explanation" class="practice__explanation">解析：{{ result.explanation }}</div>
                  </template>
                </div>
                <p v-else-if="paperSubmitted && !entry.unavailable && question.type !== 'true_false'" class="practice__unanswered zj-muted">未作答</p>
              </template>
              <el-alert v-if="entry.unavailable" type="warning" :title="`第 ${index + 1} 题：${entry.unavailable}`" :closable="false" show-icon />
            </section>
          </div>
          <StatePanel v-else-if="busy" state="loading" title="正在读取题目…" />

          <el-alert v-if="error" type="error" :title="error" :closable="false" show-icon />
          <div v-if="layout === 'scroll'" class="practice__actions practice__buttons">
            <el-button :disabled="busy || round.index === 0" @click="previous">上一题</el-button>
            <el-button v-if="canAdvance" type="primary" :disabled="busy" @click="next">{{ nextLabel }}</el-button>
            <el-button v-else-if="page" type="primary" :loading="busy" :disabled="!canSubmit" @click="submit">提交答案</el-button>
            <el-button v-else-if="error" type="primary" :loading="busy" @click="loadGroup">重试</el-button>
          </div>
          <div v-else class="practice__actions">
            <el-button v-if="paperSubmitted" type="primary" @click="phase = 'summary'">返回小结</el-button>
            <el-button v-else-if="showAnswers" type="primary" @click="finish(true)">结束本次</el-button>
            <el-button v-else type="primary" :loading="busy" :disabled="!paperDrafts.length && !stats.answered" @click="submitPaper">提交本卷</el-button>
          </div>
        </div>
        <aside class="practice__aside" :class="{ 'practice__aside--paper': layout === 'paper' }">
          <CandidateQuestionNavigator :statuses="navigationStatuses" :current-index="round.index" :disabled="busy" :view-only="showAnswers" @select="goTo" />
        </aside>
      </div>
      <el-drawer v-model="navDrawer" title="题号导航" size="86%" @closed="finishPaperJump">
        <CandidateQuestionNavigator :statuses="navigationStatuses" :current-index="round.index" :disabled="busy" :view-only="showAnswers" @select="goTo" />
      </el-drawer>
    </template>

    <el-card v-else shadow="never" class="practice__panel">
      <h2>{{ !showAnswers && round.exhausted ? '本轮已完成' : '本轮已结束' }}</h2>
      <p v-if="showAnswers">本次看了 <strong>{{ stats.viewed }}</strong> 道题</p>
      <template v-else>
        <dl class="practice__summary">
          <div><dt>正确率</dt><dd>{{ accuracy }}</dd></div>
          <div><dt>已答</dt><dd>{{ stats.answered }} / {{ total }}</dd></div>
          <div><dt>用时</dt><dd>{{ elapsed }}</dd></div>
        </dl>
        <p class="zj-muted">答对 {{ stats.correct }} 道 · 答错 {{ stats.answered - stats.correct }} 道<span v-if="stats.skipped"> · 跳过 {{ stats.skipped }} 道</span></p>
      </template>
      <div class="practice__actions">
        <el-button v-if="paperSubmitted" @click="reviewPaper">查看批改</el-button>
        <el-button type="primary" @click="reset">再刷一轮</el-button>
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.practice { max-width: 840px; margin-inline: auto; display: grid; gap: 16px; }
.practice--active { max-width: 1120px; }
.practice :deep(.page-header) { margin-bottom: 0; }
.practice__panel h2 { margin: 0; }
.practice__types, .practice__modes, .practice__progress, .practice__actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; }
.practice__types :deep(.el-checkbox), .practice__modes :deep(.el-radio) { margin-right: 0; }
.practice__paper-picker { display: flex; width: 100%; gap: 8px; }
.practice__paper-picker .el-select { flex: 1; min-width: 0; }
.practice__paper-name { font-weight: 600; overflow-wrap: anywhere; }
.practice__progress { font-variant-numeric: tabular-nums; }
.practice__view-controls { margin-inline-start: auto; max-width: 100%; overflow-x: auto; }
.practice__progress--paper { position: sticky; top: 0; z-index: 2; padding-block: 8px; background: var(--zj-bg); }
.practice__workspace { display: grid; grid-template-columns: minmax(0, 1fr) 252px; align-items: start; gap: var(--zj-section-gap); }
.practice__body, .practice__group { display: grid; gap: 16px; min-width: 0; }
.practice__group[data-paper-index] { gap: 6px; }
.practice__group[data-paper-index] .el-alert { margin-block: 12px; }
.practice__aside { position: sticky; top: 20px; }
.practice__aside--paper { top: 88px; }
.practice .practice__nav-toggle { display: none; }
.practice__unanswered { margin: 0 0 8px; }
.practice__actions { justify-content: flex-end; }
.practice__panel .practice__actions { margin-top: 16px; }
.practice__buttons { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; }
.practice__buttons .el-button { margin-left: 0; }
.practice__quantity { width: 130px; }
.practice__scenario { background: var(--zj-surface-muted); border: 1px solid var(--zj-border); border-radius: var(--zj-radius); padding: 16px; }
.practice__scenario header { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 500; }
.practice__scenario p { margin: 8px 0 0; line-height: 1.75; white-space: pre-wrap; overflow-wrap: anywhere; }
.practice__feedback { display: grid; gap: 4px; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); padding: 12px 16px; background: var(--zj-danger-weak); }
.practice__feedback--correct { background: var(--zj-primary-weak); }
.practice__correct-answer { white-space: pre-wrap; overflow-wrap: anywhere; }
.practice__explanation { white-space: pre-wrap; overflow-wrap: anywhere; }
.practice__summary { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 16px 0; font-variant-numeric: tabular-nums; }
.practice__summary dt { color: var(--zj-text-muted); font-size: 14px; }
.practice__summary dd { margin: 4px 0 0; font-size: clamp(16px, 4vw, 24px); font-weight: 600; }
@media (max-width: 960px) {
  .practice__workspace { grid-template-columns: minmax(0, 1fr); }
  .practice__aside { display: none; }
  .practice .practice__nav-toggle { display: inline-flex; }
}
</style>
