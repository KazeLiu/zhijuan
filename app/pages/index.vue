<script setup lang="ts">
/**
 * 入口页 / 真题通关看板：
 * - 未登录：简洁的姓名登录卡片
 * - 管理员：快捷管理入口
 * - 考生：10 套真题通关看板（90 分达标追踪 + 每套待磨错题数 + 一键模拟/刷错题）+ 可参加的正式考试
 */
import { PASS_SCORE_UNITS } from '#shared/constants'
import {
  BANK_QUESTION_TYPES,
  BANK_QUESTION_TYPE_LABELS,
  type AttemptStartResult,
  type AvailableExamItemDTO,
  type AvailableExamsDTO,
  type SessionDTO,
  type StudyDashboardDTO,
  type StudyPaperProgressDTO,
} from '#shared/types'

useHead({ title: '知卷 · 真题通关看板' })

type AvailableExamItem = AvailableExamItemDTO
type PaperFilter = 'all' | 'unpassed' | 'mistakes' | 'passed'

const { session } = useAuthSession()
const startingId = ref('')
const paperFilter = ref<PaperFilter>('all')

const { data: sessionData, error: sessionError, pending: sessionPending, refresh: reloadSession } =
  await useAsyncData<SessionDTO>('zj-session-entry', () => apiFetch<SessionDTO>('/api/auth/session', { silent: true }), {
    server: true,
  })

watch(sessionData, (value) => {
  if (value) session.value = value
}, { immediate: true })

const authenticated = computed(() => session.value?.authenticated === true)
const isCandidate = computed(() => authenticated.value && session.value?.role === 'candidate')

const {
  data: dashboard,
  error: dashboardError,
  pending: dashboardPending,
  refresh: reloadDashboard,
} = await useAsyncData<StudyDashboardDTO>(
  'zj-study-dashboard',
  () => apiFetch<StudyDashboardDTO>('/api/me/study-dashboard', { silent: true }),
  { server: true, immediate: isCandidate.value },
)

const {
  data: available,
  pending: availablePending,
  refresh: reloadAvailable,
} = await useAsyncData<AvailableExamsDTO>(
  'zj-available-exams',
  () => apiFetch<AvailableExamsDTO>('/api/exams/available', { silent: true }),
  { server: true, immediate: isCandidate.value },
)

const exams = computed<AvailableExamItem[]>(() => available.value?.items ?? [])
const openExamsCount = computed(() => exams.value.filter((item) => item.phase === 'open' && item.myAttempt?.status !== 'submitted').length)

const papers = computed<StudyPaperProgressDTO[]>(() => dashboard.value?.papers ?? [])
const passPercent = computed(() => {
  const total = dashboard.value?.totalPapers ?? 0
  if (!total) return 0
  return Math.round(((dashboard.value?.passedPapers ?? 0) / total) * 100)
})

const paperCounts = computed(() => ({
  all: papers.value.length,
  unpassed: papers.value.filter((p) => !p.passed).length,
  mistakes: papers.value.filter((p) => p.activeMistakeCount > 0).length,
  passed: papers.value.filter((p) => p.passed).length,
}))

const filteredPapers = computed(() => {
  if (paperFilter.value === 'unpassed') return papers.value.filter((p) => !p.passed)
  if (paperFilter.value === 'mistakes') return papers.value.filter((p) => p.activeMistakeCount > 0)
  if (paperFilter.value === 'passed') return papers.value.filter((p) => p.passed)
  return papers.value
})

const activeMistakeTypes = computed(() => {
  const byType = dashboard.value?.mistakesByType
  if (!byType) return []
  return BANK_QUESTION_TYPES
    .map((type) => ({ type, label: BANK_QUESTION_TYPE_LABELS[type], count: byType[type] ?? 0 }))
    .filter((entry) => entry.count > 0)
})

watch(session, async (current, previous) => {
  if (!current?.authenticated) return
  if (previous?.authenticated && current.name === previous.name && current.role === previous.role) return
  clearNuxtData()
  sessionData.value = current
  if (current.role === 'candidate') {
    await Promise.all([reloadDashboard(), reloadAvailable()])
  }
})

function gapToPass(scoreUnits: number | null): string {
  if (scoreUnits === null || scoreUnits >= PASS_SCORE_UNITS) return ''
  return formatScoreUnits(PASS_SCORE_UNITS - scoreUnits)
}

