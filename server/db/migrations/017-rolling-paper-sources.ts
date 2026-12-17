import type { Migration } from '../types'

export const migration: Migration = {
  version: 17,
  name: 'rolling-paper-sources',
  sql: `ALTER TABLE rolling_runs ADD COLUMN source_paper_title TEXT;`,
}
