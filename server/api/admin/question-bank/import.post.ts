import { useDb } from '../../../utils/db'
import { failFrom, ok } from '../../../utils/respond'
import { requireAdmin } from '../../../services/session'
import { readJsonObject } from '../../../utils/validate'
import { importBankJson } from '../../../services/bank-import'

export default defineEventHandler(async (event) => {
  try {
    const now = Date.now()
    requireAdmin(event, now)
    return ok(event, importBankJson(useDb(), await readJsonObject(event), now))
  } catch (error) { return failFrom(event, error) }
})
