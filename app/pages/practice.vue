<script setup lang="ts">
import { MAX_TITLE_CHARS, PASS_SCORE_UNITS } from '#shared/constants'
import {
  BANK_QUESTION_TYPES,
  BANK_QUESTION_TYPE_LABELS,
  type BankQuestionType,
  type CandidateAnswer,
  type PaperScoreSummary,
  type PracticeFeedback,
  type PracticeGroupFeedback,
  type PracticeItemRef,
  type PracticePaperSubmitResult,
  type PracticeQuestionGroup,
  type PracticeQueue,
} from '#shared/types'
import type { AnswerProgress } from '~/utils/answer'

useHead({ title: '知卷 · 刷题特训' })

const route = useRoute()
const settingsKey = 'zj.practice.settings'
const settings = reactive({
  types: [...BANK_QUESTION_TYPES] as BankQuestionType[],
  prioritizeMistakes: true,
  quantity: null as number | null,
  mode: 'answer' as 'answer' | 'hint' | 'review',
  source: 'random' as 'random' | 'paper' | 'mistakes',
  paperTitle: '',
})

const phase = ref<'setup' | 'practice' | 'summary'>('setup')
const busy = ref(false)
const error = ref('')
const queue = shallowRef<PracticeQueue['items']>([])
const paperScore = ref<PaperScoreSummary | null>(null)
const retryRoundMode = ref(false)
const reviewOnlyWrong = ref(false)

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
let pendingAutostart = false

const page = computed(() => round.pages[round.index])
const current = computed(() => queue.value[round.index])
const total = computed(() => queue.value.length)
const showAnswers = computed(() => settings.mode === 'review')

const stats = computed(() => ({
  viewed: viewed.size,
  answered: round.pages.filter((entry) => entry?.feedback).length,
  correct: round.pages.filter((entry) => entry?.feedback?.correct).length,
  skipped: round.pages.filter((entry) => entry?.skipped).length,
}))

const wrongItems = computed<PracticeItemRef[]>(() =>
  queue.value.filter((_item, index) => round.pages[index]?.feedback?.correct === false),
)

const statuses = computed<AnswerProgress[]>(() => queue.value.map((_item, index) => {
  if (showAnswers.value) return viewed.has(index) ? 'answered' : 'unanswered'
  const entry = round.pages[index]
  if (!entry || entry.unavailable) return 'unanswered'
  if (entry.feedback) return 'answered'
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
  return [{ index, item: { ...item, answers } }]
}))

const elapsed = computed(() => `${Math.floor(round.elapsed / 60)} 分 ${round.elapsed % 60} 秒`)
const accuracy = computed(() => stats.value.answered ? `${(stats.value.correct / stats.value.answered * 100).toFixed(1)}%` : '—')
const last = computed(() => round.index === total.value - 1)
const canSubmit = computed(() => !!page.value?.answers.length && !page.value.answers.some(isAnswerEmpty))
const canAdvance = computed(() => page.value && (page.value.feedback || page.value.unavailable || showAnswers.value))
const nextLabel = computed(() => countdown.value ? `下一题 (${countdown.value}s)`
  : page.value?.unavailable ? '跳过继续' : !showAnswers.value && last.value ? '查看小结' : '下一题')

const isFullPaperRun = computed(() =>
  !retryRoundMode.value
  && settings.source === 'paper'
  && Boolean(settings.paperTitle)
  && settings.types.length === BANK_QUESTION_TYPES.length
  && availability.maximum !== null
  && queue.value.length === availability.maximum,
)

function correctChoice(question: PracticeQuestionGroup['questions'][number], result: PracticeFeedback): string {
  if (result.correct || question.type === 'fill_blank') return ''
  const { type, options } = question
  const { optionIds, blanks } = result.correctAnswer
  return type === 'true_false' ? describeCorrectAnswer(type, options, optionIds, blanks) : [...optionIds].sort().join('')
}

function mistakeDeltaText(entry: PracticePage): string {
  const fb = entry.feedback
  if (!fb || fb.remainingMistakeCount === undefined) return ''
  const before = entry.mistakeCount ?? 0
  const after = fb.remainingMistakeCount
  if (fb.correct) {
    if (before > 0 && after === 0) return '错题已清零 ✓'
    if (before > after) return `错题计数 ${before} → ${after}`
    return ''
  }
  return `已记入错题本（当前计数 ${after}）`
}

const groups = computed(() => {
  const indices = layout.value === 'paper' ? queue.value.map((_item, index) => index) : [round.index]
  return indices.flatMap((index) => {
    const entry = round.pages[index]
    if (!entry) return []
    if (layout.value === 'paper' && paperSubmitted.value && reviewOnlyWrong.value && entry.feedback?.correct !== false) {
      return []
    }
    const cards = entry.questions.map((question, child) => {
      const result = entry.feedback?.parts[child]
      return { question, result, choiceAnswer: result ? correctChoice(question, result) : '' }
    })
    return [{ index, entry, cards, scenario: entry.questions[0]?.scenario }]
  })
})

const endpoint = '/api/me/practice'

const byPaper = computed(() => settings.source === 'paper')
const mistakesOnly = computed(() => settings.source === 'mistakes')

