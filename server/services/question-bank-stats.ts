import type { DatabaseSync } from 'node:sqlite'
import type { BankMistakeStats, BankQuestionType, QuestionContentInput, ScenarioContent } from '../../shared/types/question-bank'
import type { CandidateAnswer, ScenarioContext } from '../../shared/types/question'
import { listBankSamples, type BankRecord } from '../db/queries/question-bank'
import { isEmptyAnswer, normalizeBlank } from './grading'

const normalize = (text: string): string => text.normalize('NFC').trim().replace(/\s+/gu, ' ')
type ContentKeyInput = Omit<Pick<QuestionContentInput, 'type' | 'stem' | 'options'>, 'type'> & { type: BankQuestionType; scenario?: ScenarioContent | null }
type ComparableInput = ContentKeyInput & Pick<QuestionContentInput, 'answerDefinition'>

export function bankContentKey(question: ContentKeyInput): string {
  if (question.type === 'scenario' && question.scenario) return JSON.stringify(['scenario', normalize(question.scenario.material), question.scenario.questions.map(bankContentKey)])
  return JSON.stringify([question.type, normalize(question.stem), question.options.map((option) => [option.id, normalize(option.text)])])
}
export function bankComparableKey(question: ComparableInput): string {
  if (question.type === 'scenario' && question.scenario) return JSON.stringify([bankContentKey(question), question.scenario.questions.map(bankComparableKey)])
  const definition = question.answerDefinition
  return JSON.stringify([bankContentKey(question), [...definition.correctOptionIds].sort(), definition.blanks.map((blank) => [blank.id, [...new Set(blank.acceptedAnswers.map(normalizeBlank))].sort()])])
}

/** 情景按一组/一次交卷统计：所有子题满分才算正确；个人错题仍按计分子题展示。 */
export function bankMistakeStats(db: DatabaseSync, items: BankRecord[]): Map<string, BankMistakeStats> {
  const byId = new Map(items.map((item) => [item.id, item]))
  const attempts = new Map(items.map((item) => [item.id, new Map<string, { seen: Set<number>; score: number; max: number; unanswered: boolean; invalid: boolean }>()]))
  for (const row of listBankSamples(db, items.map((item) => item.id))) {
    const item = byId.get(row.bank_id)!
    const context = row.scenario_json ? JSON.parse(row.scenario_json) as ScenarioContext : null
    const childIndex = item.scenario ? (context?.index ?? 0) - 1 : 0
    const expected = item.scenario ? item.scenario.questions[childIndex] : item
    const samples = attempts.get(item.id)!
    const sample = samples.get(row.attempt_id) ?? { seen: new Set<number>(), score: 0, max: 0, unanswered: true, invalid: false }
    samples.set(row.attempt_id, sample)
    const actual = { type: row.type, stem: row.stem, options: JSON.parse(row.options_json) as QuestionContentInput['options'], answerDefinition: JSON.parse(row.answer_definition_json) as QuestionContentInput['answerDefinition'] }
    if (!expected || (item.scenario && normalize(context?.material ?? '') !== normalize(item.scenario.material)) || bankComparableKey(actual) !== bankComparableKey(expected)) { sample.invalid = true; continue }
    if (sample.seen.has(childIndex)) continue
    sample.seen.add(childIndex)
    sample.score += row.final_score; sample.max += row.max_score_units
    sample.unanswered &&= isEmptyAnswer(row.answer_json === null ? null : JSON.parse(row.answer_json) as CandidateAnswer)
  }
  const result = new Map<string, BankMistakeStats>()
  for (const item of items) {
    const stats: BankMistakeStats = { sampleSize: 0, correctCount: 0, partialCount: 0, zeroCount: 0, errorCount: 0, unansweredCount: 0, errorRate: null, isErrorProne: false }
    for (const sample of attempts.get(item.id)!.values()) {
      if (sample.invalid || sample.seen.size !== (item.scenario?.questions.length ?? 1)) continue
      stats.sampleSize++
      if (sample.score === sample.max) stats.correctCount++
      else if (sample.score > 0) stats.partialCount++
      else if (sample.unanswered) stats.unansweredCount++
      else stats.zeroCount++
    }
    stats.errorCount = stats.sampleSize - stats.correctCount
    stats.errorRate = stats.sampleSize ? stats.errorCount / stats.sampleSize : null
    stats.isErrorProne = stats.errorCount > 0
    result.set(item.id, stats)
  }
  return result
}
export function rankBankMistakes(items: BankRecord[], stats: Map<string, BankMistakeStats>): BankRecord[] {
  return items.filter((item) => stats.get(item.id)!.isErrorProne).sort((a, b) => {
    const left = stats.get(a.id)!, right = stats.get(b.id)!
    return right.errorRate! - left.errorRate! || right.sampleSize - left.sampleSize || a.id.localeCompare(b.id)
  })
}
