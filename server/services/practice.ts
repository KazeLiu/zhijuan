import { randomInt } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { PASS_SCORE_UNITS, SCORE_TOTAL_UNITS, TRUE_FALSE_OPTIONS } from '../../shared/constants'
import type {
  PaperScoreSummary,
  PracticeFeedback,
  PracticeGroupFeedback,
  PracticeItemRef,
  PracticePaperSubmitResult,
  PracticeQuestionGroup,
  PracticeQueue,
  StudyDashboardDTO,
} from '../../shared/types/practice'
import { BANK_QUESTION_TYPES, type BankQuestionType, type QuestionContentInput } from '../../shared/types/question-bank'
import type { CandidateAnswer, QuestionOption, QuestionType, ScenarioContext } from '../../shared/types/question'
import { listMyMistakePracticeQuestions, updateExamMistakeCount, type PracticeExamQuestion } from '../db/queries/mistakes'
import { insertPaperPracticeRecord, listRecentPaperPractices, listUserPaperPracticeStats } from '../db/queries/paper-practice'
import { decreasePracticeMistakeCount, practiceMistakeWeights, savePracticeMistake } from '../db/queries/practice-mistakes'
import { countBankRecords, findBankRecord, findBankRecords, listBankRecords, type BankRecord } from '../db/queries/question-bank'
import { withTransaction } from '../utils/db'
import { compactQuestionText } from '../utils/question-search-text'
import { throwApi } from '../utils/respond'
import { isPlainObject, readExpectedVersion } from '../utils/validate'
import { gradeAnswer, normalizeCandidateAnswer } from './grading'
import { paperQuestionKey } from './paper-question-keys'
import { readPaperTitle } from './paper-sources'
import { listOrderedPaperBankRecords, listPapers } from './papers'
import { rollingQuestionScoreUnits } from './rolling-paper'

const MAX_PRACTICE_SHEET_ITEMS = 500

function fallbackMistakeKey(type: QuestionType, material: string | null, stem: string, optionTexts: string[]): string {
  const matKey = material ? compactQuestionText(material) : ''
  return `${type}:${matKey}:${paperQuestionKey(stem, optionTexts)}`
}

function examRowScenarioMaterial(raw: string | null): string | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<ScenarioContext>
    return typeof parsed.material === 'string' ? parsed.material : null
  } catch {
    return null
  }
}

function examMistakeLookup(db: DatabaseSync, name: string, now: number) {
  const index = new Map<string, PracticeExamQuestion[]>()
  function add(key: string, row: PracticeExamQuestion) {
    const matches = index.get(key)
    if (matches) matches.push(row)
    else index.set(key, [row])
  }
  for (const row of listMyMistakePracticeQuestions(db, name, now)) {
    if (row.source_bank_item_id) add(`bank:${row.source_bank_item_id}:${row.part_index}`, row)
    add(`origin:${row.id}`, row)
    const options = row.type === 'true_false' ? [] : JSON.parse(row.options_json) as QuestionOption[]
    const material = examRowScenarioMaterial(row.scenario_json)
    add(fallbackMistakeKey(row.type, material, row.stem, options.map((option) => option.text)), row)
  }
  return (item: BankRecord, partIndex: number) => {
    const matches = new Set(index.get(`bank:${item.id}:${partIndex}`))
    if (!index.size) return matches
    if (item.originQuestionId && !item.scenario) {
      for (const row of index.get(`origin:${item.originQuestionId}`) ?? []) matches.add(row)
    }
    const part = item.scenario?.questions[partIndex] ?? item
    const material = item.scenario?.material ?? null
    const key = fallbackMistakeKey(
      part.type as QuestionType,
      material,
      part.stem,
      part.type === 'true_false' ? [] : part.options.map((option) => option.text),
    )
    for (const row of index.get(key) ?? []) {
      // 同组子题可能题面相同，来源明确时只更新对应位置。
      if (row.source_bank_item_id !== item.id) matches.add(row)
    }
    return matches
  }
}

function itemMistakeWeight(
  item: BankRecord,
  examMistakes: ReturnType<typeof examMistakeLookup>,
  weights: Map<string, number>,
): number {
  let weight = weights.get(item.id) ?? 0
  for (let i = 0; i < (item.scenario?.questions.length ?? 1); i++) {
    for (const row of examMistakes(item, i)) weight = Math.max(weight, row.mistake_count)
  }
  return weight
}