const selection = computed(() => ({
  types: [...settings.types],
  ...(mistakesOnly.value ? { mistakesOnly: true } : {}),
  ...(byPaper.value
    ? { paperTitle: settings.paperTitle }
    : mistakesOnly.value && settings.paperTitle
      ? { paperTitle: settings.paperTitle }
      : {}),
}))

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
const quantityPresets = computed(() => {
  const max = availability.maximum ?? 0
  if (!max) return []
  const list = [10, 20, 50].filter((n) => n < max)
  return [...list, max]
})
const selectionHint = computed(() => {
  if (byPaper.value) {
    if (!settings.paperTitle) return '请先选择一套真题试卷'
    return availability.maximum ? `共 ${availability.maximum} 题，按原卷顺序模拟并按 100 分制估分` : ''
  }
  if (mistakesOnly.value) {
    return availability.maximum
      ? `可攻坚错题 ${availability.maximum} 道，错得越多的题越优先出现`
      : ''
  }
  return availability.maximum ? `题库共 ${availability.maximum} 道可用题，本轮随机不重复` : ''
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
  if ('mode' in saved && (saved.mode === 'answer' || saved.mode === 'hint' || saved.mode === 'review')) {
    settings.mode = saved.mode
  }
  if ('prioritizeMistakes' in saved && typeof saved.prioritizeMistakes === 'boolean') {
    settings.prioritizeMistakes = saved.prioritizeMistakes
  }
  if ('quantity' in saved && typeof saved.quantity === 'number' && Number.isSafeInteger(saved.quantity) && saved.quantity > 0) {
    settings.quantity = saved.quantity
  }
  if ('layout' in saved && (saved.layout === 'scroll' || saved.layout === 'paper')) {
    layout.value = saved.layout
  }
}

function applyRouteQuery() {
  const q = route.query
  const sourceParam = typeof q.source === 'string' ? q.source : ''
  if (sourceParam === 'random' || sourceParam === 'paper' || sourceParam === 'mistakes') {
    settings.source = sourceParam
    settings.quantity = null
    if (sourceParam !== 'paper' && typeof q.paperTitle !== 'string') settings.paperTitle = ''
  }
  if (typeof q.paperTitle === 'string' && q.paperTitle.length <= MAX_TITLE_CHARS) {
    settings.paperTitle = q.paperTitle
  }
  if (typeof q.type === 'string' && q.type) {
    const requested = q.type.split(',').map((t) => t.trim())
    const valid = BANK_QUESTION_TYPES.filter((t) => requested.includes(t))
    if (valid.length) settings.types = valid
  } else if (sourceParam) {
    settings.types = [...BANK_QUESTION_TYPES]
  }
  if (q.mode === 'answer' || q.mode === 'hint' || q.mode === 'review') {
    settings.mode = q.mode
  }
  if (q.layout === 'scroll' || q.layout === 'paper') {
    layout.value = q.layout
  }
  if (q.autostart === '1') {
    pendingAutostart = true
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (phase.value !== 'practice' || layout.value !== 'scroll' || busy.value || navDrawer.value) return
  const target = event.target as HTMLElement | null
  const entry = page.value
  if (!entry) return

  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
    if (target.tagName === 'INPUT' && event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault()
      if (canAdvance.value) {
        next()
      } else if (canSubmit.value) {
        void submit()
      } else {
        const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('.practice__body .q-card__blanks input:not(:disabled)'))
        const currentIdx = inputs.indexOf(target as HTMLInputElement)
        const nextEmpty = inputs.find((el, i) => i > currentIdx && !el.value.trim()) ?? inputs.find((el) => !el.value.trim())
        nextEmpty?.focus()
      }
    }
    return
  }

  if (event.key === 'Enter') {
    event.preventDefault()
    if (canAdvance.value) next()
    else if (canSubmit.value) void submit()
    return
  }
  if (event.key === 'ArrowLeft') {
    if (round.index > 0) { event.preventDefault(); previous() }
    return
  }
  if (event.key === 'ArrowRight') {
    if (canAdvance.value) { event.preventDefault(); next() }
    return
  }

  // 单题卡片（非情景多小题、未批改、非背题）支持 A-D / 1-4 快捷选答案
  if (showAnswers.value || entry.feedback || entry.unavailable || entry.questions.length !== 1) return
  const question = entry.questions[0]!
  if (question.type === 'fill_blank') return

  const key = event.key.toUpperCase()
  let optionId = ''
  if (question.type === 'true_false') {
    if (key === '1' || key === 'T') optionId = 'true'
    else if (key === '2' || key === 'F') optionId = 'false'
  } else {
    const idx = /^[1-9]$/u.test(key) ? Number(key) - 1 : /^[A-Z]$/u.test(key) ? key.charCodeAt(0) - 65 : -1
    if (idx >= 0 && idx < question.options.length) optionId = question.options[idx]!.id
  }
  if (!optionId) return
  event.preventDefault()
  if (question.type === 'multiple_choice') {
    const prev = entry.answers[0]?.type === 'multiple_choice' ? entry.answers[0].selectedOptionIds : []
    const nextIds = prev.includes(optionId) ? prev.filter((id) => id !== optionId) : [...prev, optionId].sort()
    entry.answers[0] = { type: 'multiple_choice', selectedOptionIds: nextIds }
  } else if (question.type === 'true_false') {
    entry.answers[0] = { type: 'true_false', selectedOptionIds: [optionId] }
  } else {
    entry.answers[0] = { type: 'single_choice', selectedOptionIds: [optionId] }
  }
}

