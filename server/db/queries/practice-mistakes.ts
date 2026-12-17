import type { DatabaseSync } from 'node:sqlite'
import type { PracticeMistakeDTO } from '../../../shared/types/practice'
import type { QuestionType } from '../../../shared/types/question'
import { escapeLike } from '../../utils/validate'
import type { MyMistakeFilter } from './mistakes'

type PracticeMistakeInput = Omit<PracticeMistakeDTO, 'id' | 'mistakeCount'>
type PracticeMistakeSnapshot = Omit<PracticeMistakeInput, 'type' | 'stem' | 'submittedAt'>

interface PracticeMistakeRow {
  bank_item_id: string
  part_index: number
  type: QuestionType
  stem: string
  snapshot_json: string
  submitted_at: number
  mistake_count: number
}

/** 独立存下答错时的题面和答案；后续改题或删除题库条目不改写旧错题。 */
export function savePracticeMistake(
  db: DatabaseSync, nameKey: string, bankItemId: string, partIndex: number,
  { type, stem, submittedAt, ...snapshot }: PracticeMistakeInput,
): void {
  db.prepare(`INSERT INTO practice_mistakes (name_key, bank_item_id, part_index, type, stem, snapshot_json, submitted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (name_key, bank_item_id, part_index) DO UPDATE SET type = excluded.type, stem = excluded.stem,
      snapshot_json = excluded.snapshot_json, submitted_at = excluded.submitted_at, mistake_count = mistake_count + 1`)
    .run(nameKey, bankItemId, partIndex, type, stem, JSON.stringify(snapshot), submittedAt)
}

export function decreasePracticeMistakeCount(db: DatabaseSync, nameKey: string, bankItemId: string, partIndex: number) {
  db.prepare(`UPDATE practice_mistakes SET mistake_count = mistake_count - 1
    WHERE name_key = ? AND bank_item_id = ? AND part_index = ? AND mistake_count > 0`)
    .run(nameKey, bankItemId, partIndex)
}

export function practiceMistakeWeights(db: DatabaseSync, nameKey: string): Map<string, number> {
  const rows = db.prepare(`SELECT bank_item_id, MAX(mistake_count) AS weight FROM practice_mistakes
    WHERE name_key = ? AND mistake_count > 0 GROUP BY bank_item_id`)
    .all(nameKey) as Array<{ bank_item_id: string; weight: number }>
  return new Map(rows.map(({ bank_item_id, weight }) => [bank_item_id, weight]))
}

export function deletePracticeMistakes(db: DatabaseSync, nameKey: string, ids: string[]): number {
  const result = db.prepare(`DELETE FROM practice_mistakes WHERE name_key = ?
    AND (bank_item_id || ':' || part_index) IN (SELECT value FROM json_each(?))`).run(nameKey, JSON.stringify(ids))
  return Number(result.changes)
}

export function listPracticeMistakePapers(db: DatabaseSync, nameKey: string): string[] {
  const rows = db.prepare(`SELECT DISTINCT p.title FROM practice_mistakes m
    JOIN question_bank_paper_sources p ON p.bank_item_id = m.bank_item_id WHERE m.name_key = ?`)
    .all(nameKey) as Array<{ title: string }>
  return rows.map(({ title }) => title)
}

export function listPracticeMistakes(db: DatabaseSync, filter: Omit<MyMistakeFilter, 'now' | 'examId'>): { rows: PracticeMistakeDTO[]; total: number } {
  const conditions = ['name_key = ?']
  const params = [filter.nameKey]
  if (filter.query) {
    conditions.push("stem LIKE ? ESCAPE '\\'")
    params.push(`%${escapeLike(filter.query)}%`)
  }
  if (filter.type) {
    conditions.push('type = ?')
    params.push(filter.type)
  }
  if (filter.paperTitle) {
    conditions.push(`EXISTS (SELECT 1 FROM question_bank_paper_sources p WHERE p.bank_item_id = practice_mistakes.bank_item_id AND p.title = ?)`)
    params.push(filter.paperTitle)
  }
  if (filter.activeOnly) {
    conditions.push('mistake_count > 0')
  }
  const where = conditions.join(' AND ')
  const total = db.prepare(`SELECT COUNT(*) AS total FROM practice_mistakes WHERE ${where}`).get(...params) as { total: number }
  const rows = db.prepare(`SELECT bank_item_id, part_index, type, stem, snapshot_json, submitted_at, mistake_count
    FROM practice_mistakes WHERE ${where} ORDER BY submitted_at DESC, bank_item_id, part_index LIMIT ? OFFSET ?`)
    .all(...params, filter.limit, filter.offset) as unknown as PracticeMistakeRow[]
  return {
    total: total.total,
    rows: rows.map((row) => ({
      ...JSON.parse(row.snapshot_json) as PracticeMistakeSnapshot,
      mistakeCount: row.mistake_count,
      id: `${row.bank_item_id}:${row.part_index}`, type: row.type, stem: row.stem, submittedAt: row.submitted_at,
    })),
  }
}