function practiceLink(query: Record<string, string>) {
  return { path: '/practice', query }
}

async function refreshAllCandidateData(): Promise<void> {
  await Promise.all([reloadDashboard(), reloadAvailable()])
}

async function enterExam(item: AvailableExamItem): Promise<void> {
  if (startingId.value) return
  startingId.value = item.id
  try {
    const started = await apiFetch<AttemptStartResult>('/api/attempts/start', {
      method: 'POST',
      body: { examId: item.id },
      silent: true,
    })
    if (started.status === 'submitted') {
      await navigateTo(`/attempts/${started.attemptId}/result`)
      return
    }
    await navigateTo(`/exams/${started.examId}/attempt`)
  } catch (error) {
    ElMessage.error(describeApiError(error, '无法开始考试，请稍后重试'))
  } finally {
    startingId.value = ''
  }
}
</script>

<template>
  <section class="home" :class="{ 'home--guest': !authenticated || session?.role === 'admin' }">
    <div v-if="sessionPending && !sessionData" class="home__loading">
      <StatePanel state="loading" title="正在确认登录状态…" :loading-rows="3" />
    </div>

    <el-alert
      v-else-if="sessionError && !authenticated"
      type="error"
      :closable="false"
      show-icon
      title="无法确认登录状态"
      class="home__alert"
    >
      <p class="home__alert-body">{{ describeApiError(sessionError, '请刷新页面重试') }}</p>
      <el-button size="small" @click="reloadSession()">重试</el-button>
    </el-alert>

    <!-- 未登录 -->
    <template v-else-if="!authenticated">
      <header class="guest-hero">
        <span class="guest-hero__eyebrow">内网备考与模拟系统</span>
        <h1 class="guest-hero__title">反复磨透错题，稳过 90 分及格线</h1>
        <p class="guest-hero__desc zj-muted">
          按套卷模拟估分、自动记录每套真题通关进度、精准聚焦高频错题直至清零。
        </p>
      </header>
      <candidate-name-login-card />
      <ul class="guest-features">
        <li>
          <strong>套卷 100 分制模拟</strong>
          <span>每套真题独立记录最高分与是否达到 90 分</span>
        </li>
        <li>
          <strong>错题计数反复攻坚</strong>
          <span>答错自动加权、答对逐次减计数直至清零</span>
        </li>
        <li>
          <strong>一键只练本轮错题</strong>
          <span>模拟交卷后即刻回炉错题，不浪费时间重复刷熟题</span>
        </li>
      </ul>
      <p class="guest-foot zj-muted">管理员请使用管理员姓名登录，进入后可管理题库、原卷归档与场次。</p>
    </template>

    <!-- 管理员入口 -->
    <template v-else-if="session?.role === 'admin'">
      <el-card shadow="never" class="admin-entry">
        <div class="admin-entry__head">
          <div>
            <span class="admin-entry__tag">管理员工作台</span>
            <h1 class="admin-entry__title">你好，{{ session.name }}</h1>
            <p class="zj-muted">可管理 JSON 题库、真题原卷归档、每日滚动出题及考试场次成绩。</p>
          </div>
          <NuxtLink to="/admin">
            <el-button type="primary" size="large">进入管理端</el-button>
          </NuxtLink>
        </div>
        <div class="admin-entry__grid">
          <NuxtLink to="/admin/question-bank" class="admin-shortcut">
            <strong>题库管理</strong>
            <span>JSON 批量导入、查重与题目维护</span>
          </NuxtLink>
          <NuxtLink to="/admin/papers" class="admin-shortcut">
            <strong>试卷归档</strong>
            <span>查看各套真题、排版预览与导出 Word</span>
          </NuxtLink>
          <NuxtLink to="/admin/exams" class="admin-shortcut">
            <strong>考试场次</strong>
            <span>新建场次、监控状态与人工复核成绩</span>
          </NuxtLink>
          <NuxtLink to="/admin/rolling" class="admin-shortcut">
            <strong>滚动出题</strong>
            <span>配置固定 100 分每日自动组卷</span>
          </NuxtLink>
        </div>
        <p class="admin-entry__hint zj-muted">
          如需以考生身份刷题或参加考试，请在右上角「切换」使用普通姓名登录。
        </p>
      </el-card>
    </template>

    <!-- 考生：真题通关看板 -->
    <template v-else>
      <section class="hero">
        <div class="hero__top">
          <div class="hero__intro">
            <div class="hero__eyebrow">
              <span>备考通关目标：每套真题 ≥ 90 分</span>
            </div>
            <h1 class="hero__title">{{ session?.name }} 的通关看板</h1>
            <p class="hero__sub">
              <template v-if="dashboard && dashboard.totalPapers > 0">
                已完成 <strong>{{ dashboard.passedPapers }} / {{ dashboard.totalPapers }}</strong> 套真题 90 分通关
                <template v-if="dashboard.totalActiveMistakes > 0">
                  ，还有 <strong>{{ dashboard.totalActiveMistakes }}</strong> 道待攻克错题
                </template>
                <template v-else>，当前错题已全部清零，保持手感！</template>
              </template>
              <template v-else>选择错题攻坚或自由刷题，反复强化薄弱点。</template>
            </p>
          </div>
          <div class="hero__actions">
            <NuxtLink
              v-if="(dashboard?.totalActiveMistakes ?? 0) > 0"
              :to="practiceLink({ source: 'mistakes', mode: 'answer', layout: 'scroll', autostart: '1' })"
            >
              <el-button type="primary" size="large" class="hero__cta">
                立即攻坚错题（{{ dashboard?.totalActiveMistakes }} 道）
              </el-button>
            </NuxtLink>
            <NuxtLink v-else :to="practiceLink({ source: 'random', mode: 'answer' })">
              <el-button type="primary" size="large" class="hero__cta">开始刷题巩固</el-button>
            </NuxtLink>
            <NuxtLink to="/practice">
              <el-button size="large" class="hero__secondary">自定义刷题</el-button>
            </NuxtLink>
          </div>
        </div>

        <div class="hero__metrics">
          <div class="metric-box">
            <span class="metric-box__label">真题 90 分通关</span>
            <div class="metric-box__value-row">
              <strong class="metric-box__value zj-tabular">
                {{ dashboard?.passedPapers ?? 0 }}<span> / {{ dashboard?.totalPapers ?? 0 }}</span>
              </strong>
              <span class="metric-box__pct zj-tabular">{{ passPercent }}%</span>
            </div>
            <div class="metric-bar" aria-hidden="true">
              <div class="metric-bar__fill" :style="{ width: `${passPercent}%` }" />
            </div>
          </div>

          <div class="metric-box">
            <span class="metric-box__label">待攻克错题（计数 &gt; 0）</span>
            <div class="metric-box__value-row">
              <strong class="metric-box__value zj-tabular" :class="{ 'is-warn': (dashboard?.totalActiveMistakes ?? 0) > 0 }">
                {{ dashboard?.totalActiveMistakes ?? 0 }}<span> 道</span>
              </strong>
              <NuxtLink to="/my-mistakes" class="metric-box__link">查看错题本 →</NuxtLink>
            </div>
            <div v-if="activeMistakeTypes.length" class="metric-chips">
              <NuxtLink
                v-for="entry in activeMistakeTypes"
                :key="entry.type"
                :to="practiceLink({ source: 'mistakes', type: entry.type, mode: 'answer', layout: 'scroll', autostart: '1' })"
                class="metric-chip"
              >
                {{ entry.label }} {{ entry.count }}
              </NuxtLink>
            </div>
            <p v-else class="metric-box__hint">答错题目会自动累计计数，答对清零</p>
          </div>

          <div class="metric-box">
            <span class="metric-box__label">正式 / 每日考试</span>
            <div class="metric-box__value-row">
              <strong class="metric-box__value zj-tabular">{{ openExamsCount }}<span> 场待考</span></strong>
              <NuxtLink to="/my-attempts" class="metric-box__link">考试记录 →</NuxtLink>
            </div>
            <div v-if="exams.length" class="hero-exams">
              <div v-for="item in exams" :key="item.id" class="hero-exam-row">
                <span class="hero-exam-row__title" :title="item.title || '未命名考试'">{{ item.title || '未命名考试' }}</span>
                <NuxtLink v-if="item.myAttempt?.status === 'submitted'" :to="`/attempts/${item.myAttempt.id}/result`" class="hero-exam-btn">
                  查看成绩
                </NuxtLink>
                <NuxtLink v-else-if="item.myAttempt?.status === 'in_progress'" :to="`/exams/${item.id}/attempt`" class="hero-exam-btn hero-exam-btn--solid">
                  继续作答
                </NuxtLink>
                <button
                  v-else-if="item.phase === 'open'"
                  type="button"
                  class="hero-exam-btn hero-exam-btn--solid"
                  :disabled="Boolean(startingId)"
                  @click="enterExam(item)"
                >
                  {{ startingId === item.id ? '进入中…' : '进入考试' }}
                </button>
                <span v-else class="hero-exam-btn hero-exam-btn--muted">未开始</span>
              </div>
            </div>
            <p v-else class="metric-box__hint">暂无开放中的正式场次</p>
          </div>
        </div>
      </section>

      <!-- 真题通关网格 -->
      <section class="section">
        <header class="section__head">
          <div>
            <h2 class="section__title">真题通关清单</h2>
            <p class="section__desc zj-muted">按 100 分制模拟测验，最高分 ≥ 90 分即点亮通关；错题可单卷定向回炉。</p>
          </div>
          <div class="section__tools">
            <div class="filter-pills" role="tablist" aria-label="真题筛选">
              <button type="button" class="filter-pill" :class="{ 'is-active': paperFilter === 'all' }" @click="paperFilter = 'all'">
                全部 <span>{{ paperCounts.all }}</span>
              </button>
              <button type="button" class="filter-pill" :class="{ 'is-active': paperFilter === 'unpassed' }" @click="paperFilter = 'unpassed'">
                未过 90 分 <span>{{ paperCounts.unpassed }}</span>
              </button>
              <button type="button" class="filter-pill" :class="{ 'is-active': paperFilter === 'mistakes' }" @click="paperFilter = 'mistakes'">
                有错题 <span>{{ paperCounts.mistakes }}</span>
              </button>
              <button type="button" class="filter-pill" :class="{ 'is-active': paperFilter === 'passed' }" @click="paperFilter = 'passed'">
                已通关 <span>{{ paperCounts.passed }}</span>
              </button>
            </div>
            <el-button text size="small" :loading="dashboardPending || availablePending" @click="refreshAllCandidateData()">刷新</el-button>
          </div>
        </header>

        <StatePanel
          v-if="dashboardError"
          state="error"
          title="无法加载通关看板"
          :description="describeApiError(dashboardError, '请稍后重试')"
          @retry="reloadDashboard()"
        />
        <StatePanel
          v-else-if="dashboardPending && !dashboard"
          state="loading"
          title="正在统计真题通关进度…"
          :loading-rows="4"
        />
        <StatePanel
          v-else-if="papers.length === 0"
          state="empty"
          title="题库中还没有归档真题试卷"
          description="管理员在题库导入并归档真题试卷后，各套真题的 90 分通关进度会在这里展示。"
          action-text="先去自由刷题"
          action-to="/practice"
        />
        <StatePanel
          v-else-if="filteredPapers.length === 0"
          state="empty"
          title="当前筛选下没有试卷"
          description="切换上方筛选条件查看全部真题。"
          action-text="显示全部真题"
          @action="paperFilter = 'all'"
        />
        <div v-else class="paper-grid">
          <article
            v-for="paper in filteredPapers"
            :key="paper.title"
            class="paper-card"
            :class="{ 'paper-card--passed': paper.passed, 'paper-card--warn': !paper.passed && paper.bestScoreUnits !== null }"
          >
            <div class="paper-card__head">
              <h3 class="paper-card__title">{{ paper.title }}</h3>
              <span v-if="paper.passed" class="status-pill status-pill--pass">已通关 ≥90</span>
              <span v-else-if="paper.bestScoreUnits !== null" class="status-pill status-pill--gap">
                差 {{ gapToPass(paper.bestScoreUnits) }} 分
              </span>
              <span v-else class="status-pill status-pill--idle">未模拟</span>
            </div>

            <div class="paper-card__stats">
              <div class="paper-stat">
                <span class="paper-stat__label">最高模拟分</span>
                <strong
                  class="paper-stat__score zj-tabular"
                  :class="{
                    'is-pass': paper.passed,
                    'is-gap': !paper.passed && paper.bestScoreUnits !== null,
                  }"
                >
                  {{ paper.bestScoreUnits !== null ? formatScoreUnits(paper.bestScoreUnits) : '—' }}
                </strong>
              </div>
              <div class="paper-stat">
                <span class="paper-stat__label">最近得分 / 次数</span>
                <span class="paper-stat__val zj-tabular">
                  <template v-if="paper.latestScoreUnits !== null">
                    {{ formatScoreUnits(paper.latestScoreUnits) }} 分 · {{ paper.practiceCount }} 次
                  </template>
                  <template v-else>共 {{ paper.questionCount }} 题</template>
                </span>
              </div>
              <div class="paper-stat paper-stat--right">
                <span class="paper-stat__label">待磨错题</span>
                <span
                  class="mistake-badge zj-tabular"
                  :class="paper.activeMistakeCount > 0 ? 'mistake-badge--active' : 'mistake-badge--clear'"
                >
                  {{ paper.activeMistakeCount > 0 ? `${paper.activeMistakeCount} 道` : '已清零' }}
                </span>
              </div>
            </div>

            <div class="paper-card__actions">
              <NuxtLink
                :to="practiceLink({ source: 'paper', paperTitle: paper.title, mode: 'answer', layout: 'paper', autostart: '1' })"
              >
                <el-button type="primary" size="small">整卷模拟</el-button>
              </NuxtLink>
              <NuxtLink
                v-if="paper.activeMistakeCount > 0"
                :to="practiceLink({ source: 'mistakes', paperTitle: paper.title, mode: 'answer', layout: 'scroll', autostart: '1' })"
              >
                <el-button type="warning" plain size="small">磨错题（{{ paper.activeMistakeCount }}）</el-button>
              </NuxtLink>
              <NuxtLink
                :to="practiceLink({ source: 'paper', paperTitle: paper.title, mode: 'review', layout: 'paper', autostart: '1' })"
              >
                <el-button text size="small">背题速览</el-button>
              </NuxtLink>
            </div>
          </article>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.home {
  display: grid;
  gap: 28px;
}