onMounted(() => {
  restoreSettings()
  applyRouteQuery()
  window.addEventListener('keydown', handleKeydown)
  watch([settings, layout], () => {
    try { localStorage.setItem(settingsKey, JSON.stringify({ ...settings, layout: layout.value })) }
    catch { /* 浏览器禁用存储时，本页仍可正常练习。 */ }
  })
  watch(selection, () => {
    error.value = ''
    requestedQuantity.value = null
    void refreshMaximum()
  }, { immediate: true })
})

onBeforeUnmount(() => {
  countRequest++
  clearInterval(timer)
  stopAdvance()
  if (typeof window !== 'undefined') window.removeEventListener('keydown', handleKeydown)
})

function setQuantity(value: string) {
  if (!/^\d*$/u.test(value)) return
  requestedQuantity.value = value
  if (!value) settings.quantity = null
  else if (canStart.value) settings.quantity = quantity.value
  error.value = ''
}

function pickPresetQuantity(value: number) {
  requestedQuantity.value = String(value)
  settings.quantity = value === availability.maximum ? null : value
  error.value = ''
}

async function refreshMaximum() {
  const request = ++countRequest
  const scope = selection.value
  Object.assign(availability, { maximum: null, pending: false, error: '' })
  if (!scope.types.length || (byPaper.value && !settings.paperTitle)) return
  availability.pending = true
  try {
    const { maximum } = await apiFetch<{ maximum: number }>(endpoint,
      { method: 'POST', body: { action: 'count', ...scope }, silent: true })
    if (request === countRequest) {
      availability.maximum = maximum
      if (pendingAutostart) {
        pendingAutostart = false
        if (maximum > 0) void start()
      }
    }
  } catch (cause) {
    if (request === countRequest) {
      availability.error = describeApiError(cause, '可刷题数读取失败')
      pendingAutostart = false
    }
  } finally {
    if (request === countRequest) availability.pending = false
  }
}

function tick() { round.elapsed = Math.floor((Date.now() - startedAt) / 1000) }
function stopAdvance() { clearInterval(advanceTimer); countdown.value = 0 }
function scheduleAdvance(seconds = 2) {
  stopAdvance()
  countdown.value = seconds
  const deadline = Date.now() + seconds * 1000
  advanceTimer = setInterval(() => {
    countdown.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
    if (!countdown.value) next()
  }, 1000)
}

async function finish(exhausted = false) {
  if (!showAnswers.value) tick()
  clearInterval(timer)
  stopAdvance()
  round.exhausted = exhausted

  // 逐题模式下完成整套真题时，同步提交 100 分制成绩到通关看板
  if (!showAnswers.value && !paperSubmitted.value && !paperScore.value && isFullPaperRun.value && stats.value.answered > 0) {
    const priorCorrectIds = queue.value
      .filter((_item, index) => round.pages[index]?.feedback?.correct === true)
      .map((item) => item.id)
    try {
      const res = await apiFetch<PracticePaperSubmitResult>(endpoint, {
        method: 'POST',
        body: {
          action: 'submit-paper',
          items: [],
          paperTitle: settings.paperTitle,
          fullPaper: true,
          elapsedSeconds: round.elapsed,
          priorCorrectIds,
        },
        silent: true,
      })
      paperScore.value = res.score
    } catch {
      // 估分接口失败时不阻断查看本轮小结
    }
  }

  phase.value = 'summary'
}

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
    round.pages[round.index] = {
      questions: result.questions,
      answers: result.questions.map(() => null),
      mistakeCount: result.mistakeCount,
    }
    if (showAnswers.value) viewed.add(round.index)
  } catch (cause) { handleQuestionError(cause, '题目读取失败，请重试') }
  finally { busy.value = false }
}

