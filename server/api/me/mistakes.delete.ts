import { dismissExamMistakes } from '../../db/queries/mistakes'
import { deletePracticeMistakes } from '../../db/queries/practice-mistakes'
import { requireSession } from '../../services/session'
import { useDb, withTransaction } from '../../utils/db'
import { failFrom, ok, throwApi } from '../../utils/respond'
import { FieldErrors, isPlainObject, readJsonObject } from '../../utils/validate'

export default defineEventHandler(async (event) => {
  try {
    const now = Date.now()
    const { name } = requireSession(event, now)
    const body = await readJsonObject(event)
    const items = body.items === undefined ? [body] : body.items
    if (!Array.isArray(items) || !items.length) throwApi('VALIDATION_FAILED', '请选择要删除的错题')
    const examItems: Array<{ attemptId: string; id: string }> = []
    const practiceIds: string[] = []
    for (const item of items) {
      if (!isPlainObject(item)) throwApi('VALIDATION_FAILED', '错题记录格式不正确')
      const errors = new FieldErrors()
      const id = errors.text(item, 'id', '题目 ID', { max: 128, required: true })
      const attemptId = errors.text(item, 'attemptId', '答卷 ID', { max: 128, required: item.attemptId !== undefined })
      errors.throwIfAny()
      if (attemptId) examItems.push({ id: id!, attemptId })
      else practiceIds.push(id!)
    }
    if (examItems.length && practiceIds.length) throwApi('VALIDATION_FAILED', '请分别删除考试错题和刷题错题')
    const db = useDb()
    const deletedCount = withTransaction(db, () => examItems.length
      ? dismissExamMistakes(db, name, now, examItems)
      : deletePracticeMistakes(db, name, practiceIds))
    return ok(event, { ok: true, deletedCount })
  } catch (error) {
    return failFrom(event, error)
  }
})
