import { DEFAULT_EXAM_TIME_ZONE } from '../constants'
import type { RollingConfig } from '../types/rolling'
import type { BlueprintDTO } from '../types/exam'

export const ROLLING_PAPER_RULES = [
  { type: 'fill_blank', label: '填空题', quantity: 30, unit: '空', unitScore: 1, totalScore: 30 },
  { type: 'true_false', label: '判断题', quantity: 20, unit: '道', unitScore: 1, totalScore: 20 },
  { type: 'single_choice', label: '单选题', quantity: 10, unit: '道', unitScore: 2, totalScore: 20 },
  { type: 'multiple_choice', label: '多选题', quantity: 5, unit: '道', unitScore: 3, totalScore: 15 },
  { type: 'scenario', label: '情景题', quantity: 1, unit: '组', unitScore: 3, totalScore: 15 },
] as const

export const ROLLING_BLUEPRINT: BlueprintDTO = {
  singleChoice: 10, multipleChoice: 5, trueFalse: 20, fillBlank: 0, scenario: 1,
  difficulty: 'normal', extraPrompt: '', scoring: 'rolling_fixed',
}

export function defaultRollingConfig(): RollingConfig {
  return { enabled: false, usePaperList: false, title: '每日测试', instructions: '', timeZone: DEFAULT_EXAM_TIME_ZONE,
    startsAtTime: '00:00', endsAtTime: '00:00',
    blueprint: { ...ROLLING_BLUEPRINT },
    filters: {}, answerRevealPolicy: 'immediate' }
}
