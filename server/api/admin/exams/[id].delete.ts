import { useDb } from '../../../utils/db'
import { failFrom, ok } from '../../../utils/respond'
import { readParam } from '../../../utils/params'
import { requireAdmin } from '../../../services/session'
import { deleteExam } from '../../../services/exams'

/** 无进行中答卷和出题任务时删除场次、答卷与相关记录，保留资料库原件。 */
export default defineEventHandler(async (event) => {
  try {
    const now = Date.now()
    requireAdmin(event, now)
    const examId = readParam(event, 'id')
    const db = useDb()
    await deleteExam(db, examId, now)
    return ok(event, { ok: true })
  } catch (error) {
    return failFrom(event, error)
  }
})
