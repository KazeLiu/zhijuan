import type { BankQuestionType } from './question-bank'

export const PAPER_WORD_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export const PAPER_FONTS = ['宋体', '微软雅黑', '等线', '黑体'] as const
export type PaperFont = typeof PAPER_FONTS[number]
export const PAPER_LAYOUT_LIMITS = {
  fontSize: { min: 9, max: 18, step: 0.5 },
  lineHeight: { min: 1, max: 2, step: 0.1 },
  questionGap: { min: 0, max: 12, step: 1 },
  margin: { min: 8, max: 25, step: 1 },
} as const

export interface PaperLayout {
  font: PaperFont
  fontSize: number
  lineHeight: number
  questionGap: number
  margin: number
  boldAnswers: boolean
}

export const DEFAULT_PAPER_LAYOUT: Readonly<PaperLayout> = {
  font: '宋体', fontSize: 11, lineHeight: 1.2, questionGap: 4, margin: 12, boldAnswers: true,
}

export interface PaperListItem {
  title: string
  count: number
}

export interface PaperTextRun {
  text: string
  answer?: true
}

export interface PaperQuestion {
  number: string
  stem: PaperTextRun[]
  options: string[]
}

export interface PaperDocument {
  title: string
  layout: PaperLayout
  items: Array<{
    id: string
    type: BankQuestionType
    number: number
    sectionTitle: string | null
    material: string | null
    questions: PaperQuestion[]
  }>
}
