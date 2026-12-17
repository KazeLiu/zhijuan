import type { BankFilters, BankQuestionInput, QuestionContentInput, QuestionType, ScenarioContent } from '#shared/types'

/** 选项 ID 按 A、B、C…… 顺序分配，服务端要求与下标严格对应（最多 26 个）。 */
export function optionId(index: number): string {
  return String.fromCharCode(65 + index)
}

export function newQuestionContent(type: QuestionType = 'single_choice'): QuestionContentInput {
  return {
    type,
    stem: '',
    explanation: '',
    options: type === 'fill_blank' ? [] : type === 'true_false'
      ? [{ id: 'true', text: '正确' }, { id: 'false', text: '错误' }]
      : [0, 1, 2, 3].map((index) => ({ id: optionId(index), text: '' })),
    answerDefinition: {
      correctOptionIds: [],
      blanks: type === 'fill_blank' ? [{ id: 'b1', acceptedAnswers: [''], caseSensitive: false }] : [],
    },
  }
}

export function newScenarioContent(): ScenarioContent {
  return { material: '', questions: [newQuestionContent('single_choice')] }
}

/** 题库编辑表单初值；情景题的内容放在 scenario 里，其余字段留空。 */
export function newBankQuestionInput(type: BankQuestionInput['type'] = 'single_choice'): BankQuestionInput {
  const content = type === 'scenario'
    ? {
        type: 'scenario' as const,
        stem: '',
        options: [],
        answerDefinition: { correctOptionIds: [], blanks: [] },
        explanation: '',
        scenario: newScenarioContent(),
      }
    : { ...newQuestionContent(type), scenario: null }
  return { ...content, knowledgePoint: '', difficulty: 'normal', sourceRefs: [] }
}

/** 题库列表/组卷只剩错题排名范围这一个筛选条件。 */
export function bankFilterQuery(filters: BankFilters) {
  return { mistakeTopN: filters.mistakeTopN }
}
