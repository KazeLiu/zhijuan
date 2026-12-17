import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { BankImportResult, BankQuestionInput } from '../../shared/types/question-bank'
import { findBankDuplicate, findBankRecord, insertBankRecord } from '../db/queries/question-bank'
import { withTransaction } from '../utils/db'
import { ApiFailure } from '../utils/respond'
import { isPlainObject } from '../utils/validate'
import { bankComparableKey, bankContentKey } from './question-bank-stats'
import { normalizeImportedQuestion, parseQuestionJson, QuestionJsonError } from './question-json'

function previewText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(previewText).filter(Boolean).join(' / ')
  return ''
}

export function importBankJson(db: DatabaseSync, body: Record<string, unknown>, now: number): BankImportResult {
  const rows = parseQuestionJson(body.text)
  if (body.commit !== undefined && typeof body.commit !== 'boolean') throw new ApiFailure('VALIDATION_FAILED', 'commit 应为 true 或 false')
  const commit = body.commit === true
  return withTransaction(db, () => {
    const result: BankImportResult = { total: rows.length, readyCount: 0, importedCount: 0, duplicateCount: 0, errorCount: 0, committed: commit, items: [], issues: [] }
    const batch = new Map<string, BankQuestionInput>()
    for (const [offset, raw] of rows.entries()) {
      const index = offset + 1
      const row = { index, type: isPlainObject(raw) ? previewText(raw.type) : '', question: isPlainObject(raw) ? previewText(raw.material ?? raw.question).slice(0, 160) : '', status: 'ready' as 'ready' | 'duplicate' | 'error', message: '' }
      result.items.push(row)
      try {
        const question = normalizeImportedQuestion(raw)
        const key = bankContentKey(question)
        const duplicate = findBankDuplicate(db, key)
        const existing = batch.get(key) ?? (duplicate ? findBankRecord(db, duplicate.id) : undefined)
        if (existing) {
          if (bankComparableKey(existing) !== bankComparableKey(question)) throw new QuestionJsonError('answer', '相同题目和选项已有不同标准答案，本项未导入，请核对官方答案')
          row.status = 'duplicate'; row.message = '重复题，已跳过'; result.duplicateCount++
          continue
        }
        batch.set(key, question)
        result.readyCount++
        if (commit) { insertBankRecord(db, randomUUID(), question, key, now); result.importedCount++ }
        row.message = commit ? '已导入' : '可导入'
      } catch (error) {
        if (!(error instanceof QuestionJsonError) && !(error instanceof ApiFailure)) throw error
        const detail = error instanceof ApiFailure && isPlainObject(error.details) ? error.details : {}
        const subIndex = error instanceof QuestionJsonError ? error.subIndex : typeof detail.subIndex === 'number' ? detail.subIndex : undefined
        const field = error instanceof QuestionJsonError ? error.field : typeof detail.field === 'string' ? detail.field : 'question'
        const message = `第 ${index} 题${subIndex ? `／子题 ${subIndex}` : ''}，${field}：${error.message}`
        row.status = 'error'; row.message = message; result.errorCount++
        result.issues.push({ index, subIndex, field, code: error.message.includes('不同标准答案') ? 'ANSWER_CONFLICT' : 'INVALID_QUESTION', message })
      }
    }
    return result
  })
}