function shuffled<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    const current = items[i]!
    items[i] = items[j]!
    items[j] = current
  }
  return items
}

function practiceRef(item: BankRecord): PracticeItemRef {
  return { id: item.id, expectedVersion: item.version, count: item.scenario?.questions.length ?? 1 }
}

function activePracticeItems(db: DatabaseSync, types: readonly BankQuestionType[]) {
  return listBankRecords(db, { status: 'active' }).filter((item) => types.includes(item.type))
}

function paperPracticeItems(db: DatabaseSync, title: string, types: readonly BankQuestionType[]) {
  return listOrderedPaperBankRecords(db, title).filter((item) => item.status === 'active' && types.includes(item.type))
}

function practiceMistakePool(
  db: DatabaseSync,
  name: string,
  now: number,
  types: readonly BankQuestionType[],
  paperTitle: string | null = null,
) {
  const examMistakes = examMistakeLookup(db, name, now)
  const weights = practiceMistakeWeights(db, name)
  const pool = paperTitle !== null ? paperPracticeItems(db, paperTitle, types) : activePracticeItems(db, types)
  const mistakes: Array<{ item: BankRecord; weight: number }> = []
  const rest: BankRecord[] = []
  for (const item of pool) {
    // 同一题的不同来源和情景子题只占一个名额，按其中最高计数抽取。
    const weight = itemMistakeWeight(item, examMistakes, weights)
    if (weight > 0) mistakes.push({ item, weight })
    else rest.push(item)
  }
  return { mistakes, rest }
}

function pickMistakes(mistakes: Array<{ item: BankRecord; weight: number }>, limit: number) {
  // 指数分布的随机排序实现按权重无放回抽样。
  const ranked = mistakes.map(({ item, weight }) => {
    const uniform = (randomInt(2 ** 32) + 1) / (2 ** 32 + 1)
    return { item, rank: -Math.log(uniform) / weight }
  })
  return ranked.sort((a, b) => a.rank - b.rank).slice(0, limit).map(({ item }) => item)
}

function readPracticeSource({ types, paperTitle, mistakesOnly = false }: Record<string, unknown>): {
  title: string | null
  types: readonly BankQuestionType[]
  mistakesOnly: boolean
} {
  if (typeof mistakesOnly !== 'boolean') {
    throwApi('VALIDATION_FAILED', '刷题来源设置无效')
  }
  const title = paperTitle === undefined || paperTitle === '' ? null : readPaperTitle(paperTitle)
  if (title !== null && types === undefined) return { title, types: BANK_QUESTION_TYPES, mistakesOnly }
  if (!Array.isArray(types) || !types.length || types.length > BANK_QUESTION_TYPES.length
    || !types.every((type) => BANK_QUESTION_TYPES.some((allowed) => allowed === type))) {
    throwApi('VALIDATION_FAILED', '请至少选择一种题型')
  }
  return { title, types: BANK_QUESTION_TYPES.filter((type) => types.includes(type)), mistakesOnly }
}

export function countPracticeItems(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number) {
  const { title, types, mistakesOnly } = readPracticeSource(body)
  if (mistakesOnly) return { maximum: practiceMistakePool(db, name, now, types, title).mistakes.length }
  const maximum = title === null
    ? types.reduce((total, type) => total + countBankRecords(db, { status: 'active', type }), 0)
    : paperPracticeItems(db, title, types).length
  return { maximum }
}

function practiceLimit(quantity: number | undefined, maximum: number) {
  if (quantity !== undefined && quantity > maximum) {
    throwApi('VALIDATION_FAILED', maximum ? `当前最多可刷 ${maximum} 道题，请调整数量` : '所选范围没有可练习的题目')
  }
  return quantity ?? maximum
}

