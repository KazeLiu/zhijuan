import type { Migration } from '../types'

export const migration: Migration = {
  version: 14,
  name: 'json-bank',
  sql: `
ALTER TABLE question_bank_items ADD COLUMN scenario_json TEXT;
ALTER TABLE questions ADD COLUMN scenario_json TEXT;
UPDATE jobs SET status = 'failed', error_code = 'MODULE_REMOVED', error_message = '已改用 JSON 和人工录题，旧 AI 任务停止', finished_at = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE status IN ('queued', 'running');
UPDATE bank_generation_jobs SET status = 'failed', run_token = NULL, error_message = '已改用 JSON 和人工录题，旧 AI 任务停止' WHERE status IN ('queued', 'running');
`,
}
