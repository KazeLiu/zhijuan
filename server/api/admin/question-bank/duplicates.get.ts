import { useDb } from '../../../utils/db'
import { failFrom, ok } from '../../../utils/respond'
import { requireAdmin } from '../../../services/session'
import { scanBankDuplicates } from '../../../services/bank-duplicates'

export default defineEventHandler((event) => {
  try {
    requireAdmin(event, Date.now())
    return ok(event, scanBankDuplicates(useDb()))
  } catch (error) { return failFrom(event, error) }
})