async function loadPaper() {
  const missing = queue.value.flatMap((item, index) => round.pages[index] ? [] : [{ item, index }])
  if (!missing.length) return
  const loaded = await apiFetch<Array<PracticeQuestionGroup | null>>(endpoint, {
    method: 'POST',
    body: { action: 'questions-paper', items: missing.map(({ item }) => item), showAnswers: settings.mode !== 'answer' },
    silent: true,
  })
  missing.forEach(({ index }, offset) => {
    const group = loaded[offset]
    round.pages[index] = group
      ? { questions: group.questions, answers: group.questions.map(() => null), mistakeCount: group.mistakeCount }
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

async function beginSession(items: PracticeItemRef[], isRetryWrong = false) {
  queue.value = items
  retryRoundMode.value = isRetryWrong
  paperScore.value = null
  reviewOnlyWrong.value = false
  Object.assign(round, { index: 0, pages: [], elapsed: 0, exhausted: false })
  viewed.clear()
  paperSubmitted.value = false
  if (isRetryWrong) layout.value = 'scroll'

  if (layout.value === 'paper') {
    try { await loadPaper() }
    catch (cause) {
      layout.value = 'scroll'
      error.value = describeApiError(cause, '考卷读取失败，请重新开始刷题') + '。下次将以逐题模式打开。'
      return
    }
  }
  phase.value = 'practice'
  clearInterval(timer)
  if (!showAnswers.value) {
    startedAt = Date.now()
    timer = setInterval(tick, 1000)
  }
  if (layout.value === 'scroll') {
    busy.value = false
    await loadGroup()
  }
}

async function start() {
  if (!canStart.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const body = {
      action: 'start',
      ...selection.value,
      quantity: quantity.value,
      ...(settings.source === 'random' ? { prioritizeMistakes: settings.prioritizeMistakes } : {}),
    }
    const result = await apiFetch<PracticeQueue>(endpoint, { method: 'POST', body, silent: true })
    await beginSession(result.items, false)
  } catch (cause) {
    error.value = describeApiError(cause, '无法开始刷题，请重试')
    if (cause instanceof ApiClientError && cause.code === 'VALIDATION_FAILED') await refreshMaximum()
  } finally { busy.value = false }
}

async function retryWrongOnly() {
  const missed = wrongItems.value
  if (!missed.length || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await beginSession(missed, true)
  } finally { busy.value = false }
}

async function submit(allowEmpty = false) {
  const entry = page.value
  if (busy.value || !current.value || !entry || entry.feedback || entry.unavailable || showAnswers.value) return
  if (!allowEmpty && !canSubmit.value) return
  busy.value = true
  error.value = ''
  try {
    const answers = entry.answers.map(normalizeAnswerForSubmit)
    entry.feedback = await apiFetch<PracticeGroupFeedback>(endpoint,
      { method: 'POST', body: { action: 'answer-group', ...current.value, answers, ...(allowEmpty ? { allowEmpty: true } : {}) }, silent: true })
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
      await ElMessageBox.confirm(`未完成 ${pending} 题，未答 ${missed} 题。未作答题目将按答错计入错题并显示正确答案，确定交卷吗？`, '提交模拟卷',
        { confirmButtonText: '确认交卷', cancelButtonText: '继续答题', type: 'warning' })
    } catch { return }
  }
  busy.value = true
  error.value = ''
  tick()
  const priorCorrectIds = queue.value
    .filter((_item, index) => round.pages[index]?.feedback?.correct === true)
    .map((item) => item.id)
  try {
    const response = await apiFetch<PracticePaperSubmitResult>(endpoint, {
      method: 'POST',
      body: {
        action: 'submit-paper',
        items: drafts.map(({ item }) => item),
        paperTitle: byPaper.value ? settings.paperTitle : undefined,
        fullPaper: isFullPaperRun.value,
        elapsedSeconds: round.elapsed,
        priorCorrectIds,
      },
      silent: true,
    })
    drafts.forEach(({ index }, offset) => {
      const entry = round.pages[index]!
      const result = response.results[offset]
      if (result) entry.feedback = result
      else Object.assign(entry, { unavailable: '这道题已更新，本次未批改', skipped: true })
    })
    paperScore.value = response.score
    paperSubmitted.value = true
    await finish(true)
  } catch (cause) {
    error.value = describeApiError(cause, '考卷提交失败，请重试')
  } finally { busy.value = false }
}

async function reviewPaper(onlyWrong = false) {
  reviewOnlyWrong.value = onlyWrong
  round.index = 0
  phase.value = 'practice'
  await nextTick()
  jumpToPaperQuestion(0)
}

async function goTo(index: number) {
  if (busy.value) return
  if (layout.value === 'paper') {
    if (reviewOnlyWrong.value && round.pages[index]?.feedback?.correct !== false) {
      reviewOnlyWrong.value = false
      await nextTick()
    }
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
  if (last.value) void finish(true)
  else void turnTo(round.index + 1)
}

function reset() {
  error.value = ''
  requestedQuantity.value = null
  paperScore.value = null
  retryRoundMode.value = false
  reviewOnlyWrong.value = false
  settings.source = 'random'
  settings.paperTitle = ''
  phase.value = 'setup'
  void refreshMaximum()
}

async function restartCurrentPaper() {
  if (busy.value) return
  paperScore.value = null
  retryRoundMode.value = false
  reviewOnlyWrong.value = false
  await start()
}

const scoreGapText = computed(() => {
  if (!paperScore.value || paperScore.value.passed) return ''
  return formatScoreUnits(PASS_SCORE_UNITS - paperScore.value.scoreUnits)
})
</script>

<template>
  <div class="practice" :class="{ 'practice--active': phase === 'practice' }">
    <PageHeader
      title="刷题特训"
      :description="phase === 'setup' ? '按题型从题库随机抽题练习，支持优先拉取错题与快捷键作答。' : undefined"
      back-to="/"
      back-text="返回通关看板"
    />

    <!-- 配置阶段 -->
    <el-card v-if="phase === 'setup'" shadow="never" class="setup-card">
      <el-form label-position="top" :disabled="busy" @submit.prevent="start">
        <el-form-item label="练习题型">
          <el-checkbox-group v-model="settings.types" aria-label="练习题型" class="practice__types">
            <el-checkbox v-for="type in BANK_QUESTION_TYPES" :key="type" :value="type" border>
              {{ BANK_QUESTION_TYPE_LABELS[type] }}
            </el-checkbox>
          </el-checkbox-group>
        </el-form-item>

        <div class="setup-grid">
          <el-form-item label="练习方式">
            <el-radio-group v-model="settings.mode" aria-label="练习方式">
              <el-radio-button value="answer">普通答题</el-radio-button>
              <el-radio-button value="hint">提示助记</el-radio-button>
              <el-radio-button value="review">背题速览</el-radio-button>
            </el-radio-group>
          </el-form-item>

          <el-form-item label="作答视图">
            <el-radio-group v-model="layout" aria-label="作答视图">
              <el-radio-button value="scroll">逐题聚焦</el-radio-button>
              <el-radio-button value="paper">整卷模拟</el-radio-button>
            </el-radio-group>
          </el-form-item>
        </div>

        <el-form-item>
          <el-checkbox v-model="settings.prioritizeMistakes">优先抽取我的错题（按错题计数加权）</el-checkbox>
        </el-form-item>

        <el-alert v-if="error" type="error" :title="error" :closable="false" show-icon class="setup-alert" />
        <el-alert v-else-if="availability.error" type="error" :title="availability.error" :closable="false" show-icon class="setup-alert">
          <el-button size="small" @click="refreshMaximum">重试</el-button>
        </el-alert>
        <el-alert
          v-else-if="availability.maximum === 0"
          type="info"
          :closable="false"
          show-icon
          class="setup-alert"
          :title="mistakesOnly ? '当前范围内没有待攻克错题（计数均已清零）' : '所选范围没有可练习的题目'"
        />

        <div class="setup-footer">
          <div class="setup-footer__meta">
            <span class="zj-muted" role="status">{{ quantityError || selectionHint }}</span>
            <div v-if="quantityPresets.length" class="preset-chips">
              <button
                v-for="preset in quantityPresets"
                :key="preset"
                type="button"
                class="preset-chip"
                :class="{ 'is-active': quantity === preset }"
                @click="pickPresetQuantity(preset)"
              >
                {{ preset === availability.maximum ? `全部 ${preset}` : `${preset} 题` }}
              </button>
            </div>
          </div>

          <div class="practice__buttons">
            <el-input
              class="practice__quantity"
              :model-value="quantityText"
              inputmode="numeric"
              aria-label="本轮题数"
              :aria-invalid="!!quantityError"
              :disabled="availability.maximum === null || availability.maximum === 0"
              :placeholder="availability.pending ? '读取中…' : availability.maximum === null ? '本轮题数' : `最多 ${availability.maximum} 题`"
              @update:model-value="setQuantity"
            />
            <el-button type="primary" size="large" native-type="submit" :loading="busy" :disabled="!canStart">
              开始特训
            </el-button>
          </div>
        </div>
      </el-form>
    </el-card>

    <!-- 练习阶段 -->
    <template v-else-if="phase === 'practice'">
      <div ref="progress" class="practice__progress" :class="{ 'practice__progress--paper': layout === 'paper' }">
        <div class="practice__progress-left">
          <span v-if="retryRoundMode" class="practice__badge practice__badge--warn">本轮错题回炉</span>
          <span v-else-if="byPaper" class="practice__badge">{{ settings.paperTitle }}</span>
          <span v-else-if="mistakesOnly" class="practice__badge practice__badge--warn">
            错题攻坚{{ settings.paperTitle ? ` · ${settings.paperTitle}` : '' }}
          </span>
          <span class="practice__counter">
            {{ showAnswers ? '已看' : '已答' }}
            <strong class="zj-tabular">{{ showAnswers ? stats.viewed : layout === 'paper' ? completedOnPaper : stats.answered }} / {{ total }}</strong>
          </span>
          <span v-if="!showAnswers" class="zj-muted zj-tabular">{{ elapsed }}</span>
        </div>

        <div class="practice__buttons practice__view-controls">
          <el-checkbox
            v-if="paperSubmitted && layout === 'paper' && wrongItems.length > 0"
            v-model="reviewOnlyWrong"
            border
            size="small"
          >
            只看错题（{{ wrongItems.length }}）
          </el-checkbox>
          <CandidateAnswerLayoutSwitch v-if="!paperSubmitted" :model-value="layout" :disabled="busy" @update:model-value="changeLayout" />
          <el-button class="practice__nav-toggle" size="small" :disabled="busy" @click="navDrawer = true">题号</el-button>
          <el-button v-if="paperSubmitted" size="small" @click="phase = 'summary'">返回成绩单</el-button>
          <el-button v-else size="small" :disabled="busy" @click="finish()">结束本次</el-button>
        </div>
      </div>

      <div class="practice__workspace">
        <div class="practice__body">
          <div v-if="groups.length" :key="layout" ref="paperRoot" :class="{ 'zj-answer-sheet': layout === 'paper' }">
            <section
              v-for="{ index, entry, cards, scenario } in groups"
              :key="index"
              class="practice__group"
              :data-paper-index="layout === 'paper' ? index : undefined"
              :tabindex="layout === 'paper' ? -1 : undefined"
              @focusin="round.index = index"
            >
              <div v-if="(entry.mistakeCount ?? 0) > 0 && layout === 'scroll'" class="mistake-banner">
                <span>历史错题 · 当前计数 <strong>{{ entry.mistakeCount }}</strong></span>
                <span class="zj-muted">答对一次计数减 1，清零即攻克</span>
              </div>

              <section v-if="scenario" class="practice__scenario">
                <header>
                  <span class="zj-tabular">{{ layout === 'paper' ? `${index + 1}.` : `第 ${index + 1} / ${total} 题` }}</span>
                  <el-tag size="small" effect="plain" type="success">情景题</el-tag>
                  <el-tag v-if="(entry.mistakeCount ?? 0) > 0 && layout === 'paper'" size="small" effect="plain" type="warning">
                    错题 ×{{ entry.mistakeCount }}
                  </el-tag>
                </header>
                <p>{{ scenario.material }}</p>
              </section>

              <template v-for="({ question, result, choiceAnswer }, child) in cards" :key="question.id">
                <CandidateAttemptQuestionCard
                  :model-value="showAnswers ? question.shownAnswer ?? null : entry.answers[child] ?? null"
                  :question="question"
                  :index="index"
                  :total="total"
                  :grouped="!!scenario"
                  :paper="layout === 'paper'"
                  :hint-answer="settings.mode === 'hint' ? question.shownAnswer : undefined"
                  :graded-blanks="result?.correctAnswer.blanks"
                  :disabled="busy || !!entry.feedback || !!entry.unavailable || paperSubmitted"
                  :read-only="showAnswers"
                  :reviewed="!!result || paperSubmitted"
                  practice
                  @update:model-value="entry.answers[child] = $event"
                />
                <div
                  v-if="result"
                  class="practice__feedback"
                  :class="{ 'practice__feedback--correct': result.correct }"
                  :role="layout === 'scroll' && !scenario ? 'status' : undefined"
                >
                  <div class="practice__feedback-head">
                    <strong>{{ result.correct ? '回答正确' : isAnswerEmpty(entry.answers[child]) ? '未作答（已计入错题）' : '回答有误' }}</strong>
                    <span
                      v-if="child === cards.length - 1 && mistakeDeltaText(entry)"
                      class="practice__delta"
                      :class="{ 'is-clear': entry.feedback?.correct && entry.feedback?.remainingMistakeCount === 0 }"
                    >
                      {{ mistakeDeltaText(entry) }}
                    </span>
                  </div>
                  <template v-if="!result.correct">
                    <div v-if="choiceAnswer" class="practice__correct-answer">正确答案：<strong>{{ choiceAnswer }}</strong></div>
                    <div v-if="result.explanation" class="practice__explanation">解析：{{ result.explanation }}</div>
                  </template>
                </div>
              </template>
              <el-alert v-if="entry.unavailable" type="warning" :title="`第 ${index + 1} 题：${entry.unavailable}`" :closable="false" show-icon />
            </section>
          </div>
          <StatePanel v-else-if="busy" state="loading" title="正在读取题目…" />
          <StatePanel
            v-else-if="paperSubmitted && reviewOnlyWrong"
            state="empty"
            title="本卷没有错题"
            description="全部已答题目均正确。"
            action-text="查看全部题目"
            @action="reviewOnlyWrong = false"
          />

          <el-alert v-if="error" type="error" :title="error" :closable="false" show-icon />

          <div v-if="layout === 'scroll'" class="practice__footer-bar">
            <span class="shortcut-hint zj-muted">快捷键：A-D / 1-4 选答案 · Enter 提交/下一题（填空框内可直接按 Enter 提交）· ←/→ 切题</span>
            <div class="practice__buttons">
              <el-button :disabled="busy || round.index === 0" @click="previous">上一题</el-button>
              <el-button v-if="canAdvance" type="primary" :disabled="busy" @click="next">{{ nextLabel }}</el-button>
              <template v-else-if="page">
                <el-button v-if="!canSubmit" :loading="busy" @click="submit(true)">不会 / 看答案</el-button>
                <el-button type="primary" :loading="busy" :disabled="!canSubmit" @click="submit()">提交答案</el-button>
              </template>
              <el-button v-else-if="error" type="primary" :loading="busy" @click="loadGroup">重试</el-button>
            </div>
          </div>

          <div v-else class="practice__actions">
            <el-button v-if="paperSubmitted" type="primary" @click="phase = 'summary'">返回成绩单</el-button>
            <el-button v-else-if="showAnswers" type="primary" @click="finish(true)">结束速览</el-button>
            <el-button
              v-else
              type="primary"
              size="large"
              :loading="busy"
              :disabled="!paperDrafts.length && !stats.answered"
              @click="submitPaper"
            >
              提交模拟卷并估分
            </el-button>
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

    <!-- 本轮小结 / 100 分制模拟成绩单 -->
    <el-card v-else shadow="never" class="summary-card">
      <div v-if="paperScore" class="score-hero" :class="paperScore.passed ? 'score-hero--pass' : 'score-hero--gap'">
        <div class="score-hero__main">
          <span class="score-hero__eyebrow">{{ paperScore.paperTitle }} · 100 分制模拟估分</span>
          <div class="score-hero__num">
            <strong class="zj-tabular">{{ formatScoreUnits(paperScore.scoreUnits) }}</strong>
            <span>/ 100 分</span>
          </div>
        </div>
        <div class="score-hero__status">
          <span class="score-pill" :class="paperScore.passed ? 'score-pill--pass' : 'score-pill--gap'">
            {{ paperScore.passed ? '已过 90 分及格线 ✓' : `距 90 分还差 ${scoreGapText} 分` }}
          </span>
          <p class="score-hero__meta">
            <template v-if="paperScore.saved">已记录到通关看板</template>
            <template v-if="paperScore.bestScoreUnits !== null"> · 本卷历史最高 {{ formatScoreUnits(paperScore.bestScoreUnits) }} 分</template>
          </p>
        </div>
      </div>

      <header v-else class="summary-head">
        <h2>{{ !showAnswers && round.exhausted ? '本轮特训已完成' : '本轮已结束' }}</h2>
        <p v-if="retryRoundMode" class="zj-muted">错题回炉结果已同步更新至你的错题计数。</p>
      </header>

      <p v-if="showAnswers" class="summary-viewed">本次速览了 <strong>{{ stats.viewed }}</strong> 道题</p>
      <template v-else>
        <dl class="practice__summary">
          <div>
            <dt>正确率</dt>
            <dd class="zj-tabular">{{ accuracy }}</dd>
          </div>
          <div>
            <dt>答对 / 总题数</dt>
            <dd class="zj-tabular">{{ stats.correct }} / {{ total }}</dd>
          </div>
          <div>
            <dt>用时</dt>
            <dd class="zj-tabular">{{ elapsed }}</dd>
          </div>
        </dl>
        <p class="summary-detail zj-muted">
          已答 {{ stats.answered }} 道 · 答对 {{ stats.correct }} 道 · 答错 {{ wrongItems.length }} 道
          <span v-if="stats.skipped"> · 跳过 {{ stats.skipped }} 道</span>
        </p>
      </template>

      <div class="summary-actions">
        <el-button
          v-if="!showAnswers && wrongItems.length > 0"
          type="warning"
          size="large"
          :loading="busy"
          @click="retryWrongOnly"
        >
          只重练本轮错题（{{ wrongItems.length }} 道）
        </el-button>
        <el-button v-if="paperSubmitted && wrongItems.length > 0" size="large" @click="reviewPaper(true)">
          查看本卷错题
        </el-button>
        <el-button v-else-if="paperSubmitted" size="large" @click="reviewPaper(false)">查看批改详情</el-button>
        <el-button v-if="byPaper" type="primary" size="large" :loading="busy" @click="restartCurrentPaper">再模拟一遍本卷</el-button>
        <el-button v-else type="primary" size="large" @click="reset">再刷一轮</el-button>
        <NuxtLink to="/">
          <el-button size="large">返回通关看板</el-button>
        </NuxtLink>
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.practice {
  max-width: 880px;
  margin-inline: auto;
  display: grid;
  gap: 18px;
}

.practice--active {
  max-width: 1180px;
}

.practice :deep(.page-header) { margin-bottom: 0; }

/* 配置卡片 */
.source-cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
}

.source-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  padding: 15px 16px;
  border-radius: var(--zj-radius);
  border: 1.5px solid var(--zj-border);
  background: var(--zj-surface-muted);
  text-align: left;
  cursor: pointer;
  transition: all 150ms ease;
}

.source-card:hover {
  border-color: var(--zj-primary-border);
  background: var(--zj-surface);
}

.source-card.is-active {
  border-color: var(--zj-primary);
  background: var(--zj-primary-weak);
  box-shadow: 0 0 0 3px rgba(21, 94, 117, 0.08);
}

.source-card strong {
  font-size: 15px;
  color: var(--zj-text);
}

.source-card span {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--zj-text-muted);
}

