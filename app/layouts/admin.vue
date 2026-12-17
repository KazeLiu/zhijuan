<script setup lang="ts">
/**
 * 管理端布局（契约 §9.2）：左侧固定侧栏 + 顶部管理员姓名与登出；窄屏折叠为抽屉。
 * 角色校验以接口 403 为准，这里只展示会话信息与登出入口。
 */
useHead({ title: '知卷 · 管理端' })

const route = useRoute()
const { session, refresh, logout } = useAuthSession()
const drawerOpen = ref(false)

const navItems = [
  { path: '/admin', label: '概览' },
  { path: '/admin/exams', label: '考试场次' },
  { path: '/admin/rolling', label: '滚动出题' },
  { path: '/admin/question-bank', label: '题库管理' },
  { path: '/admin/papers', label: '试卷归档' },
  { path: '/admin/mistakes', label: '全局错题' },
  { path: '/admin/settings', label: '模型设置' },
]

const activePath = computed(() => {
  const path = route.path
  if (path.startsWith('/admin/exams')) return '/admin/exams'
  if (path.startsWith('/admin/rolling')) return '/admin/rolling'
  if (path.startsWith('/admin/question-bank')) return '/admin/question-bank'
  if (path === '/admin/papers') return '/admin/papers'
  if (path.startsWith('/admin/mistakes')) return '/admin/mistakes'
  if (path.startsWith('/admin/settings')) return '/admin/settings'
  return '/admin'
})

const isLoggedIn = computed(() => session.value?.authenticated === true)
const roleWarning = computed(() => isLoggedIn.value && session.value?.role !== 'admin')

async function handleLogout(): Promise<void> {
  drawerOpen.value = false
  await logout()
  clearNuxtData()
  await navigateTo('/')
}

function closeDrawer(): void {
  drawerOpen.value = false
}

onMounted(() => {
  if (session.value === null) void refresh()
})

watch(() => route.fullPath, () => {
  drawerOpen.value = false
})
</script>

<template>
  <div class="admin-shell">
    <aside class="admin-sidebar">
      <NuxtLink to="/admin" class="admin-brand">
        <span class="admin-brand__mark" aria-hidden="true">知</span>
        <span class="admin-brand__text">
          <strong class="admin-brand__name">知卷</strong>
          <span class="admin-brand__tag">管理端</span>
        </span>
      </NuxtLink>
      <el-menu :default-active="activePath" router class="admin-menu">
        <el-menu-item v-for="item in navItems" :key="item.path" :index="item.path">
          {{ item.label }}
        </el-menu-item>
      </el-menu>
      <div class="admin-sidebar__foot">
        <NuxtLink to="/" class="admin-sidebar__home">← 返回考生入口</NuxtLink>
      </div>
    </aside>

    <div class="admin-body">
      <header class="admin-topbar">
        <el-button class="admin-topbar__burger" text @click="drawerOpen = true">菜单</el-button>
        <div class="admin-topbar__spacer" />
        <div v-if="isLoggedIn" class="admin-topbar__pill">
          <span class="admin-topbar__avatar" aria-hidden="true">{{ (session?.name ?? '').slice(0, 1) }}</span>
          <span class="admin-topbar__name">{{ session?.name }}</span>
          <el-tag size="small" effect="plain">{{ session?.role === 'admin' ? '管理员' : '考生' }}</el-tag>
        </div>
        <span v-else class="admin-topbar__who zj-muted">未登录</span>
        <el-button v-if="isLoggedIn" text size="small" @click="handleLogout">退出</el-button>
        <NuxtLink v-else to="/">
          <el-button text size="small">去登录</el-button>
        </NuxtLink>
      </header>

      <el-alert
        v-if="roleWarning"
        type="warning"
        :closable="false"
        show-icon
        class="admin-role-alert"
        title="当前姓名不在管理员名单内，管理接口会返回 403。"
      >
        <template #default>
          <p class="admin-role-alert__body">
            如需管理权限，请用管理员姓名重新登录（管理员名单由部署配置的 <code>NUXT_ADMIN_NAMES</code> 决定）。
          </p>
          <el-button size="small" @click="handleLogout">重新登录</el-button>
        </template>
      </el-alert>

      <main class="admin-main">
        <slot />
      </main>
    </div>

    <el-drawer v-model="drawerOpen" title="管理菜单" direction="ltr" size="250px">
      <el-menu :default-active="activePath" router class="admin-menu" @select="closeDrawer">
        <el-menu-item v-for="item in navItems" :key="item.path" :index="item.path">
          {{ item.label }}
        </el-menu-item>
      </el-menu>
      <el-divider />
      <div class="admin-drawer__foot">
        <NuxtLink to="/" @click="closeDrawer"><el-button text>返回考生入口</el-button></NuxtLink>
        <el-button v-if="isLoggedIn" text @click="handleLogout">退出登录</el-button>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.admin-shell {
  display: flex;
  min-height: 100vh;
  background: var(--zj-bg);
}