export function startPractice(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number): PracticeQueue {
  const { title, types, mistakesOnly } = readPracticeSource(body)
  const { quantity, prioritizeMistakes } = body
  if (quantity !== undefined && (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1)) {
    throwApi('VALIDATION_FAILED', '刷题数量须为正整数')
  }
  if (mistakesOnly) {
    const { mistakes } = practiceMistakePool(db, name, now, types, title)
    if (!mistakes.length) throwApi('VALIDATION_FAILED', title ? `《${title}》当前没有待攻克的错题` : '所选题型没有可练习的错题')
    return { items: pickMistakes(mistakes, practiceLimit(quantity, mistakes.length)).map(practiceRef) }
  }
  if (title !== null) {
    const items = paperPracticeItems(db, title, types)
    const limit = practiceLimit(quantity, items.length)
    if (!items.length) throwApi('QUESTION_BANK_ITEM_UNAVAILABLE', '这份试卷没有符合条件的已启用题目')
    return { items: items.slice(0, limit).map(practiceRef) }
  }
  if (typeof prioritizeMistakes !== 'boolean') throwApi('VALIDATION_FAILED', '缺少是否优先做错题的设置')
  if (!prioritizeMistakes) {
    const items = activePracticeItems(db, types)
    if (!items.length) throwApi('VALIDATION_FAILED', '所选范围没有可练习的题目')
    const limit = practiceLimit(quantity, items.length)
    return { items: shuffled(items).slice(0, limit).map(practiceRef) }
  }
  const { mistakes, rest } = practiceMistakePool(db, name, now, types)
  if (mistakes.length + rest.length === 0) throwApi('VALIDATION_FAILED', '所选范围没有可练习的题目')
  const limit = practiceLimit(quantity, mistakes.length + rest.length)
  const normalCount = limit / 5
  const mix = limit < mistakes.length && Number.isInteger(normalCount) && rest.length >= normalCount
  const wrongCount = mix ? limit - normalCount : Math.min(mistakes.length, limit)
  const wrong = pickMistakes(mistakes, wrongCount)
  const selected = wrongCount === limit ? wrong : wrong.concat(shuffled(rest).slice(0, limit - wrongCount))
  return { items: selected.map(practiceRef) }
}

function readPracticeRef(body: Record<string, unknown>) {
  if (typeof body.id !== 'string' || !body.id) throwApi('VALIDATION_FAILED', '缺少题目 ID')
  return { id: body.id, version: readExpectedVersion(body) }
}

function availablePracticeItem(item: BankRecord | undefined, version: number) {
  if (!item || item.status !== 'active' || item.version !== version) return null
  let parts: QuestionContentInput[]
  if (item.scenario) parts = item.scenario.questions
  else {
    const { type, stem, options, answerDefinition, explanation } = item
    if (type === 'scenario') return null
    parts = [{ type, stem, options, answerDefinition, explanation }]
  }
  return { item, parts }
}

export function practiceItem(db: DatabaseSync, body: Record<string, unknown>) {
  const { id, version } = readPracticeRef(body)
  const available = availablePracticeItem(findBankRecord(db, id), version)
  if (!available) throwApi('QUESTION_BANK_ITEM_UNAVAILABLE', '这道题暂不能练习，可跳过继续')
  return available
}

function readPracticeSheet(db: DatabaseSync, items: unknown) {
  if (!Array.isArray(items) || !items.length) throwApi('VALIDATION_FAILED', '缺少考卷题目')
  if (items.length > MAX_PRACTICE_SHEET_ITEMS) throwApi('VALIDATION_FAILED', `单次最多提交 ${MAX_PRACTICE_SHEET_ITEMS} 道题`)
  const refs = items.map((entry: unknown) => {
    if (!isPlainObject(entry)) throwApi('VALIDATION_FAILED', '考卷题目格式不正确')
    return { ...readPracticeRef(entry), answers: entry.answers }
  })
  const ids = [...new Set(refs.map(({ id }) => id))]
  if (ids.length !== refs.length) throwApi('VALIDATION_FAILED', '考卷中有重复题目')
  const records = new Map<string, BankRecord>()
  for (let start = 0; start < ids.length; start += 500) {
    for (const record of findBankRecords(db, ids.slice(start, start + 500))) records.set(record.id, record)
  }
  return refs.map(({ id, version, answers }) => ({ available: availablePracticeItem(records.get(id), version), answers }))
}

function shownAnswer({ type, answerDefinition }: QuestionContentInput): CandidateAnswer {
  if (type !== 'fill_blank') return { type, selectedOptionIds: answerDefinition.correctOptionIds }
  return { type, values: Object.fromEntries(answerDefinition.blanks.map(({ id, acceptedAnswers }) => [id, acceptedAnswers[0] ?? ''])) }
}

