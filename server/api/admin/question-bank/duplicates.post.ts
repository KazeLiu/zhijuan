import { useDb } from '../../../utils/db'
import { failFrom, ok } from '../../../utils/respond'
import { readJsonObject } from '../../../utils/validate'
import { requireAdmin } from '../../../services/session'
import { deleteBankDuplicates } from '../../../services/bank-duplicates'

export default defineEventHandler(async (event) => {
  try {
    requireAdmin(event, Date.now())
    return ok(event, { deletedCount: deleteBankDuplicates(useDb(), await readJsonObject(event)) })
  } catch (error) { return failFrom(event, error) }
})
