<script setup lang="ts">
/** 页面标题区：标题 + 说明 + 右侧操作，可带返回链接 */
interface Props {
  title: string
  description?: string
  backTo?: string
  backText?: string
}

const props = withDefaults(defineProps<Props>(), {
  description: '',
  backTo: '',
  backText: '返回',
})
</script>

<template>
  <header class="page-header">
    <div class="page-header__main">
      <NuxtLink v-if="props.backTo" :to="props.backTo" class="page-header__back">← {{ props.backText }}</NuxtLink>
      <h1 class="page-header__title">{{ props.title }}</h1>
      <p v-if="props.description" class="page-header__desc zj-muted">{{ props.description }}</p>
    </div>
    <div v-if="$slots.actions" class="page-header__actions">
      <slot name="actions" />
    </div>
  </header>
</template>

<style scoped>
.page-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 16px;
  margin-bottom: var(--zj-section-gap);
}

.page-header__main {
  flex: 1 1 280px;
  min-width: 0;
}

.page-header__back {
  display: inline-flex;
  align-items: center;
  margin-bottom: 8px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--zj-text-muted);
}

.page-header__back:hover {
  color: var(--zj-primary);
}

.page-header__title {
  margin: 0;
  font-size: clamp(22px, 2.8vw, 26px);
  line-height: 1.28;
  color: var(--zj-text);
}

.page-header__desc {
  margin: 6px 0 0;
  font-size: 14px;
  max-width: 72ch;
  overflow-wrap: anywhere;
}

.page-header__actions {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 100%;
  overflow-x: auto;
  padding: 2px 0;
}

.page-header__actions > :deep(*) { flex-shrink: 0; }
@media (max-width: 768px) {
  .page-header__main { flex-basis: 100%; }
  .page-header__actions { width: 100%; }
}
</style>
