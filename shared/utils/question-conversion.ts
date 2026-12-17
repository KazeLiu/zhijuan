import type { ThinkingLevel } from '../types/admin'
import type { ApiErrorCode } from '../types/common'
import { BANK_QUESTION_TYPE_LABELS, type BankQuestionType } from '../types/question-bank'

export const QUESTION_CONVERSION_LIMIT = 50_000

const presets = {
  single_choice: {
    rule: '保留选项顺序，去掉选项前的 A、B 等编号。answer 填一个大写字母。',
    example: { question: '题干', answer: 'B', options: ['选项甲', '选项乙', '选项丙', '选项丁'] },
  },
  multiple_choice: {
    rule: '保留选项顺序，去掉选项前的 A、B 等编号。answer 填大写字母数组，如 AC 写成 ["A","C"]。',
    example: { question: '题干', answer: ['A', 'C'], options: ['选项甲', '选项乙', '选项丙', '选项丁'] },
  },
  true_false: {
    rule: '标准答案为正确、对、√ 时，answer 填 true；错误、错、× 时填 false，不加引号。options 固定为 []。',
    example: { question: '需要判断的完整表述。', answer: true, options: [] },
  },
  fill_blank: {
    rule: 'answer 按空位顺序填写，每空一个标准答案，不添加同义写法。options 固定为 []。',
    example: { question: '题干____，题干（）。', answer: ['第一空答案', '第二空答案'], options: [] },
  },
  scenario: {
    rule: '每段材料及其全部单选子题写成一项。material 保留完整材料和①②等标记。question、options、answer 按子题顺序排列，三个数组等长。选项去编号，答案用大写字母，缺少的子题答案在对应位置填 null。',
    example: { material: '完整材料', question: ['第一道子题', '第二道子题'], answer: ['B', 'C'], options: [['选项甲', '选项乙', '选项丙', '选项丁'], ['选项甲', '选项乙', '选项丙', '选项丁']] },
  },
} satisfies Record<BankQuestionType, { rule: string; example: object }>

export function questionConversionPrompt(type: BankQuestionType): string {
  const label = BANK_QUESTION_TYPE_LABELS[type]
  const { rule, example } = presets[type]
  return `把下面的${label}和标准答案转成 JSON 数组。按原顺序，不新增或改写题目。去掉题干开头的题号，不输出题号字段。缺答案也保留原题，填 null，不猜测。原文有解析才填 explanation。
没有括号的作答空位用四个下划线 ____。括号内是作答空位时只保留空括号，例如 （____）写成（），(____) 写成 ()。其他括号和括号内的文字原样保留，不新增空位或改动普通空格。
${rule}
只输出合法 JSON，不加说明或代码围栏。

格式：
${JSON.stringify([{ type: label, ...example }])}`
}

export const CONVERSION_FIELDS = {
  type: '题型', material: '情景材料', question: '题干', options: '选项', answer: '标准答案', explanation: '解析',
} as const

export type ConversionField = keyof typeof CONVERSION_FIELDS
export type ConversionQuestion = Partial<Record<ConversionField, unknown>>

export interface ConversionRow {
  /** 原始导入字段，沿用 JSON 导入的单次规范化。 */
  question: ConversionQuestion
  normalized?: ConversionQuestion
}

export interface CompletionTrace {
  attempts: Array<{
    durationMs: number
    httpStatus?: number
    requestId?: string
    thinkingEnabled?: boolean
    reasoningEffort?: string
  }>
  responseModel?: string
  completionId?: string
  finishReason?: string
  promptTokens?: number
  completionTokens?: number
}

export interface ConversionDiagnostics {
  id: string
  pass?: 1 | 2
  startedAt: string
  durationMs: number
  model: string
  questionsChars: number
  answersChars: number
  systemChars: number
  userMessageChars: number
  temperature: number
  thinkingLevel: ThinkingLevel
  completion: CompletionTrace
  rowCount?: number
  errorCode?: ApiErrorCode
}

export interface ConversionOutput {
  output: string
  rows: ConversionRow[]
  diagnostics: ConversionDiagnostics
}

export const conversionFields = Object.keys(CONVERSION_FIELDS) as ConversionField[]
