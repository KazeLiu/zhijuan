import { randomInt } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { TRUE_FALSE_OPTIONS } from '../../shared/constants'
import type { PracticeFeedback, PracticeGroupFeedback, PracticeItemRef, PracticeQuestionGroup, PracticeQueue } from '../../shared/types/practice'
import { BANK_QUESTION_TYPES, type QuestionContentInput } from '../../shared/types/question-bank'
import type { CandidateAnswer, QuestionOption } from '../../shared/types/question'
import { listMyMistakePracticeQuestions, type PracticeExamQuestion } from '../db/queries/mistakes'
import { listPracticeMistakeBankIds, savePracticeMistake } from '../db/queries/practice-mistakes'
import { countBankRecords, findBankRecord, findBankRecords, listBankRecords, type BankRecord } from '../db/queries/question-bank'
import { withTransaction } from '../utils/db'
import { throwApi } from '../utils/respond'
import { isPlainObject, readExpectedVersion } from '../utils/validate'
import { gradeAnswer, normalizeCandidateAnswer } from './grading'
import { paperQuestionKey } from './paper-question-keys'
import { readPaperTitle } from './paper-sources'
import { listOrderedPaperBankRecords } from './papers'

function makeExamIndex(rows: PracticeExamQuestion[]) {
  const quizIds = new Set<string>()
  const bankIds = new Set<string>()
  const key = new Set<string>()
  for (const row of rows) {
    quizIds.add(row.id)
    if (row.source_bank_item_id) bankIds.add(row.source_bank_item_id)
    const options = row.type === 'true_false' ? [] : JSON.parse(row.options_json) as QuestionOption[]
    key.add(paperQuestionKey(row.stem, options.map((option) => option.text)))
  }
  return { quizIds, bankIds, key }
}