.admin-sidebar {
  display: flex;
  flex-direction: column;
  width: 232px;
  flex: 0 0 232px;
  background: var(--zj-surface);
  border-right: 1px solid var(--zj-border);
  padding: 20px 14px;
  position: sticky;
  top: 0;
  height: 100vh;
}

.admin-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 10px 18px;
  text-decoration: none;
  border-bottom: 1px solid var(--el-border-color-lighter);
  margin-bottom: 12px;
}

.admin-brand__mark {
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
}

.admin-brand__text {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.admin-brand__name {
  font-size: 17px;
  color: var(--zj-text);
  letter-spacing: 0.02em;
}

.admin-brand__tag {
  font-size: 12px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--zj-primary-weak);
  color: var(--zj-primary);
  font-weight: 500;
}

.admin-menu {
  border-right: none;
  flex: 1;
  --el-menu-item-height: 40px;
  --el-menu-base-level-padding: 14px;
  --el-menu-text-color: var(--zj-text-regular);
  --el-menu-active-color: var(--zj-primary);
  --el-menu-hover-bg-color: var(--zj-surface-hover);
}

.admin-menu :deep(.el-menu-item) {
  margin-bottom: 4px;
  border-radius: var(--zj-radius-sm);
  font-size: 14px;
}

.admin-menu :deep(.el-menu-item.is-active) {
  background: var(--zj-primary-weak);
  font-weight: 600;
}

.admin-sidebar__foot {
  padding: 12px 10px 0;
  border-top: 1px solid var(--el-border-color-lighter);
}

.admin-sidebar__home {
  font-size: 13px;
  color: var(--zj-text-muted);
}

.admin-sidebar__home:hover {
  color: var(--zj-primary);
}

.admin-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.admin-topbar {
  position: sticky;
  top: 0;
  z-index: 15;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px var(--zj-page-padding);
  background: rgba(255, 255, 255, 0.88);
  backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--zj-border);
  min-height: 60px;
}

.admin-topbar__burger {
  display: none;
}

.admin-topbar__spacer {
  flex: 1;
}

.admin-topbar__pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px 4px 4px;
  border-radius: 999px;
  background: var(--zj-surface-muted);
  border: 1px solid var(--zj-border);
  font-size: 14px;
}

.admin-topbar__avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--zj-primary);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
}

.admin-topbar__name {
  font-weight: 500;
}

.admin-topbar__who {
  font-size: 14px;
}

.admin-role-alert {
  margin: 16px var(--zj-page-padding) 0;
}

.admin-role-alert__body {
  margin: 8px 0 12px;
  font-size: 14px;
}

.admin-main {
  flex: 1;
  width: 100%;
  max-width: 1560px;
  margin: 0 auto;
  padding: var(--zj-page-padding);
}

.admin-drawer__foot {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

@media (max-width: 900px) {
  .admin-sidebar {
    display: none;
  }

  .admin-topbar__burger {
    display: inline-flex;
  }
}
</style>