function practiceScenario(item: BankRecord, index: number) {
  return item.scenario ? { groupId: item.id, material: item.scenario.material, index: index + 1, total: item.scenario.questions.length } : null
}

export function readPracticeQuestions(
  { item, parts }: ReturnType<typeof practiceItem>,
  showAnswers: boolean,
  mistakeCount?: number,
): PracticeQuestionGroup {
  return {
    questions: parts.map((part, index) => ({
      id: `${item.id}:${index}`, position: index + 1,
      type: part.type, stem: part.stem, maxScoreUnits: 0, multiple: part.type === 'multiple_choice',
      options: part.type === 'true_false' ? TRUE_FALSE_OPTIONS.map((option) => ({ ...option })) : part.options,
      blanks: part.answerDefinition.blanks.map(({ id }) => ({ id, maxScoreUnits: 0 })), caseSensitive: false,
      scenario: practiceScenario(item, index),
      ...(showAnswers ? { shownAnswer: shownAnswer(part) } : {}),
    })),
    ...(mistakeCount !== undefined ? { mistakeCount } : {}),
  }
}

export function readPracticeQuestionForUser(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number): PracticeQuestionGroup {
  const loaded = practiceItem(db, body)
  const examMistakes = examMistakeLookup(db, name, now)
  const weights = practiceMistakeWeights(db, name)
  return readPracticeQuestions(loaded, body.showAnswers === true, itemMistakeWeight(loaded.item, examMistakes, weights))
}

export function readPracticePaperQuestions(
  db: DatabaseSync,
  body: Record<string, unknown>,
  name?: string,
  now?: number,
): Array<PracticeQuestionGroup | null> {
  const examMistakes = name && now !== undefined ? examMistakeLookup(db, name, now) : null
  const weights = name ? practiceMistakeWeights(db, name) : null
  return readPracticeSheet(db, body.items).map(({ available }) => {
    if (!available) return null
    const count = examMistakes && weights ? itemMistakeWeight(available.item, examMistakes, weights) : undefined
    return readPracticeQuestions(available, body.showAnswers === true, count)
  })
}

function emptyAnswerForPart(part: QuestionContentInput): CandidateAnswer {
  if (part.type === 'fill_blank') {
    return { type: 'fill_blank', values: Object.fromEntries(part.answerDefinition.blanks.map(({ id }) => [id, ''])) }
  }
  return { type: part.type, selectedOptionIds: [] }
}

function gradePracticePart(
  id: string,
  index: number,
  part: QuestionContentInput,
  raw: unknown,
  scenario: ScenarioContext | null,
  allowEmpty = false,
) {
  const weightUnits = rollingQuestionScoreUnits({ type: part.type, answerDefinition: part.answerDefinition, scenario })
  const question = {
    ...part, id, maxScoreUnits: weightUnits,
    options: part.type === 'true_false' ? TRUE_FALSE_OPTIONS.map((option) => ({ ...option })) : part.options,
  }
  const normalized = normalizeCandidateAnswer(question, raw)
  if (!normalized && !allowEmpty) throwApi('ANSWER_INVALID', '请先作答')
  const answer = normalized ?? emptyAnswerForPart(part)
  const earnedUnits = normalized ? gradeAnswer(question, normalized) : 0
  const correct = normalized !== null && earnedUnits === question.maxScoreUnits
  const feedback: PracticeFeedback = { correct, explanation: part.explanation,
    correctAnswer: { optionIds: part.answerDefinition.correctOptionIds, blanks: part.answerDefinition.blanks } }
  return { index, feedback, part, options: question.options, answer, earnedUnits, weightUnits }
}

function savePracticeResults(db: DatabaseSync, name: string, now: number,
  groups: Array<{ item: BankRecord; results: Array<ReturnType<typeof gradePracticePart> | null> } | null>) {
  withTransaction(db, () => {
    const examMistakes = examMistakeLookup(db, name, now)
    for (const group of groups) {
      if (!group) continue
      const { item, results } = group
      for (const result of results) {
        if (!result) continue
        const { index, part, options, answer, feedback } = result
        for (const row of examMistakes(item, index)) updateExamMistakeCount(db, row, feedback.correct)
        if (feedback.correct) decreasePracticeMistakeCount(db, name, item.id, index)
        else savePracticeMistake(db, name, item.id, index, {
          submittedAt: now, type: part.type, stem: part.stem, scenario: practiceScenario(item, index),
          options, userAnswer: answer, correctAnswer: feedback.correctAnswer, explanation: part.explanation,
        })
      }
    }
  })
}