function examIndexContains(index: ReturnType<typeof makeExamIndex>, item: BankRecord) {
  if (index.bankIds.has(item.id) || (item.originQuestionId && index.quizIds.has(item.originQuestionId))) return true
  return (item.scenario?.questions ?? [item])
    .some((question) => index.key.has(paperQuestionKey(question.stem,
      question.type === 'true_false' ? [] : question.options.map((option) => option.text))))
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

function readPracticeSource({ types, paperTitle }: Record<string, unknown>) {
  const title = paperTitle === undefined ? null : readPaperTitle(paperTitle)
  if (title !== null && types === undefined) return { title, types: BANK_QUESTION_TYPES }
  if (!Array.isArray(types) || !types.length || types.length > BANK_QUESTION_TYPES.length
    || !types.every((type) => BANK_QUESTION_TYPES.some((allowed) => allowed === type))) {
    throwApi('VALIDATION_FAILED', '请至少选择一种题型')
  }
  return { title, types: BANK_QUESTION_TYPES.filter((type) => types.includes(type)) }
}

function paperPracticeItems(db: DatabaseSync, title: string, types: ReturnType<typeof readPracticeSource>['types']) {
  return listOrderedPaperBankRecords(db, title).filter((item) => item.status === 'active' && types.includes(item.type))
}

export function countPracticeItems(db: DatabaseSync, body: Record<string, unknown>) {
  const { title, types } = readPracticeSource(body)
  const maximum = title === null
    ? types.reduce((total, type) => total + countBankRecords(db, { status: 'active', type }), 0)
    : paperPracticeItems(db, title, types).length
  return { maximum }
}

export function startPractice(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number): PracticeQueue {
  const { title, types } = readPracticeSource(body)
  const { quantity, prioritizeMistakes } = body
  if (quantity !== undefined && (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1)) {
    throwApi('VALIDATION_FAILED', '刷题数量须为正整数')
  }
  const items = title === null
    ? listBankRecords(db, { status: 'active' }).filter((item) => types.includes(item.type))
    : paperPracticeItems(db, title, types)
  if (typeof quantity === 'number' && quantity > items.length) {
    throwApi('VALIDATION_FAILED', items.length ? `当前最多可刷 ${items.length} 道题，请调整数量` : '所选范围没有可练习的题目')
  }
  const limit = quantity ?? items.length
  if (title !== null) {
    if (!items.length) throwApi('QUESTION_BANK_ITEM_UNAVAILABLE', '这份试卷没有符合条件的已启用题目')
    return { items: items.slice(0, limit).map(practiceRef) }
  }
  if (typeof prioritizeMistakes !== 'boolean') throwApi('VALIDATION_FAILED', '缺少是否优先做错题的设置')
  const mistakeIndex = prioritizeMistakes ? makeExamIndex(listMyMistakePracticeQuestions(db, name, now)) : null
  if (mistakeIndex) {
    for (const id of listPracticeMistakeBankIds(db, name)) mistakeIndex.bankIds.add(id)
  }
  const priority: BankRecord[] = [], rest: BankRecord[] = []
  for (const item of items) {
    if (mistakeIndex && examIndexContains(mistakeIndex, item)) priority.push(item)
    else rest.push(item)
  }
  return { items: [...shuffled(priority), ...shuffled(rest)].slice(0, limit).map(practiceRef) }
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

function gradePracticePart(id: string, part: QuestionContentInput, raw: unknown) {
  const question = {
    ...part, id, maxScoreUnits: Math.max(1, part.answerDefinition.blanks.length),
    options: part.type === 'true_false' ? TRUE_FALSE_OPTIONS.map((option) => ({ ...option })) : part.options,
  }
  const answer = normalizeCandidateAnswer(question, raw)
  if (!answer) throwApi('ANSWER_INVALID', '请先作答')
  const correct = gradeAnswer(question, answer) === question.maxScoreUnits
  const feedback: PracticeFeedback = { correct, explanation: part.explanation,
    correctAnswer: { optionIds: part.answerDefinition.correctOptionIds, blanks: part.answerDefinition.blanks } }
  return { feedback, part, options: question.options, answer }
}

function saveWrongPart(db: DatabaseSync, name: string, item: BankRecord, index: number,
  { part, options, answer, feedback }: ReturnType<typeof gradePracticePart>, now: number) {
  savePracticeMistake(db, name, item.id, index, {
    submittedAt: now, type: part.type, stem: part.stem, scenario: practiceScenario(item, index),
    options, userAnswer: answer, correctAnswer: feedback.correctAnswer, explanation: part.explanation,
  })
}

export function checkPracticeAnswer(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number): PracticeFeedback {
  const { item, parts } = practiceItem(db, body)
  const index = typeof body.index === 'number' && Number.isInteger(body.index) ? body.index : -1
  const part = parts[index]
  if (!part) throwApi('VALIDATION_FAILED', '题目序号无效')
  const result = gradePracticePart(item.id, part, body.answer)
  if (!result.feedback.correct) withTransaction(db, () => saveWrongPart(db, name, item, index, result, now))
  return result.feedback
}

export function checkPracticeGroup(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number): PracticeGroupFeedback {
  const group = gradePracticeGroup(practiceItem(db, body), body.answers, false)
  if (!group.feedback.correct) withTransaction(db, () => saveWrongGroup(db, name, group, now))
  return group.feedback
}

function gradePracticeGroup({ item, parts }: ReturnType<typeof practiceItem>, answers: unknown, sheet: boolean) {
  if (!Array.isArray(answers) || answers.length !== parts.length) throwApi('ANSWER_INVALID', '请答完本题再提交')
  const results = parts.map((part, index) => sheet && answers[index] === null ? null : gradePracticePart(item.id, part, answers[index]))
  if (!results.some(Boolean)) throwApi('ANSWER_INVALID', '请先作答')
  const feedback: PracticeGroupFeedback = {
    correct: results.every((result) => !result || result.feedback.correct),
    parts: results.map((result) => result?.feedback ?? null),
  }
  return { item, results, feedback }
}

function saveWrongGroup(db: DatabaseSync, name: string, group: ReturnType<typeof gradePracticeGroup>, now: number) {
  group.results.forEach((result, index) => {
    if (result && !result.feedback.correct) saveWrongPart(db, name, group.item, index, result, now)
  })
}

export function checkPracticePaper(db: DatabaseSync, name: string, body: Record<string, unknown>, now: number): Array<PracticeGroupFeedback | null> {
  const groups = readPracticeSheet(db, body.items).map(({ available, answers }) => available && gradePracticeGroup(available, answers, true))
  withTransaction(db, () => {
    for (const group of groups) if (group && !group.feedback.correct) saveWrongGroup(db, name, group, now)
  })
  return groups.map((group) => group?.feedback ?? null)
}
