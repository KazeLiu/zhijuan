<script setup lang="ts">
import type { QuestionContentInput, QuestionType } from '#shared/types'
import { MAX_BLANK_ANSWER_CHARS, MAX_STEM_CHARS, MAX_OPTION_TEXT_CHARS, MAX_EXPLANATION_CHARS } from '#shared/constants'
const props = withDefaults(
  defineProps<{
    modelValue: QuestionContentInput
    errors?: Record<string, string>
    typeLocked?: boolean
    blankCountLocked?: boolean
    /** 固定题型（情景题子题恒为单选）：给了就不再渲染题型下拉 */
    allowedType?: QuestionType
  }>(),
  { errors: () => ({}), typeLocked: false, blankCountLocked: false, allowedType: undefined },
)
const emit = defineEmits<{ 'update:modelValue': [value: QuestionContentInput] }>()
/** 选择题 2–26 个选项，ID 必须依次为 A、B、C……（服务端校验） */
const MIN_OPTIONS = 2
const MAX_OPTIONS = 26

function update(patch: Partial<QuestionContentInput>) { emit('update:modelValue', { ...props.modelValue, ...patch }) }
function changeType(type: QuestionType) {
  // 暂停中服务端禁止改题型（EXAM_STRUCTURE_LOCKED），这里同步禁用
  if (props.typeLocked) return
  const next = newQuestionContent(type)
  update({ type, options: next.options, answerDefinition: next.answerDefinition })
}
function optionText(index: number, text: string) {
  update({ options: props.modelValue.options.map((option, position) => position === index ? { ...option, text } : option) })
}
function addOption() {
  const options = props.modelValue.options
  if (options.length >= MAX_OPTIONS) return
  update({ options: [...options, { id: optionId(options.length), text: '' }] })
}
function removeOption(index: number) {
  const options = props.modelValue.options
  if (options.length <= MIN_OPTIONS) return
  const correctIds = new Set(props.modelValue.answerDefinition.correctOptionIds)
  const kept = options.filter((_, position) => position !== index)
    .map((option, position) => ({ ...option, id: optionId(position) }))
  // 选项 ID 会随删除前移，正确答案按位置重新映射
  const correctOptionIds = options.reduce<string[]>((ids, option, position) => {
    if (position !== index && correctIds.has(option.id)) ids.push(optionId(position > index ? position - 1 : position))
    return ids
  }, [])
  update({ options: kept, answerDefinition: { ...props.modelValue.answerDefinition, correctOptionIds } })
}
function select(id: string, checked: boolean) {
  const form = props.modelValue
  const ids = form.answerDefinition.correctOptionIds
  const selected = form.type === 'multiple_choice' ? checked ? [...new Set([...ids, id])] : ids.filter((value) => value !== id) : [id]
  update({ answerDefinition: { ...form.answerDefinition, correctOptionIds: selected } })
}
function updateBlank(index: number, patch: Partial<QuestionContentInput['answerDefinition']['blanks'][number]>) {
  update({ answerDefinition: { ...props.modelValue.answerDefinition,
    blanks: props.modelValue.answerDefinition.blanks.map((blank, position) => position === index ? { ...blank, ...patch } : blank) } })
}
function addBlank() {
  const blanks = props.modelValue.answerDefinition.blanks
  update({ answerDefinition: { correctOptionIds: [], blanks: [...blanks, { id: `b${blanks.length + 1}`, acceptedAnswers: [''], caseSensitive: false }] } })
}
function removeBlank(index: number) {
  update({ answerDefinition: { correctOptionIds: [], blanks: props.modelValue.answerDefinition.blanks.filter((_, position) => position !== index)
    .map((blank, position) => ({ ...blank, id: `b${position + 1}` })) } })
}
</script>