export function checkPracticeAnswer(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number): PracticeFeedback {
  const { item, parts } = practiceItem(db, body)
  const index = typeof body.index === 'number' && Number.isInteger(body.index) ? body.index : -1
  const part = parts[index]
  if (!part) throwApi('VALIDATION_FAILED', '题目序号无效')
  const result = gradePracticePart(item.id, index, part, body.answer, practiceScenario(item, index))
  savePracticeResults(db, name, now, [{ item, results: [result] }])
  return result.feedback
}

export function checkPracticeGroup(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number): PracticeGroupFeedback {
  const group = gradePracticeGroup(practiceItem(db, body), body.answers, body.allowEmpty === true)
  savePracticeResults(db, name, now, [group])
  const examMistakes = examMistakeLookup(db, name, now)
  const weights = practiceMistakeWeights(db, name)
  return {
    ...group.feedback,
    remainingMistakeCount: itemMistakeWeight(group.item, examMistakes, weights),
  }
}

function gradePracticeGroup({ item, parts }: ReturnType<typeof practiceItem>, answers: unknown, allowEmpty: boolean) {
  if (!Array.isArray(answers) || answers.length !== parts.length) throwApi('ANSWER_INVALID', '请答完本题再提交')
  const results = parts.map((part, index) => (
    gradePracticePart(item.id, index, part, answers[index], practiceScenario(item, index), allowEmpty)
  ))
  const feedback: PracticeGroupFeedback = {
    correct: results.every((result) => result.feedback.correct),
    parts: results.map((result) => result.feedback),
  }
  return { item, results, feedback }
}

export function checkPracticePaper(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number): Array<PracticeGroupFeedback | null> {
  const groups = readPracticeSheet(db, body.items).map(({ available, answers }) => available && gradePracticeGroup(available, answers, true))
  savePracticeResults(db, name, now, groups)
  const examMistakes = examMistakeLookup(db, name, now)
  const weights = practiceMistakeWeights(db, name)
  return groups.map((group) => (
    group
      ? { ...group.feedback, remainingMistakeCount: itemMistakeWeight(group.item, examMistakes, weights) }
      : null
  ))
}

function itemFullWeightUnits(item: BankRecord): number {
  if (item.scenario) {
    return item.scenario.questions.reduce((sum, part, idx) => (
      sum + rollingQuestionScoreUnits({ type: part.type, answerDefinition: part.answerDefinition, scenario: practiceScenario(item, idx) })
    ), 0)
  }
  if (item.type === 'scenario') return 0
  return rollingQuestionScoreUnits({ type: item.type, answerDefinition: item.answerDefinition, scenario: null })
}