.home--guest {
  max-width: 780px;
  margin: 24px auto 0;
}

.home__alert-body {
  margin: 8px 0 12px;
  font-size: 14px;
}

/* 未登录态 */
.guest-hero {
  text-align: center;
  max-width: 600px;
  margin: 0 auto;
}

.guest-hero__eyebrow {
  display: inline-block;
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--zj-primary-weak);
  color: var(--zj-primary);
  font-size: 12.5px;
  font-weight: 600;
}

.guest-hero__title {
  margin: 14px 0 0;
  font-size: clamp(24px, 4vw, 34px);
  line-height: 1.25;
  color: var(--zj-text);
}

.guest-hero__desc {
  margin: 10px 0 0;
  font-size: 15px;
}

.guest-features {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.guest-features li {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px;
  border-radius: var(--zj-radius);
  background: var(--zj-surface);
  border: 1px solid var(--zj-border);
  box-shadow: var(--zj-shadow-sm);
}

.guest-features strong {
  font-size: 14.5px;
  color: var(--zj-text);
}

.guest-features span {
  font-size: 13px;
  color: var(--zj-text-muted);
  line-height: 1.5;
}

.guest-foot {
  margin: 0;
  text-align: center;
  font-size: 13.5px;
}

/* 管理员卡片 */
.admin-entry__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}

