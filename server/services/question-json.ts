import type { BankQuestionInput, BankQuestionType, QuestionContentInput } from '../../shared/types/question-bank'
import { findQuestionContentIssue } from './grading'
import { prepareQuestionContent } from './questions'
import { ApiFailure } from '../utils/respond'
import { isPlainObject } from '../utils/validate'

/** 只移除字符串外的尾随逗号，不改题干里的引号、逗号或反斜杠（线性扫描，避免大输入 O(N^2) 切片）。 */
function removeTrailingCommas(text: string): string {
  let quoted = false, escaped = false
  const chars: string[] = []
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (!quoted && char === ',') {
      let j = i + 1
      while (j < text.length && /\s/u.test(text[j]!)) j++
      if (text[j] === '}' || text[j] === ']') {
        chars.push(' ')
        continue
      }
    }
    chars.push(char)
    if (quoted && escaped) escaped = false
    else if (quoted && char === '\\') escaped = true
    else if (char === '"') quoted = !quoted
  }
  return chars.join('')
}

/** 支持单对象、数组，以及连续粘贴的多段对象/数组和 JSON 代码围栏。 */
export function parseQuestionJson(input: unknown, { allowEmptyArray = false } = {}): unknown[] {
  if (typeof input !== 'string' || !input.trim()) throw new ApiFailure('INVALID_JSON', '请粘贴 JSON 或上传 JSON 文件')
  if (input.length > 5_000_000) throw new ApiFailure('INVALID_JSON', '本批内容超过 500 万字符，请分批导入')
  const text = input.replace(/^\uFEFF/u, ' ').replace(/^[\t ]*```(?:json)?[\t ]*$/gimu, (line) => ' '.repeat(line.length))
  const result: unknown[] = []
  let start = -1, quoted = false, escaped = false, block = 0
  const stack: string[] = []
  const fail = (position: number, reason: string): never => {
    const prefix = text.slice(0, position)
    const line = prefix.split('\n').length
    const column = position - prefix.lastIndexOf('\n')
    throw new ApiFailure('INVALID_JSON', `第 ${block || 1} 段 JSON，第 ${line} 行第 ${column} 列：${reason}`, {
      block: block || 1, line, column, excerpt: text.slice(Math.max(0, position - 50), position + 80),
    })
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (start < 0) {
      if (/[\s,]/u.test(char)) continue
      block++
      if (char !== '[' && char !== '{') fail(i, '应以 [ 或 { 开始；字段名和文本请使用双引号')
      start = i
    }
    if (quoted) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') quoted = false
      continue
    }
    if (char === '"') quoted = true
    else if (char === '{' || char === '[') stack.push(char)
    else if (char === '}' || char === ']') {
      const open = stack.pop()
      if (open !== (char === '}' ? '{' : '[')) fail(i, '括号未正确配对')
      if (!stack.length) {
        let value: unknown
        try { value = JSON.parse(removeTrailingCommas(text.slice(start, i + 1))) as unknown }
        catch (error) {
          const message = error instanceof Error ? error.message : 'JSON 语法不正确'
          const position = /position (\d+)/u.exec(message)
          fail(start + Number(position?.[1] ?? 0), `语法不正确，请检查双引号、逗号和转义。${message}`)
        }
        result.push(...(Array.isArray(value) ? value : [value]))
        start = -1
      }
    }
  }
  if (start >= 0) fail(text.length, quoted ? '字符串未结束，请检查双引号或被截断的内容' : '内容未结束，缺少右括号，可能被模型截断')
  if (!result.length && (!allowEmptyArray || block === 0)) {
    throw new ApiFailure('INVALID_JSON', allowEmptyArray ? '模型回复中没有 JSON 数组或题目对象，请重试本次' : '没有找到题目，请粘贴题目对象或非空数组')
  }
  if (result.length > 2000) throw new ApiFailure('VALIDATION_FAILED', '每批最多 2000 道题目，请分批导入')
  return result
}

const aliases: Record<string, BankQuestionType> = {
  单选题: 'single_choice', 单选: 'single_choice', 单项选择题: 'single_choice', 单项选择: 'single_choice', single_choice: 'single_choice', single: 'single_choice',
  多选题: 'multiple_choice', 多选: 'multiple_choice', 多项选择题: 'multiple_choice', 多项选择: 'multiple_choice', multiple_choice: 'multiple_choice', multiple: 'multiple_choice',
  判断题: 'true_false', 判断: 'true_false', 对错题: 'true_false', 对错: 'true_false', true_false: 'true_false',
  填空题: 'fill_blank', 填空: 'fill_blank', fill_blank: 'fill_blank', blank: 'fill_blank',
  情景题: 'scenario', 情景: 'scenario', 场景题: 'scenario', 案例题: 'scenario', scenario: 'scenario',
}

export class QuestionJsonError extends Error {
  constructor(public field: string, message: string, public subIndex?: number) { super(message) }
}
function invalid(field: string, message: string): never { throw new QuestionJsonError(field, message) }
function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(field, '请填写非空文本')
  return value.trim()
}

function rawText(value: unknown, field: string): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  invalid(field, '字段格式不正确，请使用文本')
}

function choiceOptions(raw: unknown): Array<{ id: string; text: string }> {
  let list: unknown[]
  if (Array.isArray(raw)) {
    list = raw
  } else if (isPlainObject(raw)) {
    const entries = Object.entries(raw)
    if (entries.every(([key]) => /^[A-Z]$/iu.test(key.trim()))) {
      entries.sort(([a], [b]) => a.trim().toUpperCase().localeCompare(b.trim().toUpperCase()))
    }
    list = entries.map(([, value]) => value)
  } else {
    invalid('options', '选项应为数组，例如 ["选项甲","选项乙"]')
  }
  if (list.length < 2 || list.length > 26) invalid('options', `当前 ${list.length} 个选项，需要 2–26 个`)
  return list.map((value, index) => {
    const id = String.fromCharCode(65 + index)
    const label = text(isPlainObject(value) ? value.text : value, `options[${index + 1}]`)
    return { id, text: label.replace(new RegExp(`^${id}[.．、:：)）]\\s*`, 'iu'), '').trim() }
  })
}

function choiceAnswer(raw: unknown, options: Array<{ id: string; text: string }>, multiple: boolean): string[] {
  if (raw === null || raw === undefined || raw === '') invalid('answer', '缺少官方标准答案，请补齐，不要让模型猜测')
  let list = Array.isArray(raw) ? raw : [raw]
  if (multiple && typeof raw === 'string') list = /^[A-Z\s,，、;；]+$/iu.test(raw.normalize('NFKC')) ? raw.normalize('NFKC').toUpperCase().match(/[A-Z]/gu) ?? [] : [raw]
  const ids = list.map((value) => {
    const answer = rawText(value, 'answer').normalize('NFKC').trim()
    const id = answer.toUpperCase().replace(/^([A-Z])[.．、:：)）]$/u, '$1')
    if (options.some((option) => option.id === id)) return id
    const matches = options.filter((option) => option.text === answer)
    if (matches.length === 1) return matches[0]!.id
    return invalid('answer', `答案「${answer}」没有对应选项，请填写 A–${options.at(-1)!.id}`)
  })
  const unique = [...new Set(ids)]
  if (multiple ? unique.length < 2 : unique.length !== 1) invalid('answer', multiple ? '多选题至少需要两个正确选项' : '单选题只能有一个正确答案')
  return unique
}

function leaf(raw: Record<string, unknown>, type: Exclude<BankQuestionType, 'scenario'>): QuestionContentInput {
  let stem = text(raw.question, 'question')
  const options = type === 'single_choice' || type === 'multiple_choice' ? choiceOptions(raw.options) : []
  const definition = { correctOptionIds: [] as string[], blanks: [] as Array<{ id: string; acceptedAnswers: string[]; caseSensitive: boolean }> }
  if (type === 'fill_blank') {
    if (raw.answer === null || raw.answer === undefined) invalid('answer', '缺少填空标准答案，请按空位顺序填写答案数组')
    const answers = Array.isArray(raw.answer) ? raw.answer : [raw.answer]
    if (!answers.length) invalid('answer', '至少需要一个填空标准答案')
    definition.blanks = answers.map((answer, index) => {
      if (Array.isArray(answer)) invalid(`answer[${index + 1}]`, '每个空只填写一个标准答案，不使用同义答案数组')
      const value = typeof answer === 'number' ? String(answer) : text(answer, `answer[${index + 1}]`)
      return { id: `b${index + 1}`, acceptedAnswers: [value], caseSensitive: false }
    })
    if (!/\{\{/u.test(stem)) {
      const blankPattern = /_{2,}|（\s*）|\(\s*\)/gu
      if ([...stem.matchAll(blankPattern)].length === answers.length) {
        let i = 0
        stem = stem.replace(blankPattern, (blank) => {
          const marker = `{{${++i}}}`
          return blank.startsWith('_') ? marker : `${blank[0]}${marker}${blank.at(-1)}`
        })
      }
    }
    const marks = [...stem.matchAll(/\{\{\s*(?:b)?(\d+)\s*\}\}/gu)].map((match) => Number(match[1]))
    if (marks.length !== answers.length || new Set(marks).size !== answers.length || marks.some((id) => id < 1 || id > answers.length)) invalid('question', `识别到 ${marks.length} 个空位、${answers.length} 个答案；请使用 {{1}}、{{2}} 连续编号并一一对应`)
  } else if (type === 'true_false') {
    const value = rawText(raw.answer, 'answer').normalize('NFKC').trim().toLowerCase()
    if (['true', '正确', '对', '√', '✓', '1'].includes(value)) definition.correctOptionIds = ['true']
    else if (['false', '错误', '错', '×', '✗', '0'].includes(value)) definition.correctOptionIds = ['false']
    else invalid('answer', '判断题答案应为 true/false，也接受“正确/错误”或“对/错”')
  } else definition.correctOptionIds = choiceAnswer(raw.answer, options, type === 'multiple_choice')
  const content = prepareQuestionContent({ type, stem, options, answerDefinition: definition, explanation: typeof raw.explanation === 'string' ? raw.explanation : '' }, 0)
  const issue = findQuestionContentIssue(content)
  if (issue) invalid(issue.field === 'stem' ? 'question' : issue.field, issue.reason)
  return content
}

export function normalizeImportedQuestion(raw: unknown): BankQuestionInput {
  if (!isPlainObject(raw)) invalid('question', '每道题应是 JSON 对象')
  const rawType = rawText(raw.type, 'type').normalize('NFKC').trim().toLowerCase()
  const type = Object.hasOwn(aliases, rawType) ? aliases[rawType] : undefined
  if (!type) invalid('type', `题型「${rawType}」不支持，请使用填空题、单选题、多选题、判断题或情景题`)
  const base = { sourceGroup: '', knowledgePoint: '', difficulty: 'normal' as const, sourceRefs: [] }
  if (type !== 'scenario') return { ...base, ...leaf(raw, type), scenario: null }
  const material = text(raw.material, 'material')
  if (material.length > 20000) invalid('material', '情景材料超过 20000 字，请核对是否误粘贴了整份试卷')
  if (!Array.isArray(raw.question) || !raw.question.length) invalid('question', '情景题的 question 应为非空子题数组')
  const questions = raw.question
  if (!Array.isArray(raw.options)) invalid('options', '情景选项应为二维数组，每道子题对应一组选项')
  if (raw.options.length !== questions.length) invalid('options', `共有 ${questions.length} 道子题，但只有 ${raw.options.length} 组选项，数量必须一致`)
  if (!Array.isArray(raw.answer)) invalid('answer', '情景答案应为数组，每道子题对应一个答案字母')
  if (raw.answer.length !== questions.length) invalid('answer', `共有 ${questions.length} 道子题，但只有 ${raw.answer.length} 个答案，数量必须一致`)
  if (questions.length > 100) invalid('question', '一个情景最多 100 道子题，请核对是否混入了多个情景')
  const options = raw.options, answers = raw.answer
  const content = questions.map((question, index) => {
    try { return leaf({ question, options: options[index], answer: answers[index] }, 'single_choice') }
    catch (error) { if (error instanceof QuestionJsonError) error.subIndex = index + 1; throw error }
  })
  return { ...base, type: 'scenario', stem: material, options: [], answerDefinition: { correctOptionIds: [], blanks: [] }, explanation: '', scenario: { material, questions: content } }
}