.source-card__tag {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px !important;
  font-weight: 600;
  background: var(--zj-primary);
  color: #fff !important;
}

.source-card__tag--warn {
  background: var(--zj-warning);
}

.source-card__tag--muted {
  background: var(--zj-border-strong);
  color: var(--zj-text) !important;
}

.setup-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.practice__types {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.practice__types :deep(.el-checkbox.is-bordered) {
  margin: 0;
  border-radius: var(--zj-radius-sm);
}

.practice__paper-picker {
  display: flex;
  width: 100%;
  gap: 8px;
}

.practice__paper-picker .el-select {
  flex: 1;
  min-width: 0;
}

.setup-alert {
  margin-bottom: 16px;
}

.setup-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding-top: 16px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.setup-footer__meta {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13.5px;
}

.preset-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.preset-chip {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--zj-border);
  background: var(--zj-surface-muted);
  color: var(--zj-text-regular);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: all 140ms ease;
}

.preset-chip:hover {
  border-color: var(--zj-primary);
  color: var(--zj-primary);
}

.preset-chip.is-active {
  background: var(--zj-primary);
  border-color: var(--zj-primary);
  color: #fff;
}

/* 顶部进度条 */
.practice__progress {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  padding: 12px 16px;
  border-radius: var(--zj-radius);
  background: var(--zj-surface);
  border: 1px solid var(--zj-border);
  box-shadow: var(--zj-shadow-sm);
}

