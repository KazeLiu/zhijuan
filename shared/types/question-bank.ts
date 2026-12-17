import type { EpochMs, Paginated } from './common'
import { QUESTION_TYPES, QUESTION_TYPE_LABELS, type AnswerDefinition, type Difficulty, type QuestionOption, type QuestionType } from './question'

export const BANK_QUESTION_TYPES = [...QUESTION_TYPES, 'scenario'] as const
export type BankQuestionType = typeof BANK_QUESTION_TYPES[number]
export const BANK_QUESTION_TYPE_LABELS = { ...QUESTION_TYPE_LABELS, scenario: '情景题' }
export interface ScenarioContent {
  material: string
  questions: QuestionContentInput[]
}

export type BankStatus = 'active' | 'disabled'
export const BANK_STATUS_LABELS: Record<BankStatus, string> = {
  active: '已启用', disabled: '已停用',
}

export interface BankSourceRef {
  libraryFileId: string
  locator: string
  quote: string
}

/** 两种编辑器实际共享的题目内容，不含不同作用域的资料引用。 */
export interface QuestionContentInput {
  type: QuestionType
  stem: string
  options: QuestionOption[]
  answerDefinition: AnswerDefinition
  explanation: string
}

export interface BankQuestionInput extends Omit<QuestionContentInput, 'type'> {
  type: BankQuestionType
  scenario?: ScenarioContent | null
  /** 同一原始来源的所有题目使用同名分组；省略时为独立题。 */
  sourceGroup?: string
  knowledgePoint: string
  difficulty: Difficulty
  sourceRefs: BankSourceRef[]
}

export interface BankMistakeStats {
  /** 各场可比题目的已交卷人次，包含未作答；同一人参加不同场次分别计入。 */
  sampleSize: number
  correctCount: number
  partialCount: number
  zeroCount: number
  errorCount: number
  /** 未作答且最终零分的人次；人工给满分或部分分时计入对应得分类别。 */
  unansweredCount: number
  errorRate: number | null
  /** 是否有未满分的交卷记录，保留原字段名供列表筛选和组卷使用。 */
  isErrorProne: boolean
}

export interface BankItemSummary {
  id: string
  version: number
  paperSources: string[]
  status: BankStatus
  type: BankQuestionType
  scenarioQuestionCount: number
  stem: string
  sourceGroup: string
  sourceGroupKey: string
  knowledgePoint: string
  difficulty: Difficulty
  sources: Array<{ libraryFileId: string; originalName: string }>
  createdAt: EpochMs
  updatedAt: EpochMs
  mistakeStats: BankMistakeStats
}

export interface BankItemDTO extends BankItemSummary, Omit<BankQuestionInput, 'sourceGroup'> {
  originExamId: string | null
  originQuestionId: string | null
}

export interface BankFilters {
  knowledgePoints?: string[]
  libraryFileIds?: string[]
  difficulty?: Difficulty
  /** 限定为当前筛选范围内、按错误率排名的前 N 道错题；省略时使用普通题库。 */
  mistakeTopN?: number
}

export interface BankListQuery extends BankFilters {
  page: number
  pageSize: number
  query?: string
  paperSource?: string
  type?: BankQuestionType
  status?: BankStatus
  /** 仅显示有错误记录的题目。 */
  errorProneOnly?: boolean
}
export type BankListDTO = Paginated<BankItemSummary>

export interface PaperSourceMatch {
  label: string
  search: string
  stemKey: string
  matchKey: string
  candidates: Array<{ id: string; version: number; type: BankQuestionType; stem: string }>
  exact: boolean
}

export const PAPER_SOURCE_BATCH_LIMIT = 12_000

export interface BankDuplicateGroup {
  revision: string
  kind: 'exact' | 'suspected' | 'answer_conflict'
  items: Array<{
    id: string
    status: BankStatus
    createdAt: EpochMs
    examCount: number
    recommendedDelete: boolean
    question: QuestionContentInput | ScenarioContent
  }>
}

