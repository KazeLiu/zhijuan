import type { Migration } from '../types'

export const migration: Migration = {
  version: 20,
  name: 'mistake-counts',
  sql: `
    ALTER TABLE practice_mistakes ADD COLUMN mistake_count INTEGER NOT NULL DEFAULT 1 CHECK (mistake_count >= 0);

    -- 考试错题按公开与复核状态动态判定，未练习过的记录在查询时按 1 处理。
    CREATE TABLE exam_mistake_counts (
      attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      mistake_count INTEGER NOT NULL CHECK (mistake_count >= 0),
      PRIMARY KEY (attempt_id, question_id)
    );
  `,
}
