import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { BankAvailabilityDTO, BankFilters, BankItemDTO, BankItemSummary, BankListDTO, BankListQuery, BankQuestionInput } from '../../shared/types/question-bank'
import { BANK_QUESTION_TYPES } from '../../shared/types/question-bank'
import { DEFAULT_PAGE_SIZE, MAX_BANK_PAGE_SIZE, MAX_QUESTIONS, MAX_TITLE_CHARS, SCORE_TOTAL_UNITS } from '../../shared/constants'
import { blueprintTotal } from '../../shared/types/exam'
import { bankContentKey, bankMistakeStats, rankBankMistakes } from './question-bank-stats'
import { countBankRecords, deleteBankRecords, findBankDuplicate, findBankRecord, insertBankRecord, listBankRecords, updateBankRecord, type BankRecord } from '../db/queries/question-bank'
import { countAttemptsOfExam, findExam, touchExamVersion, updateExamDraft, type ExamRow } from '../db/queries/exams'
import { deleteQuestionsNotIn, insertQuestion, listQuestions, type QuestionInsert } from '../db/queries/questions'
import { prepareQuestionContent, countByType } from './questions'
import { allocateUnits, findQuestionContentIssue } from './grading'
import { ApiFailure } from '../utils/respond'
import { withTransaction } from '../utils/db'
import { selectBankQuestions, BLUEPRINT_KEYS } from './bank-selection'
import { findRollingPaperIssue, rollingQuestionScoreUnits, selectRollingQuestions } from './rolling-paper'
import { normalizeImportedQuestion, QuestionJsonError } from './question-json'
import { FieldErrors, isPlainObject, parsePageValue, queryValue, readExpectedVersion } from '../utils/validate'

