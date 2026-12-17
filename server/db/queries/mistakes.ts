import type { DatabaseSync } from 'node:sqlite'
import type { AnswerDefinition, CandidateAnswer, QuestionOption, QuestionType, ScenarioContext } from '../../../shared/types/question'
import type { MyMistakeQuestionDTO } from '../../../shared/types/attempt'
import { isEmptyAnswer } from '../../services/grading'
import { escapeLike } from '../../utils/validate'

/**
 * 个人错题集：本人已交卷、答案已公开、最终未满分且未移除的题目；仅填空题可未答。
 * 一次 JOIN 批量取题，不按答卷逐份读整卷；姓名与公开条件都在 SQL 里成立，
 * 因此隐藏场次的错题既不会出列表，也不会进 COUNT。
 */
export interface MyMistakeFilter {
  /** 会话姓名（已规范化，与 attempts.name_key 同值） */
  nameKey: string
  /** 服务端当前时刻，参与 after_exam 的延迟公开判定 */
  now: number
  query?: string
  type?: QuestionType
  paperTitle?: string
  examId?: string
  activeOnly?: boolean
  limit: number
  offset: number
}

interface RawMistakeRow {
  question_id: string
  mistake_count: number
  position: number
  type: QuestionType
  stem: string
  scenario_json: string | null
  options_json: string
  answer_definition_json: string
  explanation: string
  max_score_units: number
  attempt_id: string
  exam_id: string
  exam_title: string
  exam_time_zone: string
  submitted_at: number
  answer_json: string | null
  auto_score_units: number | null
  override_score_units: number | null
}

const FROM = `FROM attempts a
  JOIN exams e ON e.id = a.exam_id
  JOIN questions q ON q.exam_id = a.exam_id
  LEFT JOIN answers ans ON ans.attempt_id = a.id AND ans.question_id = q.id`

const MISTAKE_COUNT = `COALESCE((SELECT c.mistake_count FROM exam_mistake_counts c
  WHERE c.attempt_id = a.id AND c.question_id = q.id), 1) AS mistake_count`

/** 本人 + 已交卷 + 未满分 + 已公开（immediate，或 after_exam 的 min(ends_at, ended_at) 已到） */
function buildWhere(filter: Omit<MyMistakeFilter, 'limit' | 'offset'>): { sql: string; params: Array<string | number> } {
  const parts = [
    'a.name_key = ?',
    "a.status = 'submitted'",
    'COALESCE(ans.override_score_units, ans.auto_score_units, 0) < q.max_score_units',
    `(q.type = 'fill_blank' OR CASE WHEN json_valid(ans.answer_json)
      THEN json_array_length(ans.answer_json, '$.selectedOptionIds') > 0 ELSE 0 END)`,
    "(e.answer_reveal_policy = 'immediate' OR ? >= MIN(e.ends_at, COALESCE(e.ended_at, e.ends_at)))",
    `NOT EXISTS (SELECT 1 FROM dismissed_exam_mistakes d WHERE d.attempt_id = a.id AND d.question_id = q.id)`,
  ]
  const params: Array<string | number> = [filter.nameKey, filter.now]
  if (filter.query) {
    parts.push("q.stem LIKE ? ESCAPE '\\'")
    params.push(`%${escapeLike(filter.query)}%`)
  }
  if (filter.type) {
    parts.push('q.type = ?')
    params.push(filter.type)
  }
  if (filter.examId) {
    parts.push('e.id = ?')
    params.push(filter.examId)
  }
  if (filter.paperTitle) {
    parts.push(`EXISTS (SELECT 1 FROM question_bank_paper_sources p WHERE p.bank_item_id = q.source_bank_item_id AND p.title = ?)`)
    params.push(filter.paperTitle)
  }
  if (filter.activeOnly) {
    parts.push(`COALESCE((SELECT c.mistake_count FROM exam_mistake_counts c WHERE c.attempt_id = a.id AND c.question_id = q.id), 1) > 0`)
  }
  return { sql: `WHERE ${parts.join(' AND ')}`, params }
}

export function dismissExamMistakes(db: DatabaseSync, nameKey: string, now: number, items: Array<{ attemptId: string; id: string }>): number {
  const where = buildWhere({ nameKey, now })
  const result = db.prepare(`INSERT OR IGNORE INTO dismissed_exam_mistakes (attempt_id, question_id)
    SELECT a.id, q.id ${FROM} ${where.sql}
    AND (a.id, q.id) IN (SELECT json_extract(value, '$.attemptId'), json_extract(value, '$.id') FROM json_each(?))`)
    .run(...where.params, JSON.stringify(items))
  return Number(result.changes)
}

