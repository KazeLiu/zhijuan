import type { BankQuestionType } from '../../shared/types/question-bank'
import type { AnswerDefinition, QuestionType, ScenarioContext } from '../../shared/types/question'
import { ROLLING_PAPER_RULES } from '../../shared/utils/rolling'
import type { BankRecord } from '../db/queries/question-bank'
import { shuffle } from '../utils/shuffle'

/** 先随机题目顺序，再做 0/1 背包；每题只用一次，完整保留题干与全部空位。 */
export function selectRollingQuestions(items: BankRecord[]) {
  const required = {} as Record<BankQuestionType, number>
  const available = {} as Record<BankQuestionType, number>
  const missing = {} as Record<BankQuestionType, number>
  const picked: BankRecord[] = []
  const issues: string[] = []
  for (const rule of ROLLING_PAPER_RULES) {
    const pool = shuffle(items.filter((item) => item.type === rule.type))
    required[rule.type] = rule.quantity
    if (rule.type === 'fill_blank') {
      available.fill_blank = pool.reduce((sum, item) => sum + item.answerDefinition.blanks.length, 0)
      const combinations: Array<BankRecord[] | undefined> = Array(rule.quantity + 1)
      combinations[0] = []
      for (const item of pool) {
        const weight = item.answerDefinition.blanks.length
        if (weight < 1 || weight > rule.quantity) continue
        for (let sum = rule.quantity; sum >= weight; sum--) {
          const previous = combinations[sum - weight]
          if (!combinations[sum] && previous) combinations[sum] = [...previous, item]
        }
        if (combinations[rule.quantity]) break
      }
      const selected = combinations[rule.quantity]
      missing.fill_blank = selected ? 0 : rule.quantity - combinations.reduce((max, combination, sum) => combination ? sum : max, 0)
      if (selected) picked.push(...selected)
      else issues.push(`填空题当前共 ${available.fill_blank} 个空，但完整题目无法恰好组合成 30 空；请补充不同空位数的填空题，或扩大抽题范围`)
      continue
    }
    const eligible = rule.type === 'scenario' ? pool.filter((item) => item.scenario?.questions.length === 5) : pool
    available[rule.type] = eligible.length
    missing[rule.type] = Math.max(0, rule.quantity - eligible.length)
    picked.push(...eligible.slice(0, rule.quantity))
    if (missing[rule.type]) issues.push(rule.type === 'scenario'
      ? '情景题需要 1 组完整的 5 道子题，当前抽题范围内没有符合条件的情景组'
      : `${rule.label}需要 ${rule.quantity} 道，当前只有 ${eligible.length} 道，还缺 ${missing[rule.type]} 道`)
  }
  return { picked, required, available, missing, groupCount: items.length, issues }
}

interface RollingQuestion {
  type: QuestionType
  answerDefinition: AnswerDefinition
  scenario?: ScenarioContext | null
}

export function rollingQuestionScoreUnits(question: RollingQuestion): number {
  if (question.scenario) return 300
  if (question.type === 'fill_blank') return question.answerDefinition.blanks.length * 100
  if (question.type === 'true_false') return 100
  return question.type === 'single_choice' ? 200 : 300
}

export function findRollingPaperIssue(questions: RollingQuestion[]): string | null {
  const ordinary = questions.filter((question) => !question.scenario)
  const blanks = ordinary.filter((question) => question.type === 'fill_blank').reduce((sum, question) => sum + question.answerDefinition.blanks.length, 0)
  if (blanks !== 30) return `固定滚动试卷的填空题必须合计 30 空，当前 ${blanks} 空`
  for (const rule of ROLLING_PAPER_RULES) {
    if (rule.type === 'fill_blank' || rule.type === 'scenario') continue
    const count = ordinary.filter((question) => question.type === rule.type).length
    if (count !== rule.quantity) return `固定滚动试卷需要 ${rule.quantity} 道${rule.label}，当前 ${count} 道`
  }
  const scenario = questions.filter((question) => question.scenario)
  if (scenario.length !== 5 || new Set(scenario.map((question) => question.scenario!.groupId)).size !== 1
    || scenario.some((question) => question.type !== 'single_choice')) return '固定滚动试卷必须保留 1 组完整的情景题，共 5 道单选子题'
  return null
}
