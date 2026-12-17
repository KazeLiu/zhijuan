import type { CandidateAnswer, CandidateQuestion, QuestionResultDTO } from './question'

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
}

export interface PracticeFeedback {
  correct: boolean
  correctAnswer: QuestionResultDTO['correctAnswer']
  explanation: string
}

export interface PracticeGroupFeedback {
  correct: boolean
  parts: Array<PracticeFeedback | null>
}

export interface PracticeMistakeDTO extends Pick<QuestionResultDTO,
  'id' | 'type' | 'stem' | 'options' | 'scenario' | 'correctAnswer' | 'explanation'> {
  mistakeCount: number
  submittedAt: number
  userAnswer: CandidateAnswer
}
