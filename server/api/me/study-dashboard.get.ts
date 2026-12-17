import { getStudyDashboard } from '../../services/practice'
import { requireSession } from '../../services/session'
import { useDb } from '../../utils/db'
import { failFrom, ok } from '../../utils/respond'

export default defineEventHandler((event) => {
  try {
    const now = Date.now()
    const { name } = requireSession(event, now)
    return ok(event, getStudyDashboard(useDb(), name, now))
  } catch (error) {
    return failFrom(event, error)
  }
})
