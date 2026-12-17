import type { BlueprintDTO } from '../../shared/types/exam'
import type { BankSourceRef, BankQuestionType } from '../../shared/types/question-bank'
import { BANK_QUESTION_TYPES } from '../../shared/types/question-bank'
import type { BankRecord } from '../db/queries/question-bank'
import { shuffle } from '../utils/shuffle'

export const BLUEPRINT_KEYS = { single_choice: 'singleChoice', multiple_choice: 'multipleChoice', true_false: 'trueFalse', fill_blank: 'fillBlank', scenario: 'scenario' } as const

export function bankSourceGroupKey(item: { id: string; sourceGroup?: string; sourceRefs: BankSourceRef[] }): string {
  return `item:${item.id}`
}

/** 题目无放回随机抽取；一个情景对象就是一个可抽取的完整单元。 */
export function selectBankQuestions(items: BankRecord[], blueprint: BlueprintDTO) {
  const picked: BankRecord[] = []
  const required = {} as Record<BankQuestionType, number>
  const available = {} as Record<BankQuestionType, number>
  const missing = {} as Record<BankQuestionType, number>
  for (const type of BANK_QUESTION_TYPES) {
    const pool = items.filter((item) => item.type === type)
    required[type] = blueprint[BLUEPRINT_KEYS[type]] ?? 0
    available[type] = pool.length
    missing[type] = Math.max(0, required[type] - pool.length)
    picked.push(...shuffle(pool).slice(0, required[type]))
  }
  return { picked, required, available, missing, groupCount: items.length }
}