<template>
  <el-form-item v-if="!allowedType" label="题型">
    <el-select :model-value="modelValue.type" :disabled="typeLocked" @update:model-value="changeType">
      <el-option v-for="(label, type) in QUESTION_TYPE_LABELS" :key="type" :label="label" :value="type" />
    </el-select>
    <p v-if="typeLocked" class="content-fields__hint zj-muted">
      暂停中不能修改题型，也不能增删题目，只能修改题干、选项、答案与解析。
    </p>
  </el-form-item>
  <el-form-item label="题干" :error="errors.stem">
    <el-input :model-value="modelValue.stem" type="textarea" :rows="3" :maxlength="MAX_STEM_CHARS" show-word-limit
      @update:model-value="update({ stem: $event })" />
    <p v-if="modelValue.type === 'fill_blank'" class="content-fields__hint zj-muted">
      用 <code v-text="'{{b1}}'" />、<code v-text="'{{b2}}'" /> 对应下方空位；题面会显示为下划线。
    </p>
  </el-form-item>
  <el-form-item v-if="modelValue.type !== 'fill_blank'" :label="modelValue.type === 'multiple_choice' ? '选项（勾选 2 个以上正确答案）' : '选项（选中 1 个正确答案）'"
    :error="errors.options || errors.correct || errors.answerDefinition">
    <div class="content-fields__options">
      <div v-for="(option, index) in modelValue.options" :key="option.id" class="content-fields__option">
        <el-checkbox v-if="modelValue.type === 'multiple_choice'" :aria-label="`正确选项 ${option.id}`"
          :model-value="modelValue.answerDefinition.correctOptionIds.includes(option.id)" @update:model-value="select(option.id, Boolean($event))" />
        <el-radio v-else :model-value="modelValue.answerDefinition.correctOptionIds[0]" :value="option.id"
          @update:model-value="select(option.id, true)">{{ modelValue.type === 'true_false' ? option.text : option.id }}</el-radio>
        <el-input :model-value="option.text" :aria-label="`选项 ${option.id}`" :maxlength="MAX_OPTION_TEXT_CHARS"
          :disabled="modelValue.type === 'true_false'" @update:model-value="optionText(index, $event)" />
        <el-button v-if="modelValue.type !== 'true_false'" text type="danger" :disabled="modelValue.options.length <= MIN_OPTIONS"
          @click="removeOption(index)">删除</el-button>
      </div>
      <el-button v-if="modelValue.type !== 'true_false'" text type="primary" :disabled="modelValue.options.length >= MAX_OPTIONS"
        @click="addOption">添加选项</el-button>
    </div>
  </el-form-item>
  <el-form-item v-else label="空位与标准答案" :error="errors.blanks || errors.answerDefinition">
    <div class="content-fields__options">
      <div v-for="(blank, index) in modelValue.answerDefinition.blanks" :key="blank.id" class="content-fields__blank">
        <div class="content-fields__blank-head"><strong>第 {{ index + 1 }} 空</strong>
          <el-button text type="danger" :disabled="blankCountLocked || modelValue.answerDefinition.blanks.length <= 1" @click="removeBlank(index)">删除此空</el-button></div>
        <el-input :model-value="blank.acceptedAnswers[0] ?? ''" :maxlength="MAX_BLANK_ANSWER_CHARS"
          :aria-label="`第 ${index + 1} 空标准答案`" placeholder="这个空的唯一标准答案"
          @update:model-value="updateBlank(index, { acceptedAnswers: [$event] })" />
      </div>
      <el-button text type="primary" :disabled="blankCountLocked" @click="addBlank">添加空位</el-button>
      <span class="zj-muted">每空只填一个标准答案，最多 {{ MAX_BLANK_ANSWER_CHARS }} 字</span>
    </div>
  </el-form-item>
  <el-form-item label="解析（可选）" :error="errors.explanation">
    <el-input :model-value="modelValue.explanation" type="textarea" :rows="3" :maxlength="MAX_EXPLANATION_CHARS" show-word-limit
      @update:model-value="update({ explanation: $event })" />
  </el-form-item>
</template>

<style scoped>
.content-fields__options { width: 100%; display: grid; gap: 12px; }
.content-fields__option, .content-fields__blank-head { display: flex; align-items: center; gap: 12px; }
.content-fields__blank-head { justify-content: space-between; }
.content-fields__option .el-input { flex: 1; min-width: 0; }
.content-fields__option .el-radio, .content-fields__option .el-checkbox { flex-shrink: 0; margin-right: 0; }
.content-fields__blank { padding: 12px; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); }
.content-fields__hint { margin: 8px 0 0; line-height: 1.6; }
</style>