.admin-entry__tag {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--zj-primary-weak);
  color: var(--zj-primary);
  font-size: 12px;
  font-weight: 600;
}

.admin-entry__title {
  margin: 8px 0 4px;
  font-size: 24px;
}

.admin-entry__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.admin-shortcut {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px;
  border-radius: var(--zj-radius);
  border: 1px solid var(--zj-border);
  background: var(--zj-surface-muted);
  color: var(--zj-text);
  transition: border-color 150ms ease, background-color 150ms ease, transform 150ms ease;
}

.admin-shortcut:hover {
  border-color: var(--zj-primary);
  background: var(--zj-primary-weak);
  transform: translateY(-1px);
}

.admin-shortcut strong { font-size: 15px; }
.admin-shortcut span { font-size: 13px; color: var(--zj-text-muted); }
.admin-entry__hint { margin: 16px 0 0; font-size: 13.5px; }

/* 考生通关看板 Hero */
.hero {
  position: relative;
  padding: clamp(20px, 3vw, 28px);
  border-radius: var(--zj-radius-lg);
  background: linear-gradient(135deg, #103e4d 0%, #155e75 55%, #0e7490 100%);
  color: #fff;
  box-shadow: 0 12px 32px rgba(15, 62, 77, 0.18);
  display: grid;
  gap: 22px;
}

.hero__top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
}

