import { DEFAULT_PAGE_SIZE } from '../../../shared/constants'
import { QUESTION_TYPES } from '../../../shared/types/question'
import { useDb } from '../../utils/db'
import { failFrom, ok } from '../../utils/respond'
import { FieldErrors, paginate, parseBooleanQuery, parsePageValue } from '../../utils/validate'
import { requireSession } from '../../services/session'
import { listExamMistakeFilters, listMyMistakes } from '../../db/queries/mistakes'
import { listPracticeMistakePapers, listPracticeMistakes } from '../../db/queries/practice-mistakes'
import { readPaperTitle } from '../../services/paper-sources'
import { comparePaperTitles } from '../../services/papers'

/** 个人错题集（§8.3 5）：姓名只认会话，答案未公开的场次在 SQL 里就被排除，不泄露题目与数量 */
export default defineEventHandler((event) => {
  try {
    const now = Date.now()
    const session = requireSession(event, now)
    const query = getQuery(event)
    const errors = new FieldErrors()
    const keyword = errors.text(query, 'query', '关键词', { max: 200, trim: true })
    const type = errors.oneOf(query, 'type', '题型', QUESTION_TYPES)
    const source = errors.oneOf(query, 'source', '来源', ['exam', 'practice'] as const)
    const examId = errors.text(query, 'examId', '考试场次', { max: 128, trim: true })
    errors.throwIfAny()
    const page = parsePageValue(query.page)
    const activeOnly = parseBooleanQuery(query.activeOnly, '仅看未清零')
    const filters = {
      nameKey: session.name,
      query: keyword,
      type,
      paperTitle: query.paperTitle === undefined ? undefined : readPaperTitle(query.paperTitle),
      activeOnly,
      limit: DEFAULT_PAGE_SIZE,
      offset: (page - 1) * DEFAULT_PAGE_SIZE,
    }
    const db = useDb()
    if (source === 'practice') {
      const { rows, total } = listPracticeMistakes(db, filters)
      const papers = listPracticeMistakePapers(db, session.name).sort(comparePaperTitles)
      return ok(event, { ...paginate(rows, page, total), filters: { exams: [], papers } })
    }
    const { rows, total } = listMyMistakes(db, { ...filters, examId, now })
    const choices = listExamMistakeFilters(db, session.name, now)
    choices.papers.sort(comparePaperTitles)
    return ok(event, { ...paginate(rows, page, total), filters: choices })
  } catch (error) {
    return failFrom(event, error)
  }
})
