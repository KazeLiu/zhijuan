import type { Migration } from '../types'

export const migration: Migration = {
  version: 15,
  name: 'bank-paper-sources',
  sql: `
    CREATE TABLE question_bank_paper_sources (
      bank_item_id TEXT NOT NULL REFERENCES question_bank_items(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      PRIMARY KEY (bank_item_id, title)
    );
    CREATE INDEX idx_bank_paper_source_title ON question_bank_paper_sources(title, bank_item_id);
  `,
}
