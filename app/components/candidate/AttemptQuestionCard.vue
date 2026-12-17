<script setup lang="ts">
/**
 * 单题卡片（设计 §6.2、契约 §10.2）：
 * 选项单击只选中不跳题；切题由上一题/下一题或题号面板完成。
 */
import type { BlankDefinition, CandidateAnswer, CandidateQuestion } from '#shared/types'
import { MAX_BLANK_ANSWER_CHARS } from '#shared/constants'
import { Check, Close } from '@element-plus/icons-vue'

interface Props {
  question: CandidateQuestion
  index: number
  total: number
  modelValue: CandidateAnswer | null
  disabled?: boolean
  practice?: boolean
  grouped?: boolean
  readOnly?: boolean
  reviewed?: boolean
  paper?: boolean
  hintAnswer?: CandidateAnswer
  gradedBlanks?: BlankDefinition[]
}

const props = withDefaults(defineProps<Props>(), { disabled: false, practice: false })
const emit = defineEmits<{
  'update:modelValue': [answer: CandidateAnswer]
  change: [questionId: string, answer: CandidateAnswer]
}>()

const typeLabel = computed(() => (props.question.type ? QUESTION_TYPE_LABELS[props.question.type] : ''))
const paperNumber = computed(() => props.grouped && props.question.scenario
  ? `（${props.question.scenario.index}）`
  : `${props.index + 1}.`)
const paperStem = computed(() => {
  const blanks = new Set(props.question.blanks.map(({ id }) => id))
  const parts = props.question.stem.split(/(\{\{\s*b\d+\s*\}\})/u).map((text) => {
    const id = text.match(/^\{\{\s*(b\d+)\s*\}\}$/u)?.[1]
    return { text, id: id && blanks.delete(id) ? id : undefined }
  })
  for (const id of blanks) parts.push({ text: '', id })
  return parts
})
const selectedIds = computed<string[]>(() => {
  const value = props.modelValue
  if (!value || value.type === 'fill_blank') return []
  return value.selectedOptionIds
})
const hoveredHint = ref('')
const focusedBlank = ref('')
const hintOptionIds = computed(() => props.hintAnswer?.type === 'fill_blank' ? [] : props.hintAnswer?.selectedOptionIds ?? [])
const blankResults = computed(() => Object.fromEntries(props.gradedBlanks?.map(({ id, acceptedAnswers }) => [id, acceptedAnswers]) ?? []))
const optionsList = ref<HTMLUListElement | null>(null)
const paperFourChoices = computed(() => props.paper && props.question.options.length === 4)

watch([optionsList, paperFourChoices, () => props.question.options], ([list, enabled], _previous, onCleanup) => {
  if (!list || !enabled) return
  let lastWidth = 0
  let frame = 0
  const observer = new ResizeObserver(([entry]) => {
    const width = entry?.contentRect.width
    if (!width || width === lastWidth) return
    lastWidth = width
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      // 始终用四列宽度判断，避免切到两列后又误以为四列放得下。
      list.removeAttribute('data-two-rows')
      const labels = list.querySelectorAll<HTMLElement>('.q-option__text')
      const needsTwoRows = Array.from(labels).some((label) => {
        const lineHeight = Number.parseFloat(getComputedStyle(label).lineHeight)
        return label.scrollHeight > lineHeight + 1 || label.scrollWidth > label.clientWidth
      })
      list.toggleAttribute('data-two-rows', needsTwoRows)
    })
  })
  observer.observe(list)
  onCleanup(() => { observer.disconnect(); cancelAnimationFrame(frame) })
}, { flush: 'post' })

function hoverHint(id: string, event: PointerEvent): void {
  if (props.hintAnswer && event.pointerType === 'mouse') hoveredHint.value = id
}

function blankHint(id: string): string {
  if (!props.disabled && (hoveredHint.value === id || focusedBlank.value === id) && props.hintAnswer?.type === 'fill_blank') {
    return props.hintAnswer.values[id] ?? ''
  }
  return ''
}

function emitAnswer(answer: CandidateAnswer): void {
  emit('update:modelValue', answer)
  emit('change', props.question.id, answer)
}

