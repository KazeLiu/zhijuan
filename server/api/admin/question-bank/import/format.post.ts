import { failFrom, ok } from '../../../../utils/respond'
import { requireAdmin } from '../../../../services/session'
import { readJsonObject } from '../../../../utils/validate'
import { parseQuestionJson } from '../../../../services/question-json'

export default defineEventHandler(async (event) => {
  try {
    requireAdmin(event, Date.now())
    const rows = parseQuestionJson((await readJsonObject(event)).text)
    return ok(event, { text: JSON.stringify(rows, null, 2), total: rows.length })
  } catch (error) { return failFrom(event, error) }
})
