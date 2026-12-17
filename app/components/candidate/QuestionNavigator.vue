<script setup lang="ts">
import type { AnswerProgress } from '~/utils/answer'

type NavigationStatus = AnswerProgress | 'wrong'

interface Props {
  statuses: NavigationStatus[]
  currentIndex: number
  disabled?: boolean
  viewOnly?: boolean
}

withDefaults(defineProps<Props>(), { disabled: false })
const emit = defineEmits<{ select: [index: number] }>()
const labels: Record<NavigationStatus, string> = { answered: '已答', wrong: '答错', partial: '未完成', unanswered: '未答' }
</script>

<template>
  <nav class="q-nav" aria-label="题目导航">
    <p class="q-nav__title">题目导航</p>
    <div class="q-nav__grid">
      <button
        v-for="(status, index) in statuses"
        :key="index"
        type="button"
        class="q-nav__item"
        :class="[`q-nav__item--${status}`, { 'q-nav__item--current': index === currentIndex }]"
        :aria-current="index === currentIndex ? 'true' : undefined"
        :aria-label="`第 ${index + 1} 题，${viewOnly ? (status === 'answered' ? '已看' : '未看') : labels[status]}`"
        :disabled="disabled"
        @click="emit('select', index)"
      >
        {{ index + 1 }}
      </button>
    </div>
    <ul class="q-nav__legend">
      <li><span class="q-nav__dot q-nav__dot--answered" />{{ viewOnly ? '已看' : '已答' }}</li>
      <li v-if="statuses.includes('wrong')"><span class="q-nav__dot q-nav__dot--wrong" />答错</li>
      <li v-if="!viewOnly"><span class="q-nav__dot q-nav__dot--partial" />未完成</li>
      <li><span class="q-nav__dot q-nav__dot--unanswered" />{{ viewOnly ? '未看' : '未答' }}</li>
    </ul>
  </nav>
</template>

<style scoped>
.q-nav {
  background: var(--zj-surface);
  border: 1px solid var(--zj-border);
  border-radius: var(--zj-radius);
  padding: 16px;
  box-shadow: var(--zj-shadow-sm);
}

.q-nav__title {
  margin: 0 0 12px;
  font-size: 14px;
  font-weight: 600;
  color: var(--zj-text);
}

.q-nav__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(40px, 1fr));
  gap: 8px;
  max-height: min(58vh, 540px);
  overflow-y: auto;
  padding: 3px;
}

.q-nav__item {
  min-height: 40px;
  font: inherit;
  font-size: 14px;
  border-radius: 8px;
  border: 1px solid var(--zj-border);
  background: var(--zj-surface);
  cursor: pointer;
  transition: background-color 150ms cubic-bezier(0.22, 1, 0.36, 1),
    border-color 150ms cubic-bezier(0.22, 1, 0.36, 1);
}

.q-nav__item:hover:not(:disabled) {
  border-color: var(--nav-accent, var(--zj-primary));
}

.q-nav__item--current {
  outline: 2px solid var(--nav-accent, var(--zj-primary));
  outline-offset: 1px;
  font-weight: 500;
}

.q-nav__item--answered {
  background: var(--zj-primary-weak);
  border-color: var(--zj-primary);
  color: var(--zj-primary);
}

.q-nav__item--wrong,
.q-nav__dot--wrong {
  --nav-accent: var(--zj-danger);
  background: var(--nav-accent);
  border-color: var(--nav-accent);
  color: #fff;
}

.q-nav__item--unanswered {
  color: var(--zj-text-muted);
}

.q-nav__item:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.q-nav__legend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
  font-size: 13px;
  color: var(--zj-text-muted);
}

.q-nav__legend li {
  display: flex;
  align-items: center;
  gap: 6px;
}

.q-nav__dot {
  width: 12px;
  height: 12px;
  border-radius: 4px;
  border: 1px solid var(--zj-border);
  display: inline-block;
}

.q-nav__item--partial,
.q-nav__dot--partial {
  background: var(--el-color-warning-light-9);
  border-color: var(--el-color-warning);
}

.q-nav__dot--answered {
  background: var(--zj-primary-weak);
  border-color: var(--zj-primary);
}

.q-nav__dot--unanswered {
  background: var(--zj-surface);
}
</style>
