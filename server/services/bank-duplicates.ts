import type { DatabaseSync } from 'node:sqlite'
import type { BankDuplicateGroup, QuestionContentInput } from '../../shared/types/question-bank'
import { bankExamCounts, deleteBankRecords, listBankRecords, type BankRecord } from '../db/queries/question-bank'
import { withTransaction } from '../utils/db'
import { compactQuestionText } from '../utils/question-search-text'
import { ApiFailure } from '../utils/respond'
import { isPlainObject } from '../utils/validate'
import { bankComparableKey, bankContentKey } from './question-bank-stats'

function legacyQuestion<T extends Pick<BankRecord, 'type' | 'stem' | 'options'>>(question: T): T {
  const stem = question.stem.trim().replace(
    /^(?:第\s*[0-9０-９]+\s*题\s*[.．、:：]?|[（(]\s*[0-9０-９]+\s*[）)]|[0-9０-９]+\s*[.．、:：)）](?![0-9０-９]))\s*/u, '',
  )
  return {
    ...question,
    stem: compactQuestionText(stem),
    options: question.options.map((option) => ({ ...option, text: compactQuestionText(option.text) })),
  }
}

function legacyComparison(item: BankRecord) {
  return item.scenario
    ? { ...item, scenario: { material: compactQuestionText(item.scenario.material), questions: item.scenario.questions.map((child) => legacyQuestion(child)) } }
    : legacyQuestion(item)
}

function originalText(question: Pick<QuestionContentInput, 'stem' | 'options'>): string[] {
  return [question.stem, ...question.options.map((option) => option.text)].map((text) => text.normalize('NFC'))
}

const kindOrder: Record<BankDuplicateGroup['kind'], number> = { exact: 0, suspected: 1, answer_conflict: 2 }

export function scanBankDuplicates(db: DatabaseSync): BankDuplicateGroup[] {
  const byContent = new Map<string, Array<{ item: BankRecord; comparable: string }>>()
  for (const item of listBankRecords(db, {})) {
    const legacy = legacyComparison(item)
    const key = bankContentKey(legacy)
    const entry = { item, comparable: bankComparableKey(legacy) }
    const existing = byContent.get(key)
    if (existing) existing.push(entry)
    else byContent.set(key, [entry])
  }

  const duplicates = [...byContent.values()].filter((group) => group.length > 1)
  if (!duplicates.length) return []
  const references = bankExamCounts(db)
  return duplicates.map((group): BankDuplicateGroup => {
    const sameAnswers = new Set(group.map(({ comparable }) => comparable)).size === 1
    const sameText = new Set(group.map(({ item }) => JSON.stringify(item.scenario
      ? [item.scenario.material.normalize('NFC'), item.scenario.questions.map(originalText)]
      : originalText(item)))).size === 1
    const kind = !sameAnswers ? 'answer_conflict' : sameText ? 'exact' : 'suspected'
    const ordered = group.map(({ item }) => ({ item, examCount: references.get(item.id) ?? 0 }))
      .sort((a, b) => Number(b.examCount > 0) - Number(a.examCount > 0)
        || Number(b.item.paperSources.length > 0) - Number(a.item.paperSources.length > 0)
        || Number(b.item.status === 'active') - Number(a.item.status === 'active')
        || Number(Boolean(b.item.explanation)) - Number(Boolean(a.item.explanation))
        || a.item.createdAt - b.item.createdAt || a.item.id.localeCompare(b.item.id))
    const keeper = ordered[0]!.item
    const active = ordered.find(({ item }) => item.status === 'active')?.item
    const canRecommend = kind === 'exact' && ordered.filter(({ examCount }) => examCount > 0).length <= 1
    return {
      revision: JSON.stringify(ordered.map(({ item, examCount }) => [item.id, item.version, examCount])),
      kind,
      items: ordered.map(({ item, examCount }) => {
        const { type, stem, options, answerDefinition, explanation } = item
        const question: QuestionContentInput | undefined = type === 'scenario'
          ? undefined : { type, stem, options, answerDefinition, explanation }
        return {
          id: item.id, status: item.status, createdAt: item.createdAt, examCount,
          question: item.scenario ?? question!,
          recommendedDelete: canRecommend && examCount === 0 && item !== keeper && item !== active,
        }
      }),
    }
  }).sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind])
}

export function deleteBankDuplicates(db: DatabaseSync, body: Record<string, unknown>): number {
  const selectedGroups = body.groups
  if (!Array.isArray(selectedGroups) || selectedGroups.length === 0) {
    throw new ApiFailure('VALIDATION_FAILED', '请选择要删除的重复题')
  }
  return withTransaction(db, () => {
    const current = new Map(scanBankDuplicates(db).map((group) => [group.revision, group]))
    const ids = new Set<string>()
    const paperMigrations: Array<{ fromId: string; toId: string }> = []
    for (const selected of selectedGroups) {
      if (!isPlainObject(selected) || typeof selected.revision !== 'string' || !Array.isArray(selected.itemIds) || !selected.itemIds.length) {
        throw new ApiFailure('VALIDATION_FAILED', '删除清单格式无效，请重新扫描')
      }
      const group = current.get(selected.revision)
      if (!group) throw new ApiFailure('VERSION_CONFLICT', '重复题内容或试卷引用已变化，请重新扫描')
      current.delete(selected.revision)
      const removable = new Set(group.items.filter((item) => item.examCount === 0).map((item) => item.id))
      if (selected.itemIds.length >= group.items.length) throw new ApiFailure('VALIDATION_FAILED', '每组至少保留一道题')
      const groupDeleting = new Set<string>()
      for (const id of selected.itemIds) {
        if (typeof id !== 'string' || !removable.delete(id)) {
          throw new ApiFailure('VALIDATION_FAILED', '只能删除本组内未被试卷引用的题目')
        }
        ids.add(id)
        groupDeleting.add(id)
      }
      const keeper = group.items.find((item) => !groupDeleting.has(item.id))
      if (keeper) {
        for (const fromId of groupDeleting) paperMigrations.push({ fromId, toId: keeper.id })
      }
    }
    const migratePaper = db.prepare(`INSERT OR IGNORE INTO question_bank_paper_sources (bank_item_id, title)
      SELECT ?, title FROM question_bank_paper_sources WHERE bank_item_id = ?`)
    for (const { fromId, toId } of paperMigrations) migratePaper.run(toId, fromId)
    deleteBankRecords(db, ids)
    return ids.size
  })
}
