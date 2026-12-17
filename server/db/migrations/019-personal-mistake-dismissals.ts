import type { Migration } from '../types'

export const migration: Migration = {
  version: 19,
  name: 'personal-mistake-dismissals',
  sql: `
    CREATE TABLE dismissed_exam_mistakes (
      attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      PRIMARY KEY (attempt_id, question_id)
    );
  `,
}
