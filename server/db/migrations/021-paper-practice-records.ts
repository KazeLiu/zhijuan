import type { Migration } from '../types'

export const migration: Migration = {
  version: 21,
  name: 'paper-practice-records',
  sql: `
    -- 考生按原卷模拟练习的 100 分制成绩记录，用于首页真题通关看板与 90 分达标追踪。
    CREATE TABLE paper_practice_records (
      id              TEXT    PRIMARY KEY,
      name_key        TEXT    NOT NULL,
      paper_title     TEXT    NOT NULL,
      score_units     INTEGER NOT NULL CHECK (score_units >= 0),
      max_score_units INTEGER NOT NULL CHECK (max_score_units > 0),
      passed          INTEGER NOT NULL CHECK (passed IN (0, 1)),
      correct_count   INTEGER NOT NULL CHECK (correct_count >= 0),
      total_count     INTEGER NOT NULL CHECK (total_count > 0),
      elapsed_seconds INTEGER NOT NULL DEFAULT 0 CHECK (elapsed_seconds >= 0),
      submitted_at    INTEGER NOT NULL
    );

    CREATE INDEX idx_paper_practice_user_paper ON paper_practice_records(name_key, paper_title, submitted_at DESC);
    CREATE INDEX idx_paper_practice_user_time ON paper_practice_records(name_key, submitted_at DESC);

    -- 补齐外键级联删除和定时巡守扫表所需索引。
    CREATE INDEX IF NOT EXISTS idx_dismissed_mistakes_question ON dismissed_exam_mistakes(question_id);
    CREATE INDEX IF NOT EXISTS idx_exam_mistake_counts_question ON exam_mistake_counts(question_id);
    CREATE INDEX IF NOT EXISTS idx_attempts_status ON attempts(status);
    CREATE INDEX IF NOT EXISTS idx_exams_ends_at ON exams(ends_at);
  `,
}