export function submitPracticePaper(
  db: DatabaseSync,
  name: string,
  body: Record<string, unknown>,
  now: number,
): PracticePaperSubmitResult {
  const rawItems = Array.isArray(body.items) ? body.items : []
  const groups = rawItems.length
    ? readPracticeSheet(db, rawItems).map(({ available, answers }) => available && gradePracticeGroup(available, answers, true))
    : []
  if (groups.length) savePracticeResults(db, name, now, groups)

  const examMistakes = examMistakeLookup(db, name, now)
  const weights = practiceMistakeWeights(db, name)
  const results = groups.map((group) => (
    group
      ? { ...group.feedback, remainingMistakeCount: itemMistakeWeight(group.item, examMistakes, weights) }
      : null
  ))

  const paperTitle = typeof body.paperTitle === 'string' && body.paperTitle.trim() ? readPaperTitle(body.paperTitle) : null
  const elapsedSeconds = typeof body.elapsedSeconds === 'number' && Number.isFinite(body.elapsedSeconds) && body.elapsedSeconds >= 0
    ? Math.min(Math.round(body.elapsedSeconds), 86_400)
    : 0
  const fullPaper = body.fullPaper === true

  let score: PaperScoreSummary | null = null
  if (paperTitle) {
    const paperItems = paperPracticeItems(db, paperTitle, BANK_QUESTION_TYPES)
    if (paperItems.length > 0) {
      const earnedByItem = new Map<string, { earned: number; correct: boolean }>()
      for (const group of groups) {
        if (!group) continue
        const earned = group.results.reduce((sum, res) => sum + (res?.earnedUnits ?? 0), 0)
        const allPartsAnswered = group.results.every((res) => res !== null)
        earnedByItem.set(group.item.id, { earned, correct: allPartsAnswered && group.feedback.correct })
      }
      // 如果已有在滚动模式中提前批改过的题，前端可附带 priorResults（已按原题 ID 汇总的正确题 ID 列表）
      const priorCorrectIds = new Set(
        Array.isArray(body.priorCorrectIds)
          ? body.priorCorrectIds.filter((id): id is string => typeof id === 'string')
          : [],
      )
      let rawMax = 0
      let rawEarned = 0
      let correctCount = 0
      for (const item of paperItems) {
        const weight = itemFullWeightUnits(item)
        rawMax += weight
        const graded = earnedByItem.get(item.id)
        if (graded) {
          rawEarned += graded.earned
          if (graded.correct) correctCount += 1
        } else if (priorCorrectIds.has(item.id)) {
          rawEarned += weight
          correctCount += 1
        }
      }
      const scoringMode: 'standard' | 'proportional' = rawMax === SCORE_TOTAL_UNITS ? 'standard' : 'proportional'
      const scoreUnits = rawMax > 0
        ? (scoringMode === 'standard' ? rawEarned : Math.round((rawEarned / rawMax) * SCORE_TOTAL_UNITS))
        : 0
      const passed = scoreUnits >= PASS_SCORE_UNITS
      let saved = false
      let bestScoreUnits: number | null = null
      if (fullPaper) {
        insertPaperPracticeRecord(db, {
          nameKey: name,
          paperTitle,
          scoreUnits,
          maxScoreUnits: SCORE_TOTAL_UNITS,
          passed,
          correctCount,
          totalCount: paperItems.length,
          elapsedSeconds,
          submittedAt: now,
        })
        saved = true
      }
      const stat = listUserPaperPracticeStats(db, name).get(paperTitle)
      bestScoreUnits = stat?.bestScoreUnits ?? null
      score = {
        paperTitle,
        scoreUnits,
        maxScoreUnits: SCORE_TOTAL_UNITS,
        passed,
        correctCount,
        totalCount: paperItems.length,
        elapsedSeconds,
        scoringMode,
        saved,
        bestScoreUnits,
      }
    }
  }

  return { results, score }
}

export function getStudyDashboard(db: DatabaseSync, name: string, now: number): StudyDashboardDTO {
  const papersList = listPapers(db, true)
  const { mistakes } = practiceMistakePool(db, name, now, BANK_QUESTION_TYPES)
  const mistakesByType: Record<BankQuestionType, number> = {
    fill_blank: 0,
    true_false: 0,
    single_choice: 0,
    multiple_choice: 0,
    scenario: 0,
  }
  const mistakesByPaper = new Map<string, number>()
  for (const { item } of mistakes) {
    mistakesByType[item.type] += 1
    for (const title of item.paperSources) {
      mistakesByPaper.set(title, (mistakesByPaper.get(title) ?? 0) + 1)
    }
  }
  const statsByPaper = listUserPaperPracticeStats(db, name)
  const papers = papersList.map(({ title, count }) => {
    const stat = statsByPaper.get(title)
    const bestScoreUnits = stat?.bestScoreUnits ?? null
    return {
      title,
      questionCount: count,
      activeMistakeCount: mistakesByPaper.get(title) ?? 0,
      bestScoreUnits,
      latestScoreUnits: stat?.latestScoreUnits ?? null,
      lastPracticedAt: stat?.lastPracticedAt ?? null,
      practiceCount: stat?.practiceCount ?? 0,
      passed: bestScoreUnits !== null && bestScoreUnits >= PASS_SCORE_UNITS,
    }
  })
  return {
    totalPapers: papers.length,
    passedPapers: papers.filter((paper) => paper.passed).length,
    totalActiveMistakes: mistakes.length,
    mistakesByType,
    papers,
    recentPractices: listRecentPaperPractices(db, name, 8),
  }
}