function optionSelected(optionId: string): boolean {
  return selectedIds.value.includes(optionId)
}

function toggleOption(optionId: string): void {
  if (props.disabled || props.readOnly) return
  if (props.question.type === 'multiple_choice') {
    const next = optionSelected(optionId)
      ? selectedIds.value.filter((id) => id !== optionId)
      : [...selectedIds.value, optionId]
    next.sort()
    emitAnswer({ type: 'multiple_choice', selectedOptionIds: next })
    return
  }
  if (props.question.type === 'true_false') {
    emitAnswer({ type: 'true_false', selectedOptionIds: [optionId] })
    return
  }
  emitAnswer({ type: 'single_choice', selectedOptionIds: [optionId] })
}

function blankValue(blankId: string): string {
  const value = props.modelValue
  if (!value || value.type !== 'fill_blank') return ''
  return value.values[blankId] ?? ''
}

function updateBlank(blankId: string, next: string): void {
  if (props.disabled || props.readOnly) return
  const values: Record<string, string> = {}
  if (props.modelValue?.type === 'fill_blank') {
    Object.assign(values, props.modelValue.values)
  }
  values[blankId] = next
  emitAnswer({ type: 'fill_blank', values })
}

function updateInlineBlank(blankId: string, event: Event) {
  if (event instanceof InputEvent && event.isComposing) return
  updateBlank(blankId, (event.target as HTMLInputElement).value)
}
</script>