export interface BankAvailabilityDTO {
  examVersion: number
  required: Record<BankQuestionType, number>
  available: Record<BankQuestionType, number>
  missing: Record<BankQuestionType, number>
  groupCount: number
  /** 滚动试卷还需满足整题凑空、情景子题数等组合约束。 */
  issues?: string[]
}

export interface BankFileGenerationRequest {
  mode?: 'files'
  libraryFileIds: string[]
  documentMode?: 'standard' | 'marked'
  difficulty: Difficulty
  extraPrompt: string
}

/** 标记资料的结构快照；父级 ★ 向下继承，填空位置仅取本节 <>。 */
export interface MarkedSourceRules {
  sections: Array<{ context: string[]; text: string; memorize: boolean }>
}

export interface BankMarkedPreviewDTO {
  sources: Array<{ title: string; fileName: string; knowledgePoint: string; rules: MarkedSourceRules; blankQuestionCount: number }>
  ignored: Array<{ fileName: string; locators: string[]; reason: string }>
}

export type BankSupplementQuantity =
  | { mode: 'auto'; total: number }
  | { mode: 'by_type'; counts: Record<QuestionType, number> }

export interface BankSupplementRequest {
  mode: 'supplement'
  sourceIds: string[]
  quantity: BankSupplementQuantity
  difficulty: Difficulty
  extraPrompt: string
}

export type BankGenerationRequest = BankFileGenerationRequest | BankSupplementRequest

export interface DocumentBankGenerationRequest {
  libraryFileId: string
  /** 省略时按全文生成；指定时只补充相应题量。 */
  quantity?: BankSupplementQuantity
}

export interface BankGenerationSourceSummary {
  id: string
  title: string
  knowledgePoint: string
  fileName: string
  locators: string[]
  questionCount: number
  documentMode?: 'marked'
}

export interface BankGenerationConflict {
  itemId: string
  sourceTitle: string
  type: QuestionType
  stem: string
  existingAnswer: AnswerDefinition
  generatedAnswer: AnswerDefinition
}

/** 未解决问题：请求错误带序号与次数，任务级错误使用 null 并在 message 中说明阶段。 */
export interface BankGenerationIssue {
  sourceTitle: string
  /** 来源内的第几个请求（1 基）；任务级错误为 null。 */
  requestIndex: number | null
  attempts: number | null
  message: string
}

export interface BankGenerationJobDTO {
  id: string
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  input: BankGenerationRequest
  stage: 'analysis' | 'generation'
  /** 已处理（成功 + 失败）的请求数 */
  progressDone: number
  progressTotal: number
  generatedCount: number
  createdCount: number
  duplicateCount: number
  requestedCount: number | null
  conflicts: BankGenerationConflict[]
  sources: Array<{
    id: string | null
    title: string
    knowledgePoint: string
    fileName: string
    locators: string[]
    /** 该来源的请求全部处理完（含失败），不再有待处理请求 */
    completed: boolean
    failedCount: number
    generatedCount: number
    createdCount: number
    requestedCount: number | null
    shortfallReason: string
    markedRules?: MarkedSourceRules
  }>
  ignored: Array<{ fileName: string; locators: string[]; reason: string }>
  /** 重试耗尽仍失败的请求，成功后移除；任务可 failed 但仍有部分成功结果 */
  issues: BankGenerationIssue[]
  errorMessage: string
  createdAt: EpochMs
}

export type BankApplyRequest =
  | { expectedVersion: number; mode: 'random'; filters: BankFilters }
  | { expectedVersion: number; mode: 'manual'; items: Array<{ itemId: string; expectedVersion: number }> }

export interface QuestionsToBankRequest {
  expectedExamVersion: number
  items: Array<{ questionId: string; knowledgePoint: string; difficulty: Difficulty }>
}

export interface BankImportResult {
  total: number
  readyCount: number
  importedCount: number
  duplicateCount: number
  errorCount: number
  committed: boolean
  items: Array<{ index: number; type: string; question: string; status: 'ready' | 'duplicate' | 'error'; message: string }>
  issues: Array<{ index: number; subIndex?: number; field: string; code: string; message: string }>
}