export function readBankFilters(body: Record<string, unknown>, query = false): BankFilters {
  const errors = new FieldErrors()
  const raw = query ? queryValue(body.mistakeTopN) : body.mistakeTopN
  const mistakeTopN = errors.int({ mistakeTopN: typeof raw === 'string' && /^\d+$/u.test(raw) ? Number(raw) : raw }, 'mistakeTopN', '错题排名范围', { min: 1, max: Number.MAX_SAFE_INTEGER })
  errors.throwIfAny()
  return { mistakeTopN }
}
export function readBankListQuery(query: Record<string, unknown>): BankListQuery {
  const errors = new FieldErrors()
  const status = errors.oneOf(query, 'status', '状态', ['active', 'disabled'] as const)
  const type = errors.oneOf(query, 'type', '题型', BANK_QUESTION_TYPES)
  const keyword = errors.text(query, 'query', '关键词', { max: 200, trim: true })
  const paperSource = errors.text(query, 'paperSource', '原卷名称', { max: MAX_TITLE_CHARS, trim: true })?.normalize('NFC')
  errors.throwIfAny()
  const size = Number(queryValue(query.pageSize) ?? DEFAULT_PAGE_SIZE)
  return { ...readBankFilters(query, true), page: parsePageValue(query.page), pageSize: Number.isSafeInteger(size) && size >= 1 && size <= MAX_BANK_PAGE_SIZE ? size : DEFAULT_PAGE_SIZE,
    query: keyword, paperSource, type, status, errorProneOnly: queryValue(query.errorProneOnly) === 'true' }
}
function requireItem(db: DatabaseSync, id: string, version?: number): BankRecord {
  const item = findBankRecord(db, id)
  if (!item) throw new ApiFailure('NOT_FOUND', '题库题目不存在', { itemId: id })
  if (version !== undefined && item.version !== version) throw new ApiFailure('VERSION_CONFLICT', '题目已被修改，请刷新后重试；本地输入已保留', { itemId: id, serverVersion: item.version })
  return item
}
function toSummary(item: BankRecord, stats: BankItemDTO['mistakeStats']): BankItemSummary {
  return { id: item.id, version: item.version, status: item.status, type: item.type, stem: item.stem, paperSources: item.paperSources,
    scenarioQuestionCount: item.scenario?.questions.length ?? 0, sourceGroup: '', sourceGroupKey: `item:${item.id}`,
    knowledgePoint: '', difficulty: item.difficulty, sources: [], createdAt: item.createdAt, updatedAt: item.updatedAt, mistakeStats: stats }
}
export function getBankItem(db: DatabaseSync, id: string): BankItemDTO {
  const item = requireItem(db, id)
  return { ...toSummary(item, bankMistakeStats(db, [item]).get(id)!), options: item.options, answerDefinition: item.answerDefinition,
    explanation: item.explanation, sourceRefs: [], scenario: item.scenario ?? null, originExamId: item.originExamId, originQuestionId: item.originQuestionId }
}
export function listBankItems(db: DatabaseSync, query: BankListQuery): BankListDTO {
  const offset = (query.page - 1) * query.pageSize
  const ranked = query.errorProneOnly || query.mistakeTopN !== undefined
  const items = listBankRecords(db, query, ranked ? undefined : { limit: query.pageSize, offset })
  const stats = bankMistakeStats(db, items)
  const filtered = ranked ? rankBankMistakes(items, stats).slice(0, query.mistakeTopN) : items
  const total = ranked ? filtered.length : countBankRecords(db, query)
  const page = ranked ? filtered.slice(offset, offset + query.pageSize) : filtered
  return { items: page.map((item) => ({ ...toSummary(item, stats.get(item.id)!), stem: item.stem.slice(0, 240) })), total, page: query.page,
    pageSize: query.pageSize, totalPages: Math.max(1, Math.ceil(total / query.pageSize)) }
}
export function prepareBankQuestion(_db: DatabaseSync, raw: unknown): BankQuestionInput {
  if (!isPlainObject(raw)) throw new ApiFailure('VALIDATION_FAILED', '题目内容必须是对象')
  if ('question' in raw) {
    try {
      return normalizeImportedQuestion(raw)
    } catch (error) {
      if (error instanceof QuestionJsonError) {
        throw new ApiFailure('QUESTION_SET_INVALID', error.message, { field: error.field, subIndex: error.subIndex })
      }
      throw error
    }
  }
  const base = { sourceGroup: '', knowledgePoint: '', difficulty: 'normal' as const, sourceRefs: [] }
  if (raw.type === 'scenario') {
    if (!isPlainObject(raw.scenario)) throw new ApiFailure('QUESTION_SET_INVALID', '请填写情景材料', { field: 'material' })
    const scenario = raw.scenario
    if (typeof scenario.material !== 'string' || !scenario.material.trim()) throw new ApiFailure('QUESTION_SET_INVALID', '请填写情景材料', { field: 'material' })
    const material: string = scenario.material
    if (!Array.isArray(scenario.questions) || !scenario.questions.length) throw new ApiFailure('QUESTION_SET_INVALID', '情景题至少需要一道子题', { field: 'question' })
    const children = scenario.questions.map((child, index) => {
      if (!isPlainObject(child)) throw new ApiFailure('QUESTION_SET_INVALID', `第 ${index + 1} 道子题格式不正确`)
      const content = prepareQuestionContent({ ...child, type: 'single_choice' }, index)
      const issue = findQuestionContentIssue(content)
      if (issue) throw new ApiFailure('QUESTION_SET_INVALID', `第 ${index + 1} 道子题：${issue.reason}`, { subIndex: index + 1, field: issue.field })
      return content
    })
    if (children.length > MAX_QUESTIONS || material.length > 20000) throw new ApiFailure('QUESTION_SET_INVALID', '情景材料最多 20000 字，子题最多 100 道')
    return { ...base, type: 'scenario', stem: material.trim(), options: [], answerDefinition: { correctOptionIds: [], blanks: [] }, explanation: '', scenario: { material: material.trim(), questions: children } }
  }
  const content = prepareQuestionContent(raw, 0)
  const issue = findQuestionContentIssue(content)
  if (issue) throw new ApiFailure('QUESTION_SET_INVALID', issue.reason, { field: issue.field })
  if (content.answerDefinition.blanks.some((blank) => blank.acceptedAnswers.length !== 1)) throw new ApiFailure('QUESTION_SET_INVALID', '每个填空只保留一个标准答案', { field: 'answer' })
  return { ...base, ...content, scenario: null }
}
function uniqueKey(db: DatabaseSync, question: BankQuestionInput, exceptId?: string): string {
  const key = bankContentKey(question)
  const existing = findBankDuplicate(db, key, exceptId)
  if (existing) throw new ApiFailure('QUESTION_BANK_DUPLICATE', '已有相同题目和选项，请查看已有题目', { itemId: existing.id })
  return key
}
export function createBankItem(db: DatabaseSync, raw: unknown, now: number): BankItemDTO {
  const id = withTransaction(db, () => { const question = prepareBankQuestion(db, raw); const key = uniqueKey(db, question); const id = randomUUID(); insertBankRecord(db, id, question, key, now); return id })
  return getBankItem(db, id)
}
export function saveBankItem(db: DatabaseSync, id: string, body: Record<string, unknown>, now: number): BankItemDTO {
  withTransaction(db, () => { requireItem(db, id, readExpectedVersion(body)); const question = prepareBankQuestion(db, body.question); updateBankRecord(db, id, question, uniqueKey(db, question, id), now) })
  return getBankItem(db, id)
}
export function changeBankState(db: DatabaseSync, id: string, version: number, action: 'enable' | 'disable' | 'delete', now: number): void {
  withTransaction(db, () => {
    requireItem(db, id, version)
    if (action === 'delete') deleteBankRecords(db, [id])
    else db.prepare('UPDATE question_bank_items SET status = ?, version = version + 1, updated_at = ? WHERE id = ?').run(action === 'enable' ? 'active' : 'disabled', now, id)
  })
}
export function deleteBankItems(db: DatabaseSync, body: Record<string, unknown>): number {
  const rows = body.items
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_BANK_PAGE_SIZE) throw new ApiFailure('VALIDATION_FAILED', `请选择 1–${MAX_BANK_PAGE_SIZE} 道题目`)
  return withTransaction(db, () => { const seen = new Set<string>(); for (const raw of rows) {
    if (!isPlainObject(raw) || typeof raw.itemId !== 'string' || seen.has(raw.itemId)) throw new ApiFailure('VALIDATION_FAILED', '题目 ID 缺失或重复')
    seen.add(raw.itemId); requireItem(db, raw.itemId, readExpectedVersion(raw))
  } deleteBankRecords(db, seen); return seen.size })
}
function requireExam(db: DatabaseSync, id: string, version?: number, editable = false): ExamRow {
  const exam = findExam(db, id)
  if (!exam) throw new ApiFailure('NOT_FOUND', '考试场次不存在')
  if (version !== undefined && exam.version !== version) throw new ApiFailure('VERSION_CONFLICT', '场次已变化，请保存或放弃本地修改后刷新', { serverVersion: exam.version })
  if (editable && (exam.status !== 'draft' || countAttemptsOfExam(db, id))) throw new ApiFailure('EXAM_LOCKED', '只有无答卷的草稿可以组卷')
  return exam
}
export function bankQuestionPool(db: DatabaseSync, filters: BankFilters): BankRecord[] {
  const items = listBankRecords(db, { status: 'active' })
  return filters.mistakeTopN === undefined ? items : rankBankMistakes(items, bankMistakeStats(db, items)).slice(0, filters.mistakeTopN)
}
export function getBankAvailability(db: DatabaseSync, examId: string, filters: BankFilters): BankAvailabilityDTO {
  const exam = requireExam(db, examId)
  const pool = bankQuestionPool(db, filters)
  const { picked: _, ...counts } = exam.blueprint.scoring === 'rolling_fixed' ? selectRollingQuestions(pool) : selectBankQuestions(pool, exam.blueprint)
  return { examVersion: exam.version, ...counts }
}
export function applyBankQuestions(db: DatabaseSync, examId: string, body: Record<string, unknown>, now: number): ExamRow {
  return withTransaction(db, () => applyBankQuestionsInTransaction(db, examId, body, now))
}
export function applyBankQuestionsInTransaction(db: DatabaseSync, examId: string, body: Record<string, unknown>, now: number): ExamRow {
  const exam = requireExam(db, examId, readExpectedVersion(body), true)
  const fixedRolling = exam.blueprint.scoring === 'rolling_fixed'
  let picked: BankRecord[]
  let existing: QuestionInsert[] | undefined
  if (body.mode === 'random') {
    if (blueprintTotal(exam.blueprint) < 1) throw new ApiFailure('VALIDATION_FAILED', '请先保存各题型题数')
    const filters = readBankFilters(isPlainObject(body.filters) ? body.filters : {})
    const pool = bankQuestionPool(db, filters)
    const { picked: selected, ...counts } = fixedRolling ? selectRollingQuestions(pool) : selectBankQuestions(pool, exam.blueprint)
    if ('issues' in counts && Array.isArray(counts.issues) && counts.issues.length) throw new ApiFailure('QUESTION_BANK_SHORTAGE', counts.issues.join('；'), { examVersion: exam.version, ...counts })
    if (BANK_QUESTION_TYPES.some((type) => counts.missing[type] > 0)) throw new ApiFailure('QUESTION_BANK_SHORTAGE', '可用题目不足，请调整题数或扩大错题集范围', { examVersion: exam.version, ...counts })
    picked = selected
  } else if (body.mode === 'manual') {
    if (fixedRolling) throw new ApiFailure('EXAM_STRUCTURE_LOCKED', '固定滚动试卷不能追加题目，请使用随机组卷替换整卷')
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > MAX_QUESTIONS) throw new ApiFailure('VALIDATION_FAILED', '请选择 1–100 道题目或情景组')
    const seen = new Set<string>()
    picked = body.items.map((row) => {
      if (!isPlainObject(row) || typeof row.itemId !== 'string' || seen.has(row.itemId)) throw new ApiFailure('VALIDATION_FAILED', '题目 ID 缺失或重复')
      seen.add(row.itemId)
      const item = requireItem(db, row.itemId, readExpectedVersion(row))
      if (item.status !== 'active') throw new ApiFailure('QUESTION_BANK_ITEM_UNAVAILABLE', '所选题目未启用', { itemId: item.id })
      return item
    })
    existing = listQuestions(db, examId)
    const origins = new Set(existing.map((question) => question.bankOrigin?.itemId))
    const keys = new Set(existing.filter((question) => !question.scenario).map((question) => bankContentKey({ ...question, scenario: null })))
    for (const item of picked) if (origins.has(item.id) || keys.has(item.contentKey)) throw new ApiFailure('QUESTION_BANK_ALREADY_ADDED', '本场已有相同题目或情景组', { itemId: item.id })
  } else throw new ApiFailure('VALIDATION_FAILED', '组卷方式必须是 random 或 manual')
  return writeBankQuestionsInTransaction(db, exam, picked, now, existing)
}

