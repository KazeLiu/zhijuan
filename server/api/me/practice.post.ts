import {
  checkPracticeAnswer,
  checkPracticeGroup,
  checkPracticePaper,
  countPracticeItems,
  readPracticePaperQuestions,
  readPracticeQuestionForUser,
  startPractice,
  submitPracticePaper,
} from '../../services/practice'
import { requireSession } from '../../services/session'
import { useDb } from '../../utils/db'
import { failFrom, ok, throwApi } from '../../utils/respond'
import { readJsonObject } from '../../utils/validate'

export default defineEventHandler(async (event) => {
  try {
    const now = Date.now()
    const { name } = requireSession(event, now)
    const body = await readJsonObject(event)
    const db = useDb()
    if (body.action === 'count') return ok(event, countPracticeItems(db, name, body, now))
    if (body.action === 'start') return ok(event, startPractice(db, name, body, now))
    if (body.action === 'question') return ok(event, readPracticeQuestionForUser(db, name, body, now))
    if (body.action === 'questions-paper') return ok(event, readPracticePaperQuestions(db, body, name, now))
    if (body.action === 'answer') return ok(event, checkPracticeAnswer(db, name, body, now))
    if (body.action === 'answer-group') return ok(event, checkPracticeGroup(db, name, body, now))
    if (body.action === 'answer-paper') return ok(event, checkPracticePaper(db, name, body, now))
    if (body.action === 'submit-paper') return ok(event, submitPracticePaper(db, name, body, now))
    return throwApi('VALIDATION_FAILED', '未知的刷题操作')
  } catch (error) { return failFrom(event, error) }
})
