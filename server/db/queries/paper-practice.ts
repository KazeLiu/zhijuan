import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { PaperPracticeRecordDTO } from '../../../shared/types/practice'

export interface PaperPracticeStatRow {
  paperTitle: string
  bestScoreUnits: number
  latestScoreUnits: number
  lastPracticedAt: number
  practiceCount: number
}

export function insertPaperPracticeRecord(
  db: DatabaseSync,
  input: Omit<PaperPracticeRecordDTO, 'id'>,
): PaperPracticeRecordDTO {
  const id = randomUUID()
  db.prepare(`INSERT INTO paper_practice_records
    (id, name_key, paper_title, score_units, max_score_units, passed, correct_count, total_count, elapsed_seconds, submitted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      id,
      input.nameKey,
      input.paperTitle,
      input.scoreUnits,
      input.maxScoreUnits,
      input.passed ? 1 : 0,
      input.correctCount,
      input.totalCount,
      input.elapsedSeconds,
      input.submittedAt,
    )
  return { id, ...input }
}

export function listUserPaperPracticeStats(db: DatabaseSync, nameKey: string): Map<string, PaperPracticeStatRow> {
  const rows = db.prepare(`
    SELECT
      r.paper_title,
      MAX(r.score_units) AS best_score_units,
      COUNT(*) AS practice_count,
      MAX(r.submitted_at) AS last_practiced_at,
      (SELECT latest.score_units FROM paper_practice_records latest
        WHERE latest.name_key = r.name_key AND latest.paper_title = r.paper_title
        ORDER BY latest.submitted_at DESC, latest.id DESC LIMIT 1) AS latest_score_units
    FROM paper_practice_records r
    WHERE r.name_key = ?
    GROUP BY r.paper_title
  `).all(nameKey) as Array<{
    paper_title: string
    best_score_units: number
    latest_score_units: number
    last_practiced_at: number
    practice_count: number
  }>
  return new Map(rows.map((row) => [
    row.paper_title,
    {
      paperTitle: row.paper_title,
      bestScoreUnits: Number(row.best_score_units),
      latestScoreUnits: Number(row.latest_score_units),
      lastPracticedAt: Number(row.last_practiced_at),
      practiceCount: Number(row.practice_count),
    },
  ]))
}

export function listRecentPaperPractices(db: DatabaseSync, nameKey: string, limit = 8): Array<Omit<PaperPracticeRecordDTO, 'nameKey'>> {
  const rows = db.prepare(`
    SELECT id, paper_title, score_units, max_score_units, passed, correct_count, total_count, elapsed_seconds, submitted_at
    FROM paper_practice_records
    WHERE name_key = ?
    ORDER BY submitted_at DESC, id DESC
    LIMIT ?
  `).all(nameKey, limit) as Array<{
    id: string
    paper_title: string
    score_units: number
    max_score_units: number
    passed: number
    correct_count: number
    total_count: number
    elapsed_seconds: number
    submitted_at: number
  }>
  return rows.map((row) => ({
    id: row.id,
    paperTitle: row.paper_title,
    scoreUnits: Number(row.score_units),
    maxScoreUnits: Number(row.max_score_units),
    passed: Number(row.passed) === 1,
    correctCount: Number(row.correct_count),
    totalCount: Number(row.total_count),
    elapsedSeconds: Number(row.elapsed_seconds),
    submittedAt: Number(row.submitted_at),
  }))
}
