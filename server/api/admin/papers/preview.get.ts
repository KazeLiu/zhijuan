import { readPaperTitle } from '../../../services/paper-sources'
import { readPaper } from '../../../services/papers'
import { requireAdmin } from '../../../services/session'
import { useDb } from '../../../utils/db'
import { failFrom, ok } from '../../../utils/respond'

export default defineEventHandler((event) => {
  try {
    requireAdmin(event, Date.now())
    setResponseHeader(event, 'Cache-Control', 'no-store')
    return ok(event, readPaper(useDb(), readPaperTitle(getQuery(event).title)))
  } catch (error) { return failFrom(event, error) }
})