.practice__progress--paper {
  position: sticky;
  top: 66px;
  z-index: 10;
}

.practice__progress-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  font-size: 14px;
}

.practice__badge {
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--zj-primary-weak);
  color: var(--zj-primary);
  font-size: 12.5px;
  font-weight: 600;
}

.practice__badge--warn {
  background: var(--zj-warning-weak);
  color: var(--zj-warning);
}

.practice__view-controls {
  margin-inline-start: auto;
  max-width: 100%;
  padding: 2px;
  overflow-x: auto;
}

.practice__workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 264px;
  align-items: start;
  gap: var(--zj-section-gap);
}

.practice__body,
.practice__group {
  display: grid;
  gap: 14px;
  min-width: 0;
}

.practice__group[data-paper-index] { gap: 6px; }
.practice__group[data-paper-index] .el-alert { margin-block: 12px; }
.practice__aside { position: sticky; top: 80px; }
.practice__aside--paper { top: 136px; }
.practice .practice__nav-toggle { display: none; }

.mistake-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 14px;
  border-radius: var(--zj-radius-sm);
  background: var(--zj-warning-weak);
  border: 1px solid var(--zj-warning-border);
  font-size: 13px;
  color: #92400e;
}

.practice__scenario {
  background: var(--zj-surface-muted);
  border: 1px solid var(--zj-border);
  border-left: 3px solid var(--zj-primary);
  border-radius: var(--zj-radius);
  padding: 16px 18px;
}

