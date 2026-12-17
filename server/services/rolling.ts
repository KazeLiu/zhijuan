import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { RollingAvailability, RollingConfig, RollingDTO, RollingRunDTO } from '../../shared/types/rolling'
import type { BankQuestionType } from '../../shared/types/question-bank'
import { MAX_INSTRUCTIONS_CHARS, MAX_TITLE_CHARS } from '../../shared/constants'
import { defaultRollingConfig, ROLLING_BLUEPRINT, ROLLING_PAPER_RULES } from '../../shared/utils/rolling'
import { findExam, insertExam, publishExamRow } from '../db/queries/exams'
import { applyBankQuestionsInTransaction, bankQuestionPool, readBankFilters, writeBankQuestionsInTransaction } from './question-bank'
import { comparePaperTitles, listOrderedPaperBankRecords, listPapers } from './papers'
import { selectRollingQuestions } from './rolling-paper'
import { buildPublishChecklist } from './exams'
import { ApiFailure } from '../utils/respond'
import { FieldErrors, isPlainObject, readExpectedVersion } from '../utils/validate'
import { withTransaction } from '../utils/db'
import { formatDateTime, parseTimeZone, startOfDayInZone, startOfNextDayInZone, zoneParts } from '../utils/time'

function readConfig(db: DatabaseSync): { config: RollingConfig; version: number } {
  const row = db.prepare('SELECT config_json, version FROM rolling_config WHERE id = 1').get() as { config_json: string; version: number } | undefined
  if (!row) return { config: defaultRollingConfig(), version: 0 }
  const config = JSON.parse(row.config_json) as RollingConfig
  config.usePaperList = config.usePaperList === true
  config.blueprint = { ...ROLLING_BLUEPRINT }
  config.filters = { mistakeTopN: config.filters.mistakeTopN }
  return { config, version: row.version }
}
interface RunRow { date_key: string; exam_id: string | null; source_paper_title: string | null; status: RollingRunDTO['status']; error_message: string; created_at: number }
function runDTO(row: RunRow): RollingRunDTO {
  return { date: row.date_key, examId: row.exam_id, sourcePaperTitle: row.source_paper_title,
    status: row.status, errorMessage: row.error_message, createdAt: row.created_at }
}
function timeOnDay(day: number, wall: string, zone: string): number {
  const parts = zoneParts(day, zone)
  const [hour, minute] = wall.split(':').map(Number)
  const naive = Date.UTC(parts.year, parts.month - 1, parts.day, hour!, minute!)
  const offset = (at: number) => {
    const p = zoneParts(at, zone)
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000
  }
  const first = naive - offset(naive)
  return naive - offset(first)
}
function dailyWindow(config: RollingConfig, now: number) {
  const day = startOfDayInZone(config.timeZone, now)
  const tomorrow = startOfNextDayInZone(config.timeZone, day)
  const startsAt = timeOnDay(day, config.startsAtTime, config.timeZone)
  const endsAt = timeOnDay(config.endsAtTime <= config.startsAtTime ? tomorrow : day, config.endsAtTime, config.timeZone)
  return { date: formatDateTime(day, config.timeZone).slice(0, 10), startsAt, endsAt, tomorrow }
}

