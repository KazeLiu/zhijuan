import { randomInt } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { TRUE_FALSE_OPTIONS } from '../../shared/constants'
import type { PracticeFeedback, PracticeGroupFeedback, PracticeItemRef, PracticeQuestionGroup, PracticeQueue } from '../../shared/types/practice'
import { BANK_QUESTION_TYPES, type BankQuestionType, type QuestionContentInput } from '../../shared/types/question-bank'
import type { CandidateAnswer, QuestionOption } from '../../shared/types/question'
import { listMyMistakePracticeQuestions, updateExamMistakeCount, type PracticeExamQuestion } from '../db/queries/mistakes'
import { decreasePracticeMistakeCount, practiceMistakeWeights, savePracticeMistake } from '../db/queries/practice-mistakes'
import { countBankRecords, findBankRecord, findBankRecords, listBankRecords, type BankRecord } from '../db/queries/question-bank'
import { withTransaction } from '../utils/db'
import { throwApi } from '../utils/respond'
import { isPlainObject, readExpectedVersion } from '../utils/validate'
import { gradeAnswer, normalizeCandidateAnswer } from './grading'
import { paperQuestionKey } from './paper-question-keys'
import { readPaperTitle } from './paper-sources'
import { listOrderedPaperBankRecords } from './papers'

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
    add(paperQuestionKey(row.stem, options.map((option) => option.text)), row)
  }
  return (item: BankRecord, partIndex: number) => {
    const matches = new Set(index.get(`bank:${item.id}:${partIndex}`))
    if (!index.size) return matches
    if (item.originQuestionId && !item.scenario) {
      for (const row of index.get(`origin:${item.originQuestionId}`) ?? []) matches.add(row)
    }
    const part = item.scenario?.questions[partIndex] ?? item
    const key = paperQuestionKey(part.stem, part.type === 'true_false' ? [] : part.options.map((option) => option.text))
    for (const row of index.get(key) ?? []) {
      // 同组子题可能题面相同，来源明确时只更新对应位置。
      if (row.source_bank_item_id !== item.id) matches.add(row)
    }
    return matches
  }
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

