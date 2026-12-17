import { PAPER_SOURCE_BATCH_LIMIT } from '../../../../shared/types/question-bank'
import { requestChatCompletion } from '../../../ai/client'
import { addPaperSources, matchPaperSources, readPaperTitle } from '../../../services/paper-sources'
import { requireAdmin } from '../../../services/session'
import { readModelConfig } from '../../../services/settings'
import { useDb } from '../../../utils/db'
import { failFrom, ok, throwApi } from '../../../utils/respond'
import { readJsonObject } from '../../../utils/validate'

let matching = false
const prompt = `把原始试卷整理成 JSON 数组，保持原顺序与原文，不新增、不合并题目、不猜答案。不需要题号、题型或答案。
普通题格式：{"question":"完整题干，不带题号","options":["选项文字，不带字母前缀"]}。判断和填空的 options 填 []；没有括号的空位用 ____，作答用的空括号保持空括号。
有材料和子题的，整组保留：{"material":"完整材料","question":["第一道子题的完整题干"],"options":[["第一道子题的选项"]]}。材料与题干原有文字和标点照抄。
只输出 JSON，不要说明或代码围栏。`

export default defineEventHandler(async (event) => {
  try {
    requireAdmin(event, Date.now())
    const body = await readJsonObject(event)
    const title = readPaperTitle(body.title)
    const db = useDb()
    if ('items' in body) return ok(event, { added: addPaperSources(db, title, body.items) })
    if (typeof body.questions !== 'string' || !body.questions.trim() || body.questions.length > PAPER_SOURCE_BATCH_LIMIT) {
      throwApi('VALIDATION_FAILED', '每批最多 12,000 字；长卷请按完整题目分批，情景材料和子题一起粘贴')
    }
    if (matching) throwApi('JOB_BUSY', '另一份试卷正在匹配，请稍后再试')
    const { config, missing } = readModelConfig(db)
    if (!config) throwApi('MODEL_NOT_CONFIGURED', '请先在「模型设置」保存接口地址和模型 ID', { missing })
    matching = true
    try {
      const result = await requestChatCompletion(config, [{ role: 'system', content: prompt }, { role: 'user', content: body.questions }],
        { temperature: 0.1 })
      return ok(event, { rows: matchPaperSources(db, result) })
    } finally { matching = false }
  } catch (error) { return failFrom(event, error) }
})
