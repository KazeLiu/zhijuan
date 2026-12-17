import type { DatabaseSync } from 'node:sqlite'
import { MAX_TITLE_CHARS } from '../../shared/constants'
import type { PaperSourceMatch } from '../../shared/types/question-bank'
import { listBankRecords, type BankRecord } from '../db/queries/question-bank'
import { withTransaction } from '../utils/db'
import { compactQuestionText } from '../utils/question-search-text'
import { ApiFailure, throwApi } from '../utils/respond'
import { isPlainObject, readExpectedVersion } from '../utils/validate'
import { parseQuestionJson } from './question-json'
import { paperText } from './paper-question-keys'

export function readPaperTitle(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > MAX_TITLE_CHARS) {
    throwApi('VALIDATION_FAILED', '请填写试卷名称，最多 200 字')
  }
  return value.trim().normalize('NFC')
}

function plainOptions(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((option): option is string => typeof option === 'string' && !!option.trim())) return null
  return value.map((option) => option.trim().replace(/^[A-Z][.．、:：)）]\s*/u, ''))
}

function matchKeys(material: string, stems: string[], options: string[][]) {
  const matchText = (text: string) => compactQuestionText(paperText(text))
  const materialKey = matchText(material)
  const stemKeys = stems.map(matchText)
  return [JSON.stringify([materialKey, stemKeys]),
    JSON.stringify([materialKey, stemKeys.map((stem, i) => [stem, (options[i] ?? []).map(matchText).sort()])])] as const
}

export function matchPaperSources(db: DatabaseSync, content: string): PaperSourceMatch[] {
  let rows: unknown[]
  try { rows = parseQuestionJson(content) }
  catch (error) {
    if (!(error instanceof ApiFailure)) throw error
    throwApi('UPSTREAM_INVALID_RESPONSE', `模型结果无法读取：${error.message}`)
  }
  const byStem = new Map<string, Array<{ exact: string; item: BankRecord }>>()
  for (const item of listBankRecords(db, {})) {
    const scenario = item.scenario
    const [stem, exact] = matchKeys(scenario?.material ?? '', scenario?.questions.map((part) => part.stem) ?? [item.stem],
      scenario?.questions.map((part) => part.options.map((option) => option.text)) ??
      [item.type === 'true_false' ? [] : item.options.map((option) => option.text)])
    const entry = { exact, item }
    const existing = byStem.get(stem)
    if (existing) existing.push(entry)
    else byStem.set(stem, [entry])
  }
  return rows.map((row, index): PaperSourceMatch => {
    const invalid: PaperSourceMatch = {
      label: `第 ${index + 1} 项格式无效`, search: '', stemKey: '', matchKey: '', candidates: [], exact: false,
    }
    if (!isPlainObject(row)) return invalid
    const { question, material, options } = row
    let label: string, search: string, keys: ReturnType<typeof matchKeys>, complete: boolean
    if (typeof question === 'string' && question.trim() && material === undefined) {
      const choices = plainOptions(options)
      search = question
      label = [question, ...(choices ?? [])].join('\n')
      const choiceTexts = choices?.map(compactQuestionText)
      const isJudgment = choiceTexts?.length === 2 && choiceTexts.includes('正确') && choiceTexts.includes('错误')
      keys = matchKeys('', [question], [isJudgment ? [] : choices ?? []])
      complete = choices !== null
    } else if (typeof material === 'string' && material.trim() && Array.isArray(question)
      && question.length && question.every((part): part is string => typeof part === 'string' && !!part.trim())) {
      const choices = Array.isArray(options) ? options.map(plainOptions) : []
      search = material
      label = [material, ...question.flatMap((stem, i) => [stem, ...(choices[i] ?? [])])].join('\n')
      keys = matchKeys(material, question, choices.map((part) => part ?? []))
      complete = choices.length === question.length && choices.every((part) => part && part.length > 1)
    } else {
      return invalid
    }
    const similar = byStem.get(keys[0]) ?? []
    const exact = complete ? similar.filter((entry) => entry.exact === keys[1]) : []
    return {
      label, search: search.trim().split('\n')[0]!.slice(0, 40), stemKey: keys[0],
      matchKey: complete ? keys[1] : '', exact: exact.length > 0,
      candidates: (exact.length ? exact : similar).map(({ item }) => ({ id: item.id, version: item.version, type: item.type, stem: item.stem })),
    }
  })
}

export function addPaperSources(db: DatabaseSync, title: string, raw: unknown): number {
  if (!Array.isArray(raw) || !raw.length || raw.length > 2000) throwApi('VALIDATION_FAILED', '请选择要归档的题目')
  const items = new Map<string, number>()
  for (const item of raw) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id) throwApi('VALIDATION_FAILED', '题目归档清单格式无效')
    items.set(item.id, readExpectedVersion({ expectedVersion: item.version }))
  }
  return withTransaction(db, () => {
    const find = db.prepare('SELECT version FROM question_bank_items WHERE id = ?')
    const insert = db.prepare('INSERT INTO question_bank_paper_sources (bank_item_id, title) VALUES (?, ?) ON CONFLICT DO NOTHING')
    let added = 0
    for (const [id, version] of items) {
      const current = find.get(id)
      if (!current || current.version !== version) throwApi('VERSION_CONFLICT', '选中的题目已变化，请重新匹配')
      added += Number(insert.run(id, title).changes)
    }
    return added
  })
}
