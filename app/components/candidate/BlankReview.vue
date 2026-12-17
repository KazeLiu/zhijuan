<script setup lang="ts">
import { compactBlankText, normalizeBlank } from '#shared/utils/blank-answer'

const props = defineProps<{ value: string; acceptedAnswers: string[]; inline?: boolean }>()
const correct = computed(() => {
  const input = normalizeBlank(props.value)
  return !!input && props.acceptedAnswers.some((answer) => normalizeBlank(answer) === input)
})

const corrections = computed(() => {
  if (correct.value) return []
  const given = Array.from(compactBlankText(props.value))
  return props.acceptedAnswers.map((answer) => {
    const expected = Array.from(compactBlankText(answer))
    return given.length !== expected.length
      ? [{ text: answer, mismatch: false }]
      : expected.map((text, index) => ({ text, mismatch: text.toLowerCase() !== given[index]?.toLowerCase() }))
  })
})
</script>

<template>
  <span class="blank-review" :class="{ 'blank-review--wrong': !correct, 'blank-review--inline': inline }">
    <span class="blank-review__given">
      <span class="blank-review__label">{{ correct ? '答对：' : '答错：' }}</span>{{ value.trim() ? value : '未填写' }}
    </span>
    <span v-if="!correct" class="blank-review__expected">
      <span class="blank-review__label">正确答案：</span>
      <template v-for="(parts, index) in corrections" :key="index">
        <template v-if="index"> / </template><template v-for="(part, offset) in parts" :key="offset"><strong
          v-if="part.mismatch" class="blank-review__mismatch">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template>
      </template>
    </span>
  </span>
</template>

<style scoped>
.blank-review {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid currentColor;
  border-radius: var(--el-border-radius-base);
  color: var(--zj-primary);
  background: var(--zj-primary-weak);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.blank-review--wrong { color: var(--zj-danger); background: var(--zj-danger-weak); }
.blank-review--inline {
  display: inline-flex;
  max-width: calc(100% - 6px);
  min-height: 0;
  margin-inline: 3px;
  padding: 1px 5px;
  border-width: 0 0 1px;
  border-radius: 0;
}
.blank-review__given { flex: 1 1 auto; min-width: 0; }
.blank-review__expected {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 55%;
  padding-inline: 8px;
  border-radius: 4px;
  color: var(--el-color-primary-dark-2);
  background: var(--zj-primary-weak);
}
.blank-review__mismatch { color: var(--zj-danger); }
.blank-review__label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