export function writeBankQuestionsInTransaction(db: DatabaseSync, exam: ExamRow, picked: BankRecord[], now: number, existing?: QuestionInsert[]): ExamRow {
  const examId = exam.id
  const fixedRolling = exam.blueprint.scoring === 'rolling_fixed'
  const additions = picked.flatMap((item): QuestionInsert[] => {
    const contents = item.type === 'scenario' ? item.scenario!.questions : [item]
    const groupId = randomUUID()
    return contents.map((content, index) => ({ id: randomUUID(), examId, position: 0, maxScoreUnits: 0,
      type: item.type === 'scenario' ? 'single_choice' : item.type, stem: content.stem, options: content.options, answerDefinition: content.answerDefinition, explanation: content.explanation,
      sourceRefs: [], bankOrigin: { itemId: item.id, version: item.version }, bankGroupKey: `item:${item.id}`,
      scenario: item.type === 'scenario' ? { groupId, material: item.scenario!.material, index: index + 1, total: contents.length } : null }))
  })
  const final = [...(existing ?? []), ...additions]
  if (final.length < 1 || final.length > MAX_QUESTIONS) throw new ApiFailure('VALIDATION_FAILED', `情景子题展开后共有 ${final.length} 道计分题，单场需为 1–${MAX_QUESTIONS} 道，请减少情景组数或其他题数`)
  if (fixedRolling) {
    const issue = findRollingPaperIssue(final)
    if (issue) throw new ApiFailure('QUESTION_SET_INVALID', issue)
  }
  const units = fixedRolling ? final.map(rollingQuestionScoreUnits) : allocateUnits(SCORE_TOTAL_UNITS, final.length)
  deleteQuestionsNotIn(db, examId, [])
  final.forEach((question, index) => insertQuestion(db, { ...question, position: index + 1, maxScoreUnits: units[index]! }, now))
  if (existing !== undefined || fixedRolling) {
    const counts = countByType(listQuestions(db, examId)), blueprint = { ...exam.blueprint }
    for (const type of BANK_QUESTION_TYPES) blueprint[BLUEPRINT_KEYS[type]] = counts[type]
    updateExamDraft(db, examId, { ...exam, blueprint }, now)
  } else touchExamVersion(db, examId, now)
  return findExam(db, examId)!
}
