import type { Migration } from '../types'

export const migration: Migration = {
  version: 16,
  name: 'paper-layouts',
  sql: `
    CREATE TABLE paper_print_layouts (
      title TEXT PRIMARY KEY,
      layout_json TEXT NOT NULL
    );
  `,
}