.hero__eyebrow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  color: rgba(255, 255, 255, 0.82);
}

.hero__exam-pill {
  padding: 3px 10px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.hero__exam-pill:hover {
  background: rgba(255, 255, 255, 0.24);
}

.hero__title {
  margin: 8px 0 4px;
  font-size: clamp(22px, 3vw, 28px);
  color: #fff;
}

.hero__sub {
  margin: 0;
  font-size: 14.5px;
  color: rgba(255, 255, 255, 0.88);
}

.hero__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.hero__cta {
  --el-button-bg-color: #ffffff;
  --el-button-border-color: #ffffff;
  --el-button-text-color: #0e4759;
  --el-button-hover-bg-color: #f0f9ff;
  --el-button-hover-border-color: #f0f9ff;
  --el-button-hover-text-color: #0e4759;
  font-weight: 600;
}

.hero__secondary {
  --el-button-bg-color: rgba(255, 255, 255, 0.14);
  --el-button-border-color: rgba(255, 255, 255, 0.32);
  --el-button-text-color: #ffffff;
  --el-button-hover-bg-color: rgba(255, 255, 255, 0.24);
  --el-button-hover-border-color: rgba(255, 255, 255, 0.5);
  --el-button-hover-text-color: #ffffff;
}

.hero__metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.metric-box {
  padding: 16px 18px;
  border-radius: var(--zj-radius);
  background: rgba(255, 255, 255, 0.11);
  border: 1px solid rgba(255, 255, 255, 0.18);
  backdrop-filter: blur(8px);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.metric-box__label {
  font-size: 12.5px;
  color: rgba(255, 255, 255, 0.78);
}

.metric-box__value-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.metric-box__value {
  font-size: 26px;
  font-weight: 700;
  line-height: 1.1;
  color: #fff;
}

.metric-box__value span {
  font-size: 14px;
  font-weight: 500;
  opacity: 0.78;
}

.metric-box__value.is-warn {
  color: #fde68a;
}

.metric-box__pct {
  font-size: 14px;
  font-weight: 600;
  color: #a7f3d0;
}

.metric-box__link {
  font-size: 13px;
  color: rgba(255, 255, 255, 0.9);
  font-weight: 500;
}

.metric-box__link:hover {
  color: #fff;
  text-decoration: underline;
}

.metric-bar {
  height: 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.2);
  overflow: hidden;
}

.metric-bar__fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #34d399 0%, #a7f3d0 100%);
  transition: width 300ms ease;
}

