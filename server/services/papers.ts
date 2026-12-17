import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { DEFAULT_PAPER_LAYOUT, PAPER_FONTS, PAPER_LAYOUT_LIMITS, type PaperDocument,
  type PaperLayout, type PaperListItem, type PaperQuestion, type PaperTextRun } from '../../shared/types/paper'
import { BANK_QUESTION_TYPE_LABELS, type BankQuestionInput, type BankQuestionType } from '../../shared/types/question-bank'
import { listPaperBankRecords } from '../db/queries/question-bank'
import { throwApi } from '../utils/respond'

const range = ({ min, max }: { min: number; max: number }) => z.number().min(min).max(max)
const layoutSchema = z.object({
  font: z.enum(PAPER_FONTS),
  fontSize: range(PAPER_LAYOUT_LIMITS.fontSize),
  lineHeight: range(PAPER_LAYOUT_LIMITS.lineHeight),
  questionGap: range(PAPER_LAYOUT_LIMITS.questionGap),
  margin: range(PAPER_LAYOUT_LIMITS.margin),
  boldAnswers: z.boolean(),
})

export function readPaperLayout(raw: unknown): PaperLayout {
  const result = layoutSchema.safeParse(raw)
  if (!result.success) throwApi('VALIDATION_FAILED', '排版参数超出范围，请检查字体、字号、行距和页边距')
  return result.data
}

const paperTitles = new Intl.Collator('zh-CN', { numeric: true })

export function comparePaperTitles(a: string, b: string): number {
  return paperTitles.compare(a, b) || (a < b ? -1 : Number(a > b))
}

export function listPapers(db: DatabaseSync, activeOnly = false): PaperListItem[] {
  const activeItems = activeOnly ? "JOIN question_bank_items b ON b.id = p.bank_item_id AND b.status = 'active'" : ''
  const papers = db.prepare(`SELECT p.title, COUNT(*) AS count FROM question_bank_paper_sources p ${activeItems} GROUP BY p.title`)
    .all() as unknown as PaperListItem[]
  return papers.sort((a, b) => comparePaperTitles(a.title, b.title))
}

export function writePaperLayout(db: DatabaseSync, title: string, layout: PaperLayout): void {
  const result = db.prepare(`INSERT INTO paper_print_layouts (title, layout_json)
    SELECT ?, ? WHERE EXISTS (SELECT 1 FROM question_bank_paper_sources WHERE title = ?)
    ON CONFLICT (title) DO UPDATE SET layout_json = excluded.layout_json`).run(title, JSON.stringify(layout), title)
  if (result.changes === 0) throwApi('NOT_FOUND', '这份来源试卷没有归档题目')
}

type PrintableQuestion = Pick<BankQuestionInput, 'type' | 'stem' | 'options' | 'answerDefinition'>
const PAPER_TYPE_ORDER: readonly BankQuestionType[] = ['fill_blank', 'true_false', 'single_choice', 'multiple_choice', 'scenario']
const plain = (text: string): PaperTextRun => ({ text })
const filled = (text: string): PaperTextRun => ({ text, answer: true })

function fillBlankStem(question: PrintableQuestion): PaperTextRun[] {
  const parts: PaperTextRun[] = []
  const answers = new Map(question.answerDefinition.blanks.map((blank) => [blank.id, blank.acceptedAnswers[0] ?? '']))
  let offset = 0
  for (const match of question.stem.matchAll(/\{\{\s*([^\s{}]+)\s*\}\}/gu)) {
    const id = match[1]!
    const value = answers.get(id) ?? (/^\d+$/u.test(id) ? answers.get('b' + id) : undefined)
    if (value === undefined) continue
    parts.push(plain(question.stem.slice(offset, match.index)), filled(value))
    offset = match.index! + match[0].length
  }
  parts.push(plain(question.stem.slice(offset)))
  return parts
}

function choiceStem(question: PrintableQuestion): PaperTextRun[] {
  const ids = question.answerDefinition.correctOptionIds
  const answer = question.type === 'true_false'
    ? ids[0] === 'true' ? '正确' : ids[0] === 'false' ? '错误' : ''
    : [...ids].sort().join('')
  if (!answer) return [plain(question.stem)]
  const slot = [...question.stem.matchAll(/（[\s_＿]*）|\([\s_＿]*\)|[_＿]{2,}/gu)].at(-1)
  if (!slot || slot.index === undefined) return [plain(question.stem + '（'), filled(answer), plain('）')]
  const [left, right] = slot[0].startsWith('(') ? ['(', ')'] : ['（', '）']
  return [plain(question.stem.slice(0, slot.index) + left), filled(answer),
    plain(right + question.stem.slice(slot.index + slot[0].length))]
}

function writeQuestion(question: PrintableQuestion, number: string): PaperQuestion {
  return {
    number,
    stem: question.type === 'fill_blank' ? fillBlankStem(question) : choiceStem(question),
    options: question.type === 'single_choice' || question.type === 'multiple_choice'
      ? question.options.map(({ id, text }) => `${id}. ${text}`) : [],
  }
}

export function readPaper(db: DatabaseSync, title: string): PaperDocument {
  const items = listOrderedPaperBankRecords(db, title)
  if (!items.length) throwApi('NOT_FOUND', '这份来源试卷没有归档题目')
  const saved = db.prepare('SELECT layout_json FROM paper_print_layouts WHERE title = ?').get(title) as { layout_json: string } | undefined
  return {
    title, layout: saved ? JSON.parse(saved.layout_json) as PaperLayout : { ...DEFAULT_PAPER_LAYOUT },
    items: items.map((item, index) => ({
      id: item.id, type: item.type, number: index + 1,
      sectionTitle: items[index - 1]?.type === item.type ? null : BANK_QUESTION_TYPE_LABELS[item.type],
      material: item.scenario?.material ?? null,
      questions: item.scenario
        ? item.scenario.questions.map((part, i) => writeQuestion(part, `（${i + 1}）`))
        : [writeQuestion(item, `${index + 1}. `)],
    })),
  }
}

export function listOrderedPaperBankRecords(db: DatabaseSync, title: string) {
  return listPaperBankRecords(db, title).sort((a, b) => PAPER_TYPE_ORDER.indexOf(a.type) - PAPER_TYPE_ORDER.indexOf(b.type))
}