.practice__scenario header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
}

.practice__scenario p {
  margin: 8px 0 0;
  line-height: 1.78;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.practice__feedback {
  display: grid;
  gap: 6px;
  border: 1px solid var(--zj-danger-border);
  border-left: 4px solid var(--zj-danger);
  border-radius: var(--zj-radius-sm);
  padding: 12px 16px;
  background: var(--zj-danger-weak);
}

.practice__feedback--correct {
  border-color: var(--zj-success-border);
  border-left-color: var(--zj-success);
  background: var(--zj-success-weak);
}

.practice__feedback-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.practice__delta {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  background: rgba(15, 23, 42, 0.08);
  color: var(--zj-text);
}

.practice__delta.is-clear {
  background: var(--zj-success);
  color: #fff;
}

.practice__correct-answer,
.practice__explanation {
  font-size: 14px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.practice__unanswered { margin: 0 0 8px; font-size: 13.5px; }

.practice__footer-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.shortcut-hint {
  font-size: 12.5px;
}

.practice__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.practice__buttons {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
}

.practice__quantity { width: 124px; }

/* 小结与 100 分制成绩单 */
.summary-head h2 { margin: 0 0 4px; }
.summary-viewed { font-size: 16px; }

.score-hero {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 22px;
  border-radius: var(--zj-radius);
  margin-bottom: 20px;
}

.score-hero--pass {
  background: linear-gradient(135deg, #ecfdf5 0%, #d1fae5 100%);
  border: 1px solid var(--zj-success-border);
}

.score-hero--gap {
  background: linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%);
  border: 1px solid var(--zj-warning-border);
}

.score-hero__eyebrow {
  font-size: 13px;
  font-weight: 500;
  color: var(--zj-text-regular);
}

.score-hero__num {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-top: 6px;
}

.score-hero__num strong {
  font-size: clamp(36px, 6vw, 48px);
  line-height: 1;
  color: var(--zj-text);
}

.score-hero__num span {
  font-size: 15px;
  color: var(--zj-text-muted);
}

.score-hero__status {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.score-pill {
  padding: 5px 14px;
  border-radius: 999px;
  font-size: 14px;
  font-weight: 600;
}

.score-pill--pass {
  background: var(--zj-success);
  color: #fff;
}

.score-pill--gap {
  background: var(--zj-warning);
  color: #fff;
}

.score-hero__meta {
  margin: 0;
  font-size: 13px;
  color: var(--zj-text-regular);
}

.practice__summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin: 18px 0;
}

.practice__summary > div {
  padding: 14px 16px;
  border-radius: var(--zj-radius-sm);
  background: var(--zj-surface-muted);
  border: 1px solid var(--zj-border);
}

.practice__summary dt {
  color: var(--zj-text-muted);
  font-size: 13px;
}

.practice__summary dd {
  margin: 6px 0 0;
  font-size: clamp(18px, 3vw, 24px);
  font-weight: 700;
  color: var(--zj-text);
}

.summary-detail {
  margin: 0 0 20px;
  font-size: 14px;
}

.summary-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

@media (max-width: 960px) {
  .practice__workspace { grid-template-columns: minmax(0, 1fr); }
  .practice__aside { display: none; }
  .practice .practice__nav-toggle { display: inline-flex; }
  .shortcut-hint { display: none; }
}

@media (max-width: 720px) {
  .source-cards,
  .setup-grid,
  .practice__summary {
    grid-template-columns: 1fr;
  }

  .score-hero__status {
    align-items: flex-start;
  }
}
</style>
