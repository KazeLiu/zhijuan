<script setup lang="ts">
import type { SessionDTO } from '#shared/types'

const route = useRoute()
const { session, logout } = useAuthSession()

const { data: layoutSession } = await useAsyncData<SessionDTO>(
  'zj-session-entry',
  () => apiFetch<SessionDTO>('/api/auth/session', { silent: true }),
  { server: true },
)

watch(layoutSession, (value) => {
  if (value) session.value = value
}, { immediate: true })

const isAttemptPage = computed(() => /^\/exams\/[^/]+\/attempt/u.test(route.path))
const isCandidate = computed(() => session.value?.authenticated === true && session.value.role === 'candidate')
const isAdmin = computed(() => session.value?.authenticated === true && session.value.role === 'admin')

const navLinks = [
  { to: '/', label: '通关看板', exact: true },
  { to: '/practice', label: '刷题特训', exact: false },
  { to: '/my-mistakes', label: '错题本', exact: false },
  { to: '/my-attempts', label: '考试记录', exact: false },
]

function isActive(to: string, exact: boolean): boolean {
  return exact ? route.path === to : route.path.startsWith(to)
}

async function handleLogout(): Promise<void> {
  await logout()
  layoutSession.value = session.value ?? undefined
  if (route.path !== '/') await navigateTo('/')
}
</script>

<template>
  <div class="zj-shell">
    <header class="zj-header">
      <div class="zj-header__inner">
        <NuxtLink to="/" class="zj-brand">
          <span class="zj-brand__mark" aria-hidden="true">知</span>
          <span class="zj-brand__name">知卷</span>
        </NuxtLink>

        <nav v-if="isCandidate && !isAttemptPage" class="zj-topnav" aria-label="主导航">
          <NuxtLink
            v-for="item in navLinks"
            :key="item.to"
            :to="item.to"
            class="zj-topnav__link"
            :class="{ 'is-active': isActive(item.to, item.exact) }"
          >
            {{ item.label }}
          </NuxtLink>
        </nav>

        <div class="zj-nav">
          <slot name="nav" />
          <template v-if="!isAttemptPage && session?.authenticated">
            <NuxtLink v-if="isAdmin" to="/admin" class="zj-admin-link">管理端</NuxtLink>
            <div class="zj-user-pill">
              <span class="zj-user-pill__avatar" aria-hidden="true">{{ (session.name ?? '').slice(0, 1) }}</span>
              <span class="zj-user-pill__name">{{ session.name }}</span>
              <button type="button" class="zj-user-pill__logout" @click="handleLogout">切换</button>
            </div>
          </template>
          <span v-else-if="!isAttemptPage" class="zj-tagline">真题攻坚 · 稳过 90 分</span>
        </div>
      </div>
    </header>

    <main class="zj-main">
      <slot />
    </main>
  </div>
</template>

<style scoped>
.zj-shell {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}

.zj-header {
  position: sticky;
  top: 0;
  z-index: 20;
  background: rgba(255, 255, 255, 0.88);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--zj-border);
}

.zj-header__inner {
  display: flex;
  align-items: center;
  gap: 20px;
  max-width: 1280px;
  margin: 0 auto;
  padding: 0 var(--zj-page-padding);
  min-height: 60px;
}

.zj-brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
  flex-shrink: 0;
}

.zj-brand__mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: linear-gradient(135deg, var(--zj-primary) 0%, #0e7490 100%);
  color: #fff;
  font-size: 15px;
  font-weight: 700;
  box-shadow: 0 2px 6px rgba(21, 94, 117, 0.24);
}

.zj-brand__name {
  font-size: 18px;
  font-weight: 700;
  color: var(--zj-text);
  letter-spacing: 0.02em;
}

.zj-topnav {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
  scrollbar-width: none;
}

.zj-topnav::-webkit-scrollbar { display: none; }

.zj-topnav__link {
  padding: 7px 14px;
  border-radius: var(--zj-radius-sm);
  font-size: 14px;
  font-weight: 500;
  color: var(--zj-text-muted);
  white-space: nowrap;
  transition: background-color 150ms ease, color 150ms ease;
}

.zj-topnav__link:hover {
  color: var(--zj-text);
  background: var(--zj-surface-hover);
}

.zj-topnav__link.is-active {
  color: var(--zj-primary);
  background: var(--zj-primary-weak);
  font-weight: 600;
}

.zj-nav {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.zj-admin-link {
  padding: 6px 12px;
  border-radius: var(--zj-radius-sm);
  font-size: 13.5px;
  font-weight: 500;
  color: var(--zj-primary);
  background: var(--zj-primary-weak);
}

.zj-user-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px 4px 4px;
  border-radius: 999px;
  background: var(--zj-surface-muted);
  border: 1px solid var(--zj-border);
  font-size: 13.5px;
}

.zj-user-pill__avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--zj-primary);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
}

.zj-user-pill__name {
  max-width: 112px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  color: var(--zj-text);
}

.zj-user-pill__logout {
  padding: 3px 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--zj-text-muted);
  font-size: 12.5px;
  cursor: pointer;
  transition: background-color 150ms ease, color 150ms ease;
}

.zj-user-pill__logout:hover {
  background: var(--zj-border);
  color: var(--zj-text);
}

.zj-tagline {
  font-size: 13.5px;
  color: var(--zj-text-muted);
}

.zj-main {
  flex: 1;
  width: 100%;
  max-width: 1280px;
  margin: 0 auto;
  padding: var(--zj-page-padding);
}

@media (max-width: 768px) {
  .zj-header__inner {
    flex-wrap: wrap;
    padding-block: 8px;
    gap: 8px 12px;
  }

  .zj-topnav {
    order: 3;
    flex-basis: 100%;
    padding-top: 6px;
    border-top: 1px solid var(--el-border-color-lighter);
  }

  .zj-topnav__link {
    padding: 6px 11px;
    font-size: 13.5px;
  }

  .zj-tagline {
    display: none;
  }
}
</style>