<template>
  <article class="q-card" :class="{ 'q-card--disabled': disabled, 'q-card--read-only': readOnly, 'q-card--hints': hintAnswer, 'q-card--paper': paper }">
    <header v-if="!paper" class="q-card__head">
      <div class="q-card__meta">
        <span v-if="grouped && question.scenario" class="q-card__position zj-tabular">第 {{ question.scenario.index }} 小题</span>
        <span v-else class="q-card__position zj-tabular">第 {{ index + 1 }} / {{ total }} 题</span>
        <el-tag size="small" effect="plain" type="success">{{ typeLabel }}</el-tag>
        <el-tag v-if="question.multiple" size="small" effect="plain" type="warning">可多选</el-tag>
        <span v-if="!practice" class="q-card__score zj-muted">{{ formatScoreUnits(question.maxScoreUnits) }} 分</span>
      </div>
    </header>

    <section v-if="question.scenario && !grouped && (!paper || question.scenario.index === 1)" class="q-card__material">
      <div class="q-card__material-head">
        <span>情景材料</span>
        <span v-if="!paper" class="zj-muted">第 {{ question.scenario.index }} / {{ question.scenario.total }} 小题</span>
      </div>
      <p class="q-card__material-body">{{ question.scenario.material }}</p>
    </section>

    <h2 v-if="!paper || question.type !== 'fill_blank'" class="q-card__stem"><span v-if="paper" class="q-card__number">{{ paperNumber }} </span>{{ formatQuestionStem(question.stem, question.type) }}</h2>

    <p v-if="paper && question.type === 'fill_blank'" class="q-card__stem">
      <span class="q-card__number">{{ paperNumber }} </span><template v-for="(part, offset) in paperStem" :key="offset">
      <CandidateBlankReview v-if="part.id && blankResults[part.id]" :value="blankValue(part.id)" :accepted-answers="blankResults[part.id]!" inline />
      <input v-else-if="part.id" class="q-blank__inline" type="text"
        :aria-label="`第 ${index + 1} 题，空位 ${part.id.slice(1)}`"
        :value="blankValue(part.id)" :placeholder="blankHint(part.id)" :maxlength="MAX_BLANK_ANSWER_CHARS"
        :readonly="readOnly" :disabled="disabled"
        @pointerenter="hoverHint(part.id, $event)" @pointerleave="hoveredHint = ''"
        @focus="focusedBlank = part.id" @blur="focusedBlank = ''"
        @input="updateInlineBlank(part.id, $event)" @compositionend="updateInlineBlank(part.id, $event)"
      /><template v-else>{{ part.text }}</template></template>
    </p>
    <div v-else-if="question.type === 'fill_blank'" class="q-card__blanks">
      <div v-for="(blank, blankIndex) in question.blanks" :key="blank.id" class="q-blank">
        <div v-if="blankResults[blank.id]" class="q-blank__label">第 {{ blankIndex + 1 }} 空</div>
        <label v-else class="q-blank__label" :for="`blank-${question.id}-${blank.id}`">
          第 {{ blankIndex + 1 }} 空
          <span v-if="!practice" class="q-blank__score zj-muted">（{{ formatScoreUnits(blank.maxScoreUnits) }} 分）</span>
        </label>
        <CandidateBlankReview v-if="blankResults[blank.id]" :value="blankValue(blank.id)" :accepted-answers="blankResults[blank.id]!" />
        <el-input v-else
          :id="`blank-${question.id}-${blank.id}`"
          :model-value="blankValue(blank.id)"
          :maxlength="MAX_BLANK_ANSWER_CHARS"
          :disabled="disabled"
          :readonly="readOnly"
          size="large"
          :show-word-limit="!readOnly"
          :placeholder="blankHint(blank.id) || '填写答案'"
          @pointerenter="hoverHint(blank.id, $event)"
          @pointerleave="hoveredHint = ''"
          @focus="focusedBlank = blank.id"
          @blur="focusedBlank = ''"
          @update:model-value="updateBlank(blank.id, $event)"
        />
      </div>
      <p v-if="!gradedBlanks && !readOnly && !hintAnswer" class="q-card__hint zj-muted">
        每空最多 {{ MAX_BLANK_ANSWER_CHARS }} 字，不区分大小写。
      </p>
    </div>

    <p v-else-if="question.type === 'true_false' && (readOnly || reviewed)">
      <strong>{{ reviewed ? '我的答案' : '正确答案' }}：</strong>{{ describeAnswer(question, modelValue) }}
    </p>
    <ul v-else ref="optionsList" class="q-card__options" :class="{ 'q-card__options--four': paperFourChoices }">
      <li v-for="option in question.options" :key="option.id">
        <button
          type="button"
          class="q-option"
          :class="{ 'q-option--judgment': question.type === 'true_false', 'q-option--selected': optionSelected(option.id), 'q-option--hint': hoveredHint === option.id && hintOptionIds.includes(option.id) }"
          :aria-pressed="optionSelected(option.id)"
          :disabled="disabled || readOnly"
          @pointerenter="hoverHint(option.id, $event)"
          @pointerleave="hoveredHint = ''"
          @click="toggleOption(option.id)"
        >
          <span
            v-if="question.type === 'true_false'"
            class="q-option__mark q-option__mark--judgment"
            :class="{ 'q-option__mark--false': option.id === 'false' }"
            aria-hidden="true"
          >
            <Check v-if="option.id === 'true'" />
            <Close v-else />
          </span>
          <span v-else class="q-option__mark">{{ option.id }}</span>
          <span class="q-option__text">{{ option.text }}</span>
        </button>
      </li>
    </ul>

    <p v-if="question.type === 'multiple_choice' && !readOnly" class="q-card__hint zj-muted">
      {{ practice ? '请选择所有正确选项' : '多选题：少选、多选、错选均不得分，请选全正确选项。' }}
    </p>
  </article>
</template>

<style scoped>
.q-card {
  background: var(--zj-surface);
  border: 1px solid var(--zj-border);
  border-radius: var(--zj-radius);
  padding: clamp(18px, 3vw, 26px);
  box-shadow: var(--zj-shadow-sm);
}

