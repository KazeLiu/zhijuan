import { BANK_QUESTION_TYPE_LABELS, type QuestionContentInput } from '../../shared/types/question-bank'
import { conversionFields, type ConversionQuestion, type ConversionRow } from '../../shared/utils/question-conversion'
import { ApiFailure, throwApi } from '../utils/respond'
import { isPlainObject } from '../utils/validate'
import { normalizeImportedQuestion, parseQuestionJson, QuestionJsonError } from './question-json'

function answerOf(question: QuestionContentInput) {
  const { correctOptionIds, blanks } = question.answerDefinition
  if (question.type === 'fill_blank') return blanks.map((blank) => blank.acceptedAnswers[0])
  if (question.type === 'multiple_choice') return [...correctOptionIds].sort()
  if (question.type === 'true_false') return correctOptionIds[0] === 'true'
  return correctOptionIds[0]
}

function normalizeFields(raw: ConversionQuestion): ConversionQuestion | undefined {
  try {
    const item = normalizeImportedQuestion(raw)
    const type = BANK_QUESTION_TYPE_LABELS[item.type]
    if (item.scenario) {
      const { material, questions } = item.scenario
      return { type, material, question: questions.map((part) => part.stem),
        options: questions.map((part) => part.options.map((option) => option.text)), answer: questions.map(answerOf) }
    }
    if (item.type === 'scenario') throw new Error('Scenario material missing after normalization')
    const choice = item.type === 'single_choice' || item.type === 'multiple_choice'
    const question = item.type === 'fill_blank' ? item.stem.replace(/\{\{b(\d+)\}\}/gu, '{{$1}}') : item.stem
    return { type, question, options: choice ? item.options.map((option) => option.text) : [], answer: answerOf({ ...item, type: item.type }),
      ...(item.explanation ? { explanation: item.explanation } : {}) }
  } catch (error) {
    if (!(error instanceof QuestionJsonError || error instanceof ApiFailure)) throw error
    // 待补答案保留原始字段，校验结果由 JSON 预览回报。
    return undefined
  }
}

export function parseConversionResponse(content: string, allowEmptyArray = false): ConversionRow[] {
  let rows: unknown[]
  try { rows = parseQuestionJson(content, { allowEmptyArray }) }
  catch (error) {
    if (!(error instanceof ApiFailure)) throw error
    throwApi('UPSTREAM_INVALID_RESPONSE', `模型结果无法读取：${error.message}`)
  }
  return rows.map((raw, index) => {
    if (!isPlainObject(raw)) throwApi('UPSTREAM_INVALID_RESPONSE', `模型结果第 ${index + 1} 项不是题目对象`)
    const question: ConversionQuestion = {}
    for (const field of conversionFields) if (Object.hasOwn(raw, field)) question[field] = raw[field]
    return { question, normalized: normalizeFields(question) }
  })
}