.metric-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.metric-chip {
  padding: 2px 8px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
  font-size: 12px;
  transition: background-color 150ms ease;
}

.metric-chip:hover {
  background: rgba(255, 255, 255, 0.28);
  color: #fff;
}

.metric-box__hint {
  margin: 0;
  font-size: 12.5px;
  color: rgba(255, 255, 255, 0.72);
}

.hero-exams {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 96px;
  overflow-y: auto;
}

.hero-exam-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.hero-exam-row__title {
  font-size: 12.5px;
  color: rgba(255, 255, 255, 0.92);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.hero-exam-btn {
  flex-shrink: 0;
  padding: 2px 9px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms ease;
}

.hero-exam-btn:hover {
  background: rgba(255, 255, 255, 0.26);
  color: #fff;
}

.hero-exam-btn--solid {
  background: #fff;
  border-color: #fff;
  color: #0e4759;
  font-weight: 600;
}

.hero-exam-btn--solid:hover {
  background: #f0f9ff;
  color: #0e4759;
}

.hero-exam-btn--muted {
  opacity: 0.65;
  cursor: default;
}

/* 通用区块头 */
.section {
  display: grid;
  gap: 14px;
}

.section__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
}

.section__title {
  margin: 0;
  font-size: 19px;
  color: var(--zj-text);
}

.section__desc {
  margin: 4px 0 0;
  font-size: 13.5px;
}