export function listExamMistakeFilters(db: DatabaseSync, nameKey: string, now: number) {
  const where = buildWhere({ nameKey, now })
  const exams = db.prepare(`SELECT DISTINCT e.id AS examId, e.title AS examTitle ${FROM} ${where.sql}
    ORDER BY e.starts_at DESC, e.id`).all(...where.params) as Array<Pick<MyMistakeQuestionDTO, 'examId' | 'examTitle'>>
  const titles = db.prepare(`SELECT DISTINCT p.title ${FROM}
    JOIN question_bank_paper_sources p ON p.bank_item_id = q.source_bank_item_id ${where.sql}`)
    .all(...where.params) as Array<{ title: string }>
  return { exams, papers: titles.map(({ title }) => title) }
}

export interface PracticeExamQuestion {
  id: string
  attempt_id: string
  mistake_count: number
  source_bank_item_id: string | null
  part_index: number
  type: QuestionType
  stem: string
  options_json: string
  scenario_json: string | null
}

export function listMyMistakePracticeQuestions(db: DatabaseSync, nameKey: string, now: number): PracticeExamQuestion[] {
  const where = buildWhere({ nameKey, now })
  return db.prepare(`SELECT q.id, a.id AS attempt_id, ${MISTAKE_COUNT}, q.source_bank_item_id,
    COALESCE(json_extract(q.scenario_json, '$.index'), 1) - 1 AS part_index, q.type, q.stem, q.options_json, q.scenario_json
    ${FROM} ${where.sql}`).all(...where.params) as unknown as PracticeExamQuestion[]
}

export function updateExamMistakeCount(db: DatabaseSync, row: PracticeExamQuestion, correct: boolean) {
  if (correct && row.mistake_count === 0) return
  row.mistake_count += correct ? -1 : 1
  db.prepare(`INSERT INTO exam_mistake_counts (attempt_id, question_id, mistake_count)
    VALUES (?, ?, ?) ON CONFLICT (attempt_id, question_id) DO UPDATE SET mistake_count = excluded.mistake_count`)
    .run(row.attempt_id, row.id, row.mistake_count)
}

/** 与答卷结果接口保持一致：历史损坏的作答 JSON 按未作答展示。 */
function readStoredAnswer(raw: string | null): CandidateAnswer | null {
  if (raw === null) return null
  try {
    return JSON.parse(raw) as CandidateAnswer
  } catch {
    return null
  }
}

function mapRow(row: RawMistakeRow): MyMistakeQuestionDTO {
  const definition = JSON.parse(row.answer_definition_json) as AnswerDefinition
  for (const blank of definition.blanks) blank.caseSensitive = false
  const userAnswer = readStoredAnswer(row.answer_json)
  const autoScoreUnits = Number(row.auto_score_units ?? 0)
  const overrideScoreUnits = row.override_score_units === null ? null : Number(row.override_score_units)
  return {
    attemptId: row.attempt_id,
    mistakeCount: row.mistake_count,
    examId: row.exam_id,
    examTitle: row.exam_title,
    examTimeZone: row.exam_time_zone,
    submittedAt: Number(row.submitted_at),
    id: row.question_id,
    position: Number(row.position),
    type: row.type,
    stem: row.stem,
    scenario: row.scenario_json ? JSON.parse(row.scenario_json) as ScenarioContext : null,
    options: JSON.parse(row.options_json) as QuestionOption[],
    userAnswer,
    unanswered: userAnswer === null || isEmptyAnswer(userAnswer),
    maxScoreUnits: Number(row.max_score_units),
    earnedScoreUnits: overrideScoreUnits ?? autoScoreUnits,
    autoScoreUnits,
    overrideScoreUnits,
    manualReviewed: overrideScoreUnits !== null,
    correctAnswer: { optionIds: definition.correctOptionIds, blanks: definition.blanks },
    explanation: row.explanation,
  }
}

/** 交卷时间倒序，再按答卷、题号、题 ID 固定顺序，翻页不跳题 */
export function listMyMistakes(
  db: DatabaseSync,
  filter: MyMistakeFilter,
): { rows: MyMistakeQuestionDTO[]; total: number } {
  const where = buildWhere(filter)
  const totalRow = db.prepare(`SELECT COUNT(*) AS total ${FROM} ${where.sql}`).get(...where.params) as
    | { total: number }
    | undefined
  const rows = db
    .prepare(
      `SELECT q.id AS question_id, q.position, q.type, q.stem, q.options_json, q.answer_definition_json,
              q.explanation, q.max_score_units, q.scenario_json, ${MISTAKE_COUNT},
              a.id AS attempt_id, a.exam_id, COALESCE(a.submitted_at, a.started_at) AS submitted_at,
              e.title AS exam_title, e.time_zone AS exam_time_zone,
              ans.answer_json, ans.auto_score_units, ans.override_score_units
       ${FROM} ${where.sql}
       ORDER BY COALESCE(a.submitted_at, a.started_at) DESC, a.id DESC, q.position ASC, q.id ASC
       LIMIT ? OFFSET ?`,
    )
    .all(...where.params, filter.limit, filter.offset) as unknown as RawMistakeRow[]
  return { total: Number(totalRow?.total ?? 0), rows: rows.map(mapRow) }
}
