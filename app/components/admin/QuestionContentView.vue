<script setup lang="ts">
import type { QuestionContentInput } from '#shared/types'
const props = withDefaults(defineProps<{ question: QuestionContentInput; highlightCorrect?: boolean }>(), { highlightCorrect: false })
const correctOptionIds = computed(() => new Set(props.question.answerDefinition.correctOptionIds))
const correctAnswer = computed(() => {
  const { type, options, answerDefinition } = props.question
  if (type === 'true_false') return describeCorrectAnswer(type, options, answerDefinition.correctOptionIds, [])
  return options.filter((option) => correctOptionIds.value.has(option.id)).map((option) => option.id).join('') || '—'
})
</script>

<template>
  <div class="question-view">
    <div class="question-view__head zj-muted">{{ QUESTION_TYPE_LABELS[question.type] }}</div>
    <p class="question-view__stem">{{ formatQuestionStem(question.stem, question.type) }}</p>
    <ul v-if="question.type === 'single_choice' || question.type === 'multiple_choice'" class="question-view__options" role="list">
      <li v-for="option in question.options" :key="option.id" :class="{ 'is-correct': highlightCorrect && correctOptionIds.has(option.id) }">
        <span class="question-view__letter">{{ option.id }}</span>
        <span class="question-view__option-text">{{ option.text }}</span>
        <span v-if="highlightCorrect && correctOptionIds.has(option.id)" class="question-view__mark">正确项</span>
      </li>
    </ul>
    <div v-if="question.type === 'fill_blank'" class="question-view__answer">
      <strong>正确答案</strong>
      <ol v-if="question.answerDefinition.blanks.length" class="question-view__blanks" role="list">
        <li v-for="(blank, index) in question.answerDefinition.blanks" :key="blank.id">
          第 {{ index + 1 }} 空：{{ blank.acceptedAnswers.join(' / ') || '未设置答案' }}
        </li>
      </ol>
      <span v-else>：—</span>
    </div>
    <p v-else><strong>正确答案：</strong><span :class="question.type === 'true_false' ? { 'question-view__judgment': highlightCorrect } : 'question-view__letter'">{{ correctAnswer }}</span></p>
    <p v-if="question.explanation"><strong>解析：</strong>{{ question.explanation }}</p>
  </div>
</template>

<style scoped>
.question-view { display: grid; gap: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.question-view p { white-space: pre-wrap; margin: 0; }
.question-view__head { font-size: 13px; }
.question-view__stem { font-size: 16px; font-weight: 600; }
.question-view__options, .question-view__blanks { padding: 0; margin: 0; list-style: none; }
.question-view__options { display: grid; gap: 4px; }
.question-view__options li { display: flex; align-items: baseline; gap: 8px; padding: 4px 8px; border-radius: 4px; }
.question-view__options li.is-correct { background: var(--zj-primary-weak); }
.question-view__letter { font-family: var(--zj-mono); font-weight: 600; }
.question-view__judgment { padding: 2px 8px; border-radius: 4px; background: var(--zj-primary-weak); }
.question-view__letter, .question-view__mark { flex: none; }
.question-view__option-text { flex: 1; white-space: pre-wrap; }
.question-view__mark { font-size: 12px; color: var(--el-color-primary-dark-2); }
.question-view__blanks { margin-top: 4px; }
.question-view__blanks li { white-space: pre-wrap; }
</style>
