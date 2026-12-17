import type { Migration } from '../types'

export const migration: Migration = {
  version: 18,
  name: 'practice-mistakes',
  sql: `
    CREATE TABLE practice_mistakes (
      name_key TEXT NOT NULL,
      bank_item_id TEXT NOT NULL,
      part_index INTEGER NOT NULL,
      type TEXT NOT NULL,
      stem TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      submitted_at INTEGER NOT NULL,
      PRIMARY KEY (name_key, bank_item_id, part_index)
    );
    CREATE INDEX idx_practice_mistakes_recent ON practice_mistakes (name_key, submitted_at DESC);
  `,
}
