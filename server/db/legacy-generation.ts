/** 仅供历史迁移 011 读取旧生成任务，运行时不再提供 AI 功能。 */
import type { MarkedSourceRules } from '../../shared/types/question-bank'
export interface SourceSegment { id: number; fileName: string; locator: string; text: string; fileId: string; offset: number }
export interface GenerationSource {
  id?: string
  title: string
  knowledgePoint: string
  sourceGroup: string
  segments: SourceSegment[]
  markedRules?: MarkedSourceRules
  completed: boolean
  generatedCount: number
  createdCount: number
}
export interface BankGenerationPlan { sources: GenerationSource[] }
