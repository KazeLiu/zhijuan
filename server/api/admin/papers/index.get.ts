import { listPapers } from '../../../services/papers'
import { requireAdmin } from '../../../services/session'
import { useDb } from '../../../utils/db'
import { failFrom, ok } from '../../../utils/respond'

export default defineEventHandler((event) => {
  try {
    requireAdmin(event, Date.now())
    return ok(event, listPapers(useDb()))
  } catch (error) { return failFrom(event, error) }
})