.section__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

/* 筛选胶囊 */
.filter-pills {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px;
  border-radius: var(--zj-radius-sm);
  background: var(--zj-surface);
  border: 1px solid var(--zj-border);
}

.filter-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 11px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--zj-text-muted);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease, color 150ms ease;
}

.filter-pill span {
  font-size: 12px;
  opacity: 0.78;
}

.filter-pill:hover {
  color: var(--zj-text);
  background: var(--zj-surface-hover);
}

.filter-pill.is-active {
  background: var(--zj-primary);
  color: #fff;
}

/* 真题通关网格 */
.paper-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.paper-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 20px;
  border-radius: var(--zj-radius);
  background: var(--zj-surface);
  border: 1px solid var(--zj-border);
  box-shadow: var(--zj-shadow-sm);
  transition: border-color 160ms ease, box-shadow 160ms ease, transform 160ms ease;
}

.paper-card:hover {
  border-color: var(--zj-primary-border);
  box-shadow: var(--zj-shadow-md);
  transform: translateY(-1px);
}

.paper-card--passed {
  border-top: 3px solid var(--zj-success);
}

.paper-card--warn {
  border-top: 3px solid var(--zj-warning);
}

.paper-card__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.paper-card__title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--zj-text);
  line-height: 1.4;
}

.status-pill {
  flex-shrink: 0;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.status-pill--pass {
  background: var(--zj-success-weak);
  color: var(--zj-success);
  border: 1px solid var(--zj-success-border);
}

.status-pill--gap {
  background: var(--zj-warning-weak);
  color: var(--zj-warning);
  border: 1px solid var(--zj-warning-border);
}

.status-pill--idle {
  background: var(--zj-surface-muted);
  color: var(--zj-text-muted);
  border: 1px solid var(--zj-border);
}

.paper-card__stats {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: end;
  gap: 14px;
  padding: 12px 14px;
  border-radius: var(--zj-radius-sm);
  background: var(--zj-surface-muted);
}

.paper-stat {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.paper-stat--right {
  align-items: flex-end;
}

.paper-stat__label {
  font-size: 12px;
  color: var(--zj-text-muted);
}

.paper-stat__score {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.1;
  color: var(--zj-text-muted);
}

.paper-stat__score.is-pass { color: var(--zj-success); }
.paper-stat__score.is-gap { color: var(--zj-warning); }

.paper-stat__val {
  font-size: 13.5px;
  color: var(--zj-text-regular);
}

.mistake-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 6px;
  font-size: 12.5px;
  font-weight: 600;
}

.mistake-badge--active {
  background: var(--zj-danger-weak);
  color: var(--zj-danger);
}

.mistake-badge--clear {
  background: var(--zj-success-weak);
  color: var(--zj-success);
}

.paper-card__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

/* 最近模拟 */
.recent-strip {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.recent-item {
  padding: 14px 16px;
  border-radius: var(--zj-radius);
  background: var(--zj-surface);
  border: 1px solid var(--zj-border);
  box-shadow: var(--zj-shadow-sm);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.recent-item__top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.recent-item__title {
  font-weight: 600;
  font-size: 14px;
  color: var(--zj-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-item__score {
  font-size: 16px;
  font-weight: 700;
  flex-shrink: 0;
}

.recent-item__score.is-pass { color: var(--zj-success); }
.recent-item__score.is-gap { color: var(--zj-warning); }

.recent-item__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12.5px;
}

/* 正式考试列表 */
.exam-alert { margin-bottom: 12px; }

.exam-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.exam-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid var(--zj-border);
  border-radius: var(--zj-radius-sm);
  background: var(--zj-surface-muted);
}

.exam-item.is-upcoming {
  opacity: 0.85;
}

.exam-item__main {
  flex: 1 1 280px;
  min-width: 0;
}

.exam-item__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.exam-item__title {
  margin: 0;
  font-size: 15.5px;
  font-weight: 600;
}

.exam-item__meta {
  margin: 6px 0 0;
  font-size: 13.5px;
}

.exam-item__actions {
  display: flex;
  gap: 8px;
}

@media (max-width: 900px) {
  .hero__metrics,
  .paper-grid,
  .guest-features,
  .admin-entry__grid {
    grid-template-columns: 1fr;
  }
}
</style>