function practiceMistakePool(db: DatabaseSync, name: string, now: number, types: readonly BankQuestionType[]) {
  const examMistakes = examMistakeLookup(db, name, now)
  const weights = practiceMistakeWeights(db, name)
  const mistakes: Array<{ item: BankRecord; weight: number }> = []
  const rest: BankRecord[] = []
  for (const item of activePracticeItems(db, types)) {
    // 同一题的不同来源和情景子题只占一个名额，按其中最高计数抽取。
    let weight = weights.get(item.id) ?? 0
    for (let i = 0; i < (item.scenario?.questions.length ?? 1); i++) {
      for (const row of examMistakes(item, i)) weight = Math.max(weight, row.mistake_count)
    }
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

function readPracticeSource({ types, paperTitle, mistakesOnly = false }: Record<string, unknown>) {
  if (typeof mistakesOnly !== 'boolean' || (mistakesOnly && paperTitle !== undefined)) {
    throwApi('VALIDATION_FAILED', '刷题来源设置无效')
  }
  const title = paperTitle === undefined ? null : readPaperTitle(paperTitle)
  if (title !== null && types === undefined) return { title, types: BANK_QUESTION_TYPES, mistakesOnly }
  if (!Array.isArray(types) || !types.length || types.length > BANK_QUESTION_TYPES.length
    || !types.every((type) => BANK_QUESTION_TYPES.some((allowed) => allowed === type))) {
    throwApi('VALIDATION_FAILED', '请至少选择一种题型')
  }
  return { title, types: BANK_QUESTION_TYPES.filter((type) => types.includes(type)), mistakesOnly }
}

function paperPracticeItems(db: DatabaseSync, title: string, types: readonly BankQuestionType[]) {
  return listOrderedPaperBankRecords(db, title).filter((item) => item.status === 'active' && types.includes(item.type))
}

export function countPracticeItems(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number) {
  const { title, types, mistakesOnly } = readPracticeSource(body)
  if (mistakesOnly) return { maximum: practiceMistakePool(db, name, now, types).mistakes.length }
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
  if (title !== null) {
    const items = paperPracticeItems(db, title, types)
    const limit = practiceLimit(quantity, items.length)
    if (!items.length) throwApi('QUESTION_BANK_ITEM_UNAVAILABLE', '这份试卷没有符合条件的已启用题目')
    return { items: items.slice(0, limit).map(practiceRef) }
  }
  if (!mistakesOnly && typeof prioritizeMistakes !== 'boolean') throwApi('VALIDATION_FAILED', '缺少是否优先做错题的设置')
  if (!mistakesOnly && !prioritizeMistakes) {
    const items = activePracticeItems(db, types)
    const limit = practiceLimit(quantity, items.length)
    return { items: shuffled(items).slice(0, limit).map(practiceRef) }
  }
  const { mistakes, rest } = practiceMistakePool(db, name, now, types)
  if (mistakesOnly) {
    if (!mistakes.length) throwApi('VALIDATION_FAILED', '所选题型没有可练习的错题')
    return { items: pickMistakes(mistakes, practiceLimit(quantity, mistakes.length)).map(practiceRef) }
  }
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

export function readPracticeQuestions({ item, parts }: ReturnType<typeof practiceItem>, showAnswers: boolean): PracticeQuestionGroup {
  return { questions: parts.map((part, index) => ({
    id: `${item.id}:${index}`, position: index + 1,
    type: part.type, stem: part.stem, maxScoreUnits: 0, multiple: part.type === 'multiple_choice',
    options: part.type === 'true_false' ? TRUE_FALSE_OPTIONS.map((option) => ({ ...option })) : part.options,
    blanks: part.answerDefinition.blanks.map(({ id }) => ({ id, maxScoreUnits: 0 })), caseSensitive: false,
    scenario: practiceScenario(item, index),
    ...(showAnswers ? { shownAnswer: shownAnswer(part) } : {}),
  })) }
}

export function readPracticePaperQuestions(db: DatabaseSync, body: Record<string, unknown>): Array<PracticeQuestionGroup | null> {
  return readPracticeSheet(db, body.items).map(({ available }) => available && readPracticeQuestions(available, body.showAnswers === true))
}

function gradePracticePart(id: string, index: number, part: QuestionContentInput, raw: unknown) {
  const question = {
    ...part, id, maxScoreUnits: Math.max(1, part.answerDefinition.blanks.length),
    options: part.type === 'true_false' ? TRUE_FALSE_OPTIONS.map((option) => ({ ...option })) : part.options,
  }
  const answer = normalizeCandidateAnswer(question, raw)
  if (!answer) throwApi('ANSWER_INVALID', '请先作答')
  const correct = gradeAnswer(question, answer) === question.maxScoreUnits
  const feedback: PracticeFeedback = { correct, explanation: part.explanation,
    correctAnswer: { optionIds: part.answerDefinition.correctOptionIds, blanks: part.answerDefinition.blanks } }
  return { index, feedback, part, options: question.options, answer }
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
  const result = gradePracticePart(item.id, index, part, body.answer)
  savePracticeResults(db, name, now, [{ item, results: [result] }])
  return result.feedback
}

export function checkPracticeGroup(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number): PracticeGroupFeedback {
  const group = gradePracticeGroup(practiceItem(db, body), body.answers, false)
  savePracticeResults(db, name, now, [group])
  return group.feedback
}

function gradePracticeGroup({ item, parts }: ReturnType<typeof practiceItem>, answers: unknown, sheet: boolean) {
  if (!Array.isArray(answers) || answers.length !== parts.length) throwApi('ANSWER_INVALID', '请答完本题再提交')
  const results = parts.map((part, index) => sheet && answers[index] === null ? null : gradePracticePart(item.id, index, part, answers[index]))
  if (!results.some(Boolean)) throwApi('ANSWER_INVALID', '请先作答')
  const feedback: PracticeGroupFeedback = {
    correct: results.every((result) => !result || result.feedback.correct),
    parts: results.map((result) => result?.feedback ?? null),
  }
  return { item, results, feedback }
}

export function checkPracticePaper(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number): Array<PracticeGroupFeedback | null> {
  const groups = readPracticeSheet(db, body.items).map(({ available, answers }) => available && gradePracticeGroup(available, answers, true))
  savePracticeResults(db, name, now, groups)
  return groups.map((group) => group?.feedback ?? null)
}
