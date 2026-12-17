import { listPapers } from '../../../services/papers'
import { requireSession } from '../../../services/session'
import { useDb } from '../../../utils/db'
import { failFrom, ok } from '../../../utils/respond'

export default defineEventHandler((event) => {
  try {
    requireSession(event, Date.now())
    return ok(event, listPapers(useDb(), true))
  } catch (error) { return failFrom(event, error) }
})