.q-card--paper { background: transparent; border: 0; border-radius: 0; padding: 14px 0; box-shadow: none; }
.q-card--paper .q-card__stem { margin: 0; font-size: 16px; line-height: 1.9; }
.q-card--paper .q-card__material { margin: 0 0 12px; }
.q-card__number { font-variant-numeric: tabular-nums; font-weight: 600; }
.q-blank__inline {
  width: clamp(78px, 15vw, 160px);
  max-width: 100%;
  margin-inline: 3px;
  padding: 2px 5px;
  border: 0;
  border-bottom: 1px solid var(--zj-text-muted);
  border-radius: 0;
  color: var(--zj-text);
  background: transparent;
  vertical-align: baseline;
}
.q-blank__inline:focus { outline: none; border-bottom: 2px solid var(--zj-primary); background: var(--zj-primary-weak); }
.q-blank__inline:disabled { opacity: 1; }
.q-card--paper .q-card__options { flex-direction: row; gap: 8px; margin-top: 6px; overflow-x: auto; padding: 2px; }
.q-card--paper .q-card__options li { flex: 1 0 68px; min-width: 0; }
.q-card--paper .q-option { height: 100%; min-height: 40px; padding: 7px 10px; align-items: center; gap: 8px; font-size: 14px; }
.q-card--paper .q-card__options--four { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); overflow: visible; }
.q-card--paper .q-card__options--four[data-two-rows] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.q-card__options--four .q-option__text { min-width: 0; line-height: 1.5; }
.q-card--paper .q-option__mark { width: 22px; height: 22px; font-size: 12.5px; border: 1px solid var(--zj-primary-border); }
.q-card--paper .q-option__mark--judgment { width: auto; height: auto; border: 0; }
.q-card--paper .q-option__mark svg { width: 18px; height: 18px; }
.q-card--paper .q-card__hint { margin: 6px 0 0; }

.q-card__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}

.q-card__position {
  font-weight: 500;
}

.q-card__score {
  margin-left: auto;
}

.q-card__stem {
  margin: 16px 0;
  font-size: clamp(17px, 2.2vw, 20px);
  line-height: 1.6;
  font-weight: 500;
  white-space: pre-wrap;
  word-break: break-word;
}

.q-card__material {
  margin: 16px 0 0;
  padding: 14px 16px;
  border-radius: var(--zj-radius);
  background: var(--zj-surface-muted);
  border: 1px solid var(--zj-border);
}

.q-card__material-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 500;
  color: var(--zj-text-muted);
}

.q-card__material-body {
  margin: 8px 0 0;
  font-size: 16px;
  line-height: 1.75;
  white-space: pre-wrap;
  word-break: break-word;
}

.q-card__options {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.q-option {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 12px 16px;
  text-align: left;
  font: inherit;
  font-size: 15.5px;
  color: var(--zj-text);
  background: var(--zj-surface);
  border: 1.5px solid var(--zj-border);
  border-radius: var(--zj-radius-sm);
  cursor: pointer;
  transition: border-color 150ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 150ms cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 150ms cubic-bezier(0.22, 1, 0.36, 1);
}

.q-card .q-option--judgment { align-items: center; }

.q-card:not(.q-card--hints) .q-option:hover:not(:disabled) {
  border-color: var(--zj-primary-border);
  background: var(--zj-surface-muted);
}

.q-option--hint:not(:disabled) {
  background: var(--zj-primary-weak);
}

.q-option:focus-visible {
  outline: 2px solid var(--zj-primary);
  outline-offset: 2px;
}

.q-option--selected {
  border-color: var(--zj-primary);
  background: var(--zj-primary-weak);
  box-shadow: 0 0 0 2px rgba(21, 94, 117, 0.08);
}

.q-option--selected .q-option__mark:not(.q-option__mark--judgment) {
  background: var(--zj-primary);
  border-color: var(--zj-primary);
  color: #fff;
}

.q-option:disabled {
  cursor: not-allowed;
  opacity: 0.7;
}

.q-card--read-only .q-option:disabled {
  cursor: default;
  opacity: 1;
}

.q-option__mark {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 1px solid currentColor;
  font-weight: 500;
  font-size: 14px;
  color: var(--zj-primary);
}

.q-option__text {
  flex: 1;
  white-space: pre-wrap;
  word-break: break-word;
}

.q-option__mark--judgment {
  border: none;
}

.q-option__mark--judgment svg {
  width: 24px;
  height: 24px;
  stroke: currentColor;
  stroke-width: 1;
}

.q-option__mark--false {
  color: var(--zj-danger);
}

.q-card__blanks {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.q-blank__label {
  display: block;
  margin-bottom: 4px;
  font-size: 14px;
  font-weight: 500;
}

.q-blank__score {
  font-weight: 400;
}

.q-card__hint {
  margin: 16px 0 0;
  font-size: 14px;
}

.q-card--disabled .q-card__stem {
  color: var(--zj-text-muted);
}
</style>
