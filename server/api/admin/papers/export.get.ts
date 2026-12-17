import { PAPER_WORD_MIME } from '../../../../shared/types/paper'
import { readPaperTitle } from '../../../services/paper-sources'
import { buildPaperWord } from '../../../services/paper-word'
import { readPaper, readPaperLayout } from '../../../services/papers'
import { requireAdmin } from '../../../services/session'
import { useDb } from '../../../utils/db'
import { failFrom } from '../../../utils/respond'

const numeric = (value: unknown) => typeof value === 'string' && value.trim() ? Number(value) : undefined

export default defineEventHandler(async (event) => {
  try {
    requireAdmin(event, Date.now())
    const { title, ...settings } = getQuery(event)
    const paper = readPaper(useDb(), readPaperTitle(title))
    const layout = Object.keys(settings).length ? readPaperLayout({
      font: settings.font,
      fontSize: numeric(settings.fontSize),
      lineHeight: numeric(settings.lineHeight),
      questionGap: numeric(settings.questionGap),
      margin: numeric(settings.margin),
      boldAnswers: settings.boldAnswers === 'true' ? true : settings.boldAnswers === 'false' ? false : undefined,
    }) : paper.layout
    const buffer = await buildPaperWord(paper, layout)
    const stem = [...paper.title.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_')].slice(0, 100).join('').replace(/[. ]+$/gu, '') || '试卷'
    const fileName = encodeURIComponent(stem + '（含答案）.docx').replace(/['()*]/gu, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase())
    setResponseHeaders(event, {
      'Content-Type': PAPER_WORD_MIME,
      'Content-Disposition': `attachment; filename="paper.docx"; filename*=UTF-8''${fileName}`,
      'Cache-Control': 'no-store',
    })
    return send(event, buffer)
  } catch (error) { return failFrom(event, error) }
})
