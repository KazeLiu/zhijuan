import { readPaperTitle } from '../../../services/paper-sources'
import { readPaperLayout, writePaperLayout } from '../../../services/papers'
import { requireAdmin } from '../../../services/session'
import { useDb } from '../../../utils/db'
import { failFrom, ok } from '../../../utils/respond'
import { readJsonObject } from '../../../utils/validate'

export default defineEventHandler(async (event) => {
  try {
    requireAdmin(event, Date.now())
    const body = await readJsonObject(event)
    const layout = readPaperLayout(body.layout)
    writePaperLayout(useDb(), readPaperTitle(body.title), layout)
    return ok(event, layout)
  } catch (error) { return failFrom(event, error) }
})