function nextSourcePaper(db: DatabaseSync) {
  const papers = listPapers(db)
  const previous = db.prepare(`SELECT source_paper_title FROM rolling_runs
    WHERE status = 'succeeded' AND source_paper_title IS NOT NULL ORDER BY created_at DESC, date_key DESC LIMIT 1`).get()
  const lastTitle = previous?.source_paper_title
  const next = (typeof lastTitle === 'string' ? papers.find(({ title }) => comparePaperTitles(title, lastTitle) > 0) : undefined) ?? papers[0]
  const title = next?.title ?? null
  const items = title ? listOrderedPaperBankRecords(db, title) : []
  const issues: string[] = []
  if (!title) issues.push('试卷列表没有可轮转的来源试卷，请先归档题目')
  else if (items.some((item) => item.status !== 'active')) issues.push(`《${title}》含未启用的题目，请在题库调整后重试`)
  const required = {} as Record<BankQuestionType, number>
  const available = {} as Record<BankQuestionType, number>
  const missing = {} as Record<BankQuestionType, number>
  for (const { type, quantity, label, unit } of ROLLING_PAPER_RULES) {
    const group = items.filter((item) => item.type === type)
    const count = type === 'fill_blank' ? group.reduce((sum, item) => sum + item.answerDefinition.blanks.length, 0) : group.length
    required[type] = quantity
    available[type] = count
    missing[type] = Math.max(0, quantity - count)
    if (title && count !== quantity) issues.push(`《${title}》${label}为 ${count} ${unit}，固定题量要求 ${quantity} ${unit}`)
    if (title && type === 'scenario' && count === quantity && group[0]?.scenario?.questions.length !== 5) {
      issues.push(`《${title}》的情景题必须含 5 道子题`)
    }
  }
  return { items, sourcePaperTitle: title, required, available, missing, groupCount: items.length, issues }
}

function rollingAvailability(db: DatabaseSync, config: RollingConfig, version: number): RollingAvailability {
  if (config.usePaperList) {
    const { items: _, ...counts } = nextSourcePaper(db)
    return { examVersion: version, ...counts }
  }
  const { picked: _, ...counts } = selectRollingQuestions(bankQuestionPool(db, config.filters))
  return { examVersion: version, sourcePaperTitle: null, ...counts }
}

export function getRolling(db: DatabaseSync, now: number): RollingDTO {
  const { config, version } = readConfig(db)
  const window = dailyWindow(config, now)
  const rows = db.prepare('SELECT * FROM rolling_runs ORDER BY date_key DESC LIMIT 14').all() as unknown as RunRow[]
  const today = rows.find((row) => row.date_key === window.date)
  return { config, version, today: today ? runDTO(today) : null, recent: rows.map(runDTO),
    nextRunAt: !config.enabled ? null : !today && now < window.endsAt ? now : window.tomorrow,
    availability: rollingAvailability(db, config, version) }
}

function parseRollingConfig(body: Record<string, unknown>): RollingConfig {
  if (!isPlainObject(body.config) || !isPlainObject(body.config.filters)) throw new ApiFailure('VALIDATION_FAILED', '请提供完整滚动出题规则')
  const raw = body.config
  const errors = new FieldErrors()
  const title = errors.text(raw, 'title', '名称', { required: true, max: MAX_TITLE_CHARS - 13, trim: true })
  const instructions = errors.text(raw, 'instructions', '考试说明', { max: MAX_INSTRUCTIONS_CHARS }) ?? ''
  const answerRevealPolicy = errors.oneOf(raw, 'answerRevealPolicy', '答案公开策略', ['immediate', 'after_exam'] as const, true)
  if (typeof raw.enabled !== 'boolean') errors.add('enabled', '请选择启用或暂停')
  if (raw.usePaperList !== undefined && typeof raw.usePaperList !== 'boolean') errors.add('usePaperList', '请选择是否直接使用试卷列表')
  for (const field of ['startsAtTime', 'endsAtTime']) {
    if (typeof raw[field] !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(raw[field] as string)) errors.add(field, '请输入 HH:mm 格式的每日时间')
  }
  errors.throwIfAny()
  const filters = readBankFilters(raw.filters as Record<string, unknown>)
  return { enabled: raw.enabled as boolean, usePaperList: raw.usePaperList === true, title: title!, instructions,
    timeZone: parseTimeZone(raw.timeZone), startsAtTime: raw.startsAtTime as string, endsAtTime: raw.endsAtTime as string,
    blueprint: { ...ROLLING_BLUEPRINT }, filters, answerRevealPolicy: answerRevealPolicy! }
}

export function previewRolling(db: DatabaseSync, body: Record<string, unknown>) {
  const config = parseRollingConfig(body)
  return rollingAvailability(db, config, 0)
}

