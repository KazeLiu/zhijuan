import type { CandidateAnswer, CandidateQuestion, QuestionResultDTO } from './question'
import type { BankQuestionType } from './question-bank'

export interface PracticeItemRef {
  id: string
  expectedVersion: number
  count: number
}

export interface PracticeQueue {
  items: PracticeItemRef[]
}

export interface PracticeQuestionGroup {
  questions: Array<CandidateQuestion & { shownAnswer?: CandidateAnswer }>
  mistakeCount?: number
}

export interface PracticeFeedback {
  correct: boolean
  correctAnswer: QuestionResultDTO['correctAnswer']
  explanation: string
}

export interface PracticeGroupFeedback {
  correct: boolean
  parts: Array<PracticeFeedback | null>
  remainingMistakeCount?: number
}

export interface PaperScoreSummary {
  paperTitle: string
  scoreUnits: number
  maxScoreUnits: number
  passed: boolean
  correctCount: number
  totalCount: number
  elapsedSeconds: number
  scoringMode: 'standard' | 'proportional'
  saved: boolean
  bestScoreUnits: number | null
}

export interface PracticePaperSubmitResult {
  results: Array<PracticeGroupFeedback | null>
  score: PaperScoreSummary | null
}

export interface PaperPracticeRecordDTO {
  id: string
  nameKey: string
  paperTitle: string
  scoreUnits: number
  maxScoreUnits: number
  passed: boolean
  correctCount: number
  totalCount: number
  elapsedSeconds: number
  submittedAt: number
}

export interface StudyPaperProgressDTO {
  title: string
  questionCount: number
  activeMistakeCount: number
  bestScoreUnits: number | null
  latestScoreUnits: number | null
  lastPracticedAt: number | null
  practiceCount: number
  passed: boolean
}

export interface StudyDashboardDTO {
  totalPapers: number
  passedPapers: number
  totalActiveMistakes: number
  mistakesByType: Record<BankQuestionType, number>
  papers: StudyPaperProgressDTO[]
  recentPractices: Array<Omit<PaperPracticeRecordDTO, 'nameKey'>>
}

export interface PracticeMistakeDTO extends Pick<QuestionResultDTO,
  'id' | 'type' | 'stem' | 'options' | 'scenario' | 'correctAnswer' | 'explanation'> {
  mistakeCount: number
  submittedAt: number
  userAnswer: CandidateAnswer
}
