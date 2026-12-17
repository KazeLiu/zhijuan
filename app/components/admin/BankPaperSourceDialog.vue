<script setup lang="ts">
import { MAX_TITLE_CHARS } from '#shared/constants'
import { BANK_QUESTION_TYPE_LABELS, PAPER_SOURCE_BATCH_LIMIT, type PaperSourceMatch } from '#shared/types'
import { reviewPaperSources } from '~/utils/paperSourceReview'

const open = defineModel<boolean>({ required: true })
const emit = defineEmits<{ changed: [] }>()
const form = reactive({ title: '', questions: '' })
const first = shallowRef<PaperSourceMatch[] | null>(null)
const second = shallowRef<PaperSourceMatch[] | null>(null)
const rows = computed(() => first.value && second.value ? reviewPaperSources(first.value, second.value) : [])
const selected = ref<boolean[]>([])
const previewPage = ref(1)
const pageSize = 10
const busy = ref<'first' | 'second' | 'save' | null>(null)
const error = ref('')
const endpoint = '/api/admin/question-bank/paper-sources'
const matched = computed(() => rows.value.filter((row) => row.state === 'confirmed').length)
const differences = computed(() => rows.value.filter((row) => row.state === 'different').length)
const chosen = computed(() => {
  const items = new Map<string, number>()
  rows.value.forEach((row, index) => {
    const candidate = selected.value[index] ? row.candidate : undefined
    if (candidate) items.set(candidate.id, candidate.version)
  })
  return [...items].map(([id, version]) => ({ id, version }))
})

watch(form, () => { first.value = null; second.value = null; selected.value = []; error.value = '' })

async function match() {
  if (busy.value || !form.title.trim() || !form.questions.trim()) return
  const retrySecond = !!first.value && !second.value
  if (!retrySecond) first.value = null
  second.value = null
  busy.value = retrySecond ? 'second' : 'first'
  error.value = ''
  selected.value = []
  previewPage.value = 1
  const body = { ...form }
  try {
    if (!retrySecond) {
      first.value = (await apiFetch<{ rows: PaperSourceMatch[] }>(endpoint, { method: 'POST', body, silent: true })).rows
    }
    busy.value = 'second'
    second.value = (await apiFetch<{ rows: PaperSourceMatch[] }>(endpoint, { method: 'POST', body, silent: true })).rows
    selected.value = rows.value.map((row) => row.state === 'confirmed')
  } catch (cause) {
    error.value = (busy.value === 'second' ? '第二次核对失败：' : '第一次整理失败：') + describeApiError(cause, '请缩小本批题量后重试')
  }
  finally { busy.value = null }
}

async function save() {
  if (busy.value || !chosen.value.length) return
  busy.value = 'save'
  error.value = ''
  try {
    const result = await apiFetch<{ added: number }>(endpoint,
      { method: 'POST', body: { title: form.title, items: chosen.value }, silent: true })
    ElMessage.success(result.added ? '已给 ' + result.added + ' 道题追加原卷来源' : '所选题目已有该原卷来源')
    emit('changed')
    form.questions = ''
  } catch (cause) { error.value = describeApiError(cause, '保存原卷来源失败') }
  finally { busy.value = null }
}
</script>

<template>
  <el-dialog v-model="open" title="AI 归类" width="min(920px, 96vw)" top="5vh" append-to-body
    :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy">
    <el-form label-position="top" :disabled="!!busy" @submit.prevent="match">
      <el-form-item label="试卷名称">
        <el-input v-model="form.title" :maxlength="MAX_TITLE_CHARS" placeholder="例如：2025 年安全知识考试 A 卷" />
      </el-form-item>
      <el-form-item label="试卷原文">
        <el-input v-model="form.questions" type="textarea" :rows="6" :maxlength="PAPER_SOURCE_BATCH_LIMIT" show-word-limit
          placeholder="粘贴完整的题干、选项和情景材料，无需答案" />
        <span class="zj-muted">小模型建议每批 5–15 道；情景材料和子题一起粘贴</span>
      </el-form-item>
    </el-form>
    <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" />
    <p v-if="busy === 'first' || busy === 'second'" class="zj-muted" role="status">
      {{ busy === 'first' ? '正在整理第 1 / 2 遍' : '第一遍已完成，正在独立核对第 2 / 2 遍' }}
    </p>
    <div v-if="rows.length" class="paper-source__preview">
      <div class="paper-source__bar" aria-live="polite">
        <span>第 1 遍 {{ first?.length }} 项 · 第 2 遍 {{ second?.length }} 项</span>
        <span>两遍一致并匹配 {{ matched }} 项</span>
        <span>两遍有差异 {{ differences }} 项</span>
        <span>未唯一匹配 {{ rows.length - matched - differences }} 项</span>
      </div>
      <div class="paper-source__list">
        <section v-for="(row, offset) in rows.slice((previewPage - 1) * pageSize, previewPage * pageSize)"
          :key="(previewPage - 1) * pageSize + offset" class="paper-source__row">
          <p class="paper-source__text">{{ row.first?.label ?? row.second?.label }}</p>
          <el-checkbox v-if="row.candidate" v-model="selected[(previewPage - 1) * pageSize + offset]" :disabled="!!busy">
            归档 {{ BANK_QUESTION_TYPE_LABELS[row.candidate.type] }}
          </el-checkbox>
          <div v-else class="paper-source__bar">
            <span class="zj-muted">{{ row.state === 'different' ? '两遍有差异' : '未唯一匹配' }}</span>
            <NuxtLink :to="{ path: '/admin/question-bank', query: { q: row.first?.search || row.second?.search || undefined } }"
              target="_blank">新标签页搜索题目</NuxtLink>
          </div>
          <details v-if="row.state === 'different'">
            <summary>对照两遍结果</summary>
            <p class="paper-source__candidate paper-source__text">第一遍：{{ row.first?.label ?? '未出现' }}</p>
            <p class="paper-source__candidate paper-source__text">第二遍：{{ row.second?.label ?? '未出现' }}</p>
          </details>
        </section>
      </div>
      <el-pagination v-if="rows.length > pageSize" v-model:current-page="previewPage" :page-size="pageSize"
        :total="rows.length" :disabled="!!busy" :pager-count="5" layout="prev, pager, next" />
    </div>
    <template #footer>
      <el-button :disabled="!!busy" @click="open = false">关闭</el-button>
      <el-button :loading="busy === 'first' || busy === 'second'" :disabled="!!busy || !form.title.trim() || !form.questions.trim()"
        :type="rows.length ? 'default' : 'primary'" @click="match">
        {{ rows.length ? '重新双跑' : first && !second ? '重试第二遍' : '双跑并匹配' }}
      </el-button>
      <el-button v-if="rows.length" type="primary" :disabled="!!busy || !chosen.length" :loading="busy === 'save'" @click="save">
        保存来源（{{ chosen.length }} 题）
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.paper-source__preview { display: grid; gap: 12px; margin-top: 16px; }
.paper-source__bar { display: flex; gap: 16px; flex-wrap: wrap; font-variant-numeric: tabular-nums; }
.paper-source__list { max-height: 34vh; overflow: auto; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); }
.paper-source__row { display: grid; gap: 8px; padding: 12px; }
.paper-source__row + .paper-source__row { border-top: 1px solid var(--zj-border); }
.paper-source__text { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
.paper-source__candidate { margin-top: 8px; overflow-wrap: anywhere; }
</style>