export function saveRolling(db: DatabaseSync, body: Record<string, unknown>, now: number): RollingDTO {
  const version = body.expectedVersion === 0 ? 0 : readExpectedVersion(body)
  const config = parseRollingConfig(body)
  withTransaction(db, () => {
    if (readConfig(db).version !== version) throw new ApiFailure('VERSION_CONFLICT', '滚动规则已被修改，请刷新后再保存')
    db.prepare(`INSERT INTO rolling_config(id, version, config_json, updated_at) VALUES (1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET version = excluded.version, config_json = excluded.config_json, updated_at = excluded.updated_at`)
      .run(version + 1, JSON.stringify(config), now)
  })
  // 保存只更新规则；后台巡守负责生成，已有场次不变。
  return getRolling(db, now)
}

export function generateRollingToday(db: DatabaseSync, now: number, retry = false): void {
  const { config, version } = readConfig(db)
  if (!config.enabled) {
    if (retry) throw new ApiFailure('VALIDATION_FAILED', '请先启用并保存滚动出题规则')
    return
  }
  const window = dailyWindow(config, now)
  const previous = db.prepare('SELECT * FROM rolling_runs WHERE date_key = ?').get(window.date) as RunRow | undefined
  if (previous?.status === 'succeeded' || (previous && !retry)) return
  if (now >= window.endsAt) {
    if (retry) throw new ApiFailure('VALIDATION_FAILED', '今天的开放时段已结束，下一次会在明天生成')
    return
  }
  let sourcePaperTitle: string | null = null
  try {
    for (const [instant, wall] of [[window.startsAt, config.startsAtTime], [window.endsAt, config.endsAtTime]] as const) {
      if (formatDateTime(instant, config.timeZone).slice(11, 16) !== wall) throw new ApiFailure('VALIDATION_FAILED', '当日设定时刻因夏令时切换不存在，请调整开放时间后重试')
    }
    if (window.endsAt <= window.startsAt) throw new ApiFailure('VALIDATION_FAILED', '截止时刻必须晚于开放时刻，请调整每日时间')
    withTransaction(db, () => {
      const source = config.usePaperList ? nextSourcePaper(db) : null
      sourcePaperTitle = source?.sourcePaperTitle ?? null
      if (source?.issues.length) throw new ApiFailure('QUESTION_SET_INVALID', source.issues.join('；'))
      const id = randomUUID()
      insertExam(db, id, { ...config, title: `${config.title} ${window.date}`, startsAt: window.startsAt, endsAt: window.endsAt }, now)
      const exam = findExam(db, id)!
      const prepared = source ? writeBankQuestionsInTransaction(db, exam, source.items, now)
        : applyBankQuestionsInTransaction(db, id, { mode: 'random', expectedVersion: exam.version, filters: config.filters }, now)
      const checks = buildPublishChecklist(db, prepared, now)
      if (checks.some((check) => !check.ok)) throw new ApiFailure('PUBLISH_PRECHECK_FAILED', checks.filter((check) => !check.ok).map((check) => check.message).join('；'))
      publishExamRow(db, id, now)
      db.prepare(`INSERT INTO rolling_runs(date_key, exam_id, config_version, status, created_at, source_paper_title) VALUES (?, ?, ?, 'succeeded', ?, ?)
        ON CONFLICT(date_key) DO UPDATE SET exam_id = excluded.exam_id, config_version = excluded.config_version,
          status = 'succeeded', error_message = '', created_at = excluded.created_at, source_paper_title = excluded.source_paper_title`)
        .run(window.date, id, version, now, sourcePaperTitle)
    })
  } catch (error) {
    if (!(error instanceof ApiFailure)) console.error('[rolling] 自动组卷失败', error)
    const message = error instanceof ApiFailure ? error.message : '自动组卷发生内部错误，请检查服务日志'
    withTransaction(db, () => {
      db.prepare(`INSERT INTO rolling_runs(date_key, config_version, status, error_message, created_at, source_paper_title) VALUES (?, ?, 'failed', ?, ?, ?)
        ON CONFLICT(date_key) DO UPDATE SET config_version = excluded.config_version, status = 'failed', error_message = excluded.error_message,
          created_at = excluded.created_at, source_paper_title = excluded.source_paper_title`)
        .run(window.date, version, message, now, sourcePaperTitle)
    })
    if (retry) throw error
  }
}
