<script setup lang="ts">
import type { BankItemDTO, BankQuestionInput, QuestionContentInput } from '#shared/types'
import { BANK_QUESTION_TYPE_LABELS, BANK_STATUS_LABELS } from '#shared/types'
import { MAX_TITLE_CHARS } from '#shared/constants'
const open = defineModel<boolean>({ required: true })
const props = withDefaults(defineProps<{ itemId?: string; intent?: 'view' | 'edit' | 'create'; readOnly?: boolean }>(), { itemId: '', intent: 'view', readOnly: false })
const emit = defineEmits<{ changed: [] }>()
const record = ref<BankItemDTO | null>(null)
const mode = ref<'view' | 'edit' | 'create'>('view')
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const conflict = ref(false)
const baseline = ref('')
const paperTitle = ref('')
const form = reactive<BankQuestionInput>(newBankQuestionInput())
let request = 0

const scenario = computed(() => form.scenario ?? null)
const isScenario = computed(() => form.type === 'scenario')

function fill(item: BankItemDTO) {
  Object.assign(form, JSON.parse(JSON.stringify({
    type: item.type, stem: item.stem, options: item.options, answerDefinition: item.answerDefinition,
    explanation: item.explanation, scenario: item.scenario ?? null,
    knowledgePoint: item.knowledgePoint, difficulty: item.difficulty, sourceRefs: item.sourceRefs,
  })) as BankQuestionInput)
  form.answerDefinition.blanks = form.answerDefinition.blanks.map((blank) => ({
    ...blank, acceptedAnswers: blank.acceptedAnswers.slice(0, 1), caseSensitive: false,
  }))
  baseline.value = JSON.stringify(form)
}
function handleError(cause: unknown, fallback: string) {
  const fields = Object.values(readFieldErrors(cause))
  error.value = fields.length ? fields.join('；') : describeApiError(cause, fallback)
  if (cause instanceof ApiClientError) conflict.value = cause.code === 'VERSION_CONFLICT'
}
async function load(id = props.itemId, intent = props.intent) {
  const token = ++request
  loading.value = true; error.value = ''; conflict.value = false; record.value = null
  paperTitle.value = ''
  mode.value = intent
  if (intent === 'create') {
    Object.assign(form, newBankQuestionInput())
    baseline.value = JSON.stringify(form); loading.value = false
    return
  }
  try {
    const result = await apiFetch<BankItemDTO>(`/api/admin/question-bank/${encodeURIComponent(id)}`, { silent: true })
    if (token !== request) return
    record.value = result; fill(result)
  } catch (cause) { if (token === request) handleError(cause, '无法加载题目') }
  finally { if (token === request) loading.value = false }
}
watch([open, () => props.itemId, () => props.intent], ([visible]) => {
  if (visible) void load()
  else { ++request; loading.value = false }
}, { immediate: true })

const dirty = computed(() => open.value && mode.value !== 'view' && JSON.stringify(form) !== baseline.value)
async function allowDiscard(): Promise<boolean> {
  if (!dirty.value) return true
  try {
    await ElMessageBox.confirm('放弃这道题尚未保存的修改？', '未保存的内容', { confirmButtonText: '放弃修改', cancelButtonText: '继续编辑', type: 'warning' })
    return true
  } catch { return false }
}
async function beforeClose(done: () => void) { if (!busy.value && await allowDiscard()) done() }
onBeforeRouteLeave(async () => !open.value || (!busy.value && await allowDiscard()))
onBeforeRouteUpdate(async (to, from) => !open.value || (!busy.value && (to.query.itemId === from.query.itemId || await allowDiscard())))

/** 换题型时整块替换内容，避免把选择题选项带到填空题里。 */
function changeBankType(value: BankQuestionInput['type']) {
  const next = newBankQuestionInput(value)
  Object.assign(form, { ...next, knowledgePoint: form.knowledgePoint })
}
function updateContent(value: QuestionContentInput) {
  Object.assign(form, { type: value.type as BankQuestionInput['type'], stem: value.stem, options: value.options,
    answerDefinition: value.answerDefinition, explanation: value.explanation })
}
function updateMaterial(value: string) {
  if (scenario.value) form.scenario = { ...scenario.value, material: value }
}
function updateChild(index: number, value: QuestionContentInput) {
  if (!scenario.value) return
  form.scenario = { ...scenario.value, questions: scenario.value.questions.map((child, position) => position === index ? { ...value, type: 'single_choice' } : child) }
}
function addChild() {
  if (!scenario.value) return
  form.scenario = { ...scenario.value, questions: [...scenario.value.questions, newQuestionContent('single_choice')] }
}
function removeChild(index: number) {
  if (!scenario.value || scenario.value.questions.length <= 1) return
  form.scenario = { ...scenario.value, questions: scenario.value.questions.filter((_, position) => position !== index) }
}

async function save() {
  if (busy.value) return
  busy.value = true; error.value = ''; conflict.value = false
  try {
    const id = record.value?.id
    const result = await apiFetch<BankItemDTO>(id ? `/api/admin/question-bank/${id}` : '/api/admin/question-bank', {
      method: id ? 'PUT' : 'POST', body: id ? { expectedVersion: record.value!.version, question: form } : form, silent: true,
    })
    record.value = result; fill(result); mode.value = 'view'
    ElMessage.success(result.status === 'disabled' ? '已保存，题目仍为停用状态' : '已保存，可直接用于组卷')
    emit('changed')
  } catch (cause) { handleError(cause, '保存题目失败') }
  finally { busy.value = false }
}
async function addPaperSource() {
  const item = record.value
  const title = paperTitle.value.trim().normalize('NFC')
  if (!item || !title || busy.value) return
  busy.value = true; error.value = ''; conflict.value = false
  try {
    const result = await apiFetch<{ added: number }>('/api/admin/question-bank/paper-sources', {
      method: 'POST', body: { title, items: [{ id: item.id, version: item.version }] }, silent: true,
    })
    if (!item.paperSources.includes(title)) item.paperSources.push(title)
    paperTitle.value = ''
    ElMessage.success(result.added ? '已添加原卷来源' : '这道题已有该原卷来源')
    emit('changed')
  } catch (cause) { handleError(cause, '添加原卷来源失败') }
  finally { busy.value = false }
}
async function changeState(action: 'enable' | 'disable' | 'delete') {
  const item = record.value
  if (!item || busy.value) return
  if (action === 'delete') {
    try { await ElMessageBox.confirm('删除后不可恢复，已复制到考试的试题不受影响。', '删除题库题目', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }) }
    catch { return }
  }
  busy.value = true; error.value = ''; conflict.value = false
  try {
    if (action === 'delete') {
      await apiFetch(`/api/admin/question-bank/${item.id}`, { method: 'DELETE', query: { expectedVersion: item.version }, silent: true })
      open.value = false
    } else {
      const result = await apiFetch<BankItemDTO>(`/api/admin/question-bank/${item.id}/${action}`, { method: 'POST', body: { expectedVersion: item.version }, silent: true })
      record.value = result; fill(result)
    }
    ElMessage.success(action === 'enable' ? '已启用，可用于组卷' : action === 'disable' ? '已停用，不再参与组卷' : '已删除')
    emit('changed')
  } catch (cause) { handleError(cause, '操作失败') }
  finally { busy.value = false }
}
async function loadLatest() { if (await allowDiscard()) await load(record.value?.id ?? props.itemId, 'view') }
/** 情景题的 stem 就是材料本身，普通题才交给内容视图渲染。 */
const asContent = (value: BankItemDTO | BankQuestionInput): QuestionContentInput => ({
  ...value, type: value.type as QuestionContentInput['type'],
})
</script>

<template>
  <el-drawer v-model="open" :title="mode === 'create' ? '新增题目' : mode === 'edit' ? '编辑题目' : '题目详情'"
    size="min(820px, 96vw)" :before-close="beforeClose" :close-on-click-modal="false" append-to-body>
    <StatePanel v-if="loading" state="loading" title="正在读取题目…" />
    <el-alert v-if="error" type="error" :closable="false" :title="error" show-icon class="bank-drawer__notice" />
    <div v-if="conflict" class="bank-drawer__notice">
      <p>本地表单已保留；可先复制内容，再载入服务器版本。</p>
      <el-input :model-value="JSON.stringify(form, null, 2)" type="textarea" :rows="4" readonly aria-label="可复制的本地题目内容" />
      <el-button @click="loadLatest">载入服务器版本</el-button>
    </div>
    <el-button v-if="!loading && error && !record && mode !== 'create'" @click="load()">重试</el-button>
    <template v-if="!loading && (record || mode === 'create')">
      <template v-if="mode === 'view' && record">
        <div class="bank-drawer__meta"><el-tag>{{ BANK_STATUS_LABELS[record.status] }}</el-tag><span>v{{ record.version }}</span></div>
        <div v-if="record.paperSources.length" class="bank-drawer__paper">
          <span class="zj-muted">原卷来源</span>
          <el-tag v-for="title in record.paperSources" :key="title" type="info" effect="plain">{{ title }}</el-tag>
        </div>
        <template v-if="record.scenario">
          <h3>情景材料</h3>
          <p class="bank-drawer__material">{{ record.scenario.material }}</p>
          <p class="zj-muted">共 {{ record.scenario.questions.length }} 道子题 · 整组抽取、分别计分</p>
          <div class="bank-drawer__children">
            <section v-for="(child, index) in record.scenario.questions" :key="index" class="bank-drawer__child">
              <h4 class="bank-drawer__child-title">第 {{ index + 1 }} 道子题</h4>
              <AdminQuestionContentView :question="child" highlight-correct />
            </section>
          </div>
        </template>
        <AdminQuestionContentView v-else :question="asContent(record)" highlight-correct class="bank-drawer__question" />
        <NuxtLink v-if="record.originExamId" :to="`/admin/exams/${record.originExamId}`">查看来源场次</NuxtLink>
        <h3>作答表现</h3>
        <p class="zj-muted">按各场实际交卷人次累计，错误率为未满分人次占比；包含未作答，人工最终分优先。</p>
        <el-descriptions :column="2" border>
          <el-descriptions-item label="交卷人次">{{ record.mistakeStats.sampleSize }}</el-descriptions-item>
          <el-descriptions-item label="错误率">{{ record.mistakeStats.errorRate === null ? '—' : `${(record.mistakeStats.errorRate * 100).toFixed(1)}%` }}</el-descriptions-item>
          <el-descriptions-item label="满分">{{ record.mistakeStats.correctCount }}</el-descriptions-item>
          <el-descriptions-item label="部分得分">{{ record.mistakeStats.partialCount }}</el-descriptions-item>
          <el-descriptions-item label="作答零分">{{ record.mistakeStats.zeroCount }}</el-descriptions-item>
          <el-descriptions-item label="未作答零分">{{ record.mistakeStats.unansweredCount }}</el-descriptions-item>
        </el-descriptions>
        <p v-if="record.mistakeStats.sampleSize === 0" class="zj-muted">暂无交卷数据</p>
        <el-tag v-else-if="record.mistakeStats.isErrorProne" type="danger">错题</el-tag>
      </template>
      <el-form v-else label-position="top" :disabled="busy">
        <el-form-item v-if="record && !readOnly" label="原卷来源">
          <div class="bank-drawer__source-field">
            <div v-if="record.paperSources.length" class="bank-drawer__paper bank-drawer__paper--edit">
              <el-tag v-for="title in record.paperSources" :key="title" type="info" effect="plain">{{ title }}</el-tag>
            </div>
            <div class="bank-drawer__source-add">
              <el-input v-model="paperTitle" :maxlength="MAX_TITLE_CHARS" placeholder="输入原卷名称"
                aria-label="要添加的原卷名称" @keydown.enter.prevent="addPaperSource" />
              <el-button :disabled="busy || !paperTitle.trim()" @click="addPaperSource">添加来源</el-button>
            </div>
          </div>
        </el-form-item>
        <el-form-item label="题型">
          <el-select :model-value="form.type" style="width: 100%" @update:model-value="changeBankType">
            <el-option v-for="(label, type) in BANK_QUESTION_TYPE_LABELS" :key="type" :label="label" :value="type" />
          </el-select>
        </el-form-item>
        <template v-if="isScenario">
          <el-form-item label="情景材料">
            <el-input :model-value="scenario?.material ?? ''" type="textarea" :rows="6" maxlength="20000" show-word-limit
              @update:model-value="updateMaterial" />
          </el-form-item>
          <el-form-item :label="`子题（共 ${scenario?.questions.length ?? 0} 道，各自单选并单独计分）`">
            <div class="bank-drawer__children">
              <section v-for="(child, index) in scenario?.questions ?? []" :key="index" class="bank-drawer__child">
                <div class="bank-drawer__child-head">
                  <strong>第 {{ index + 1 }} 道子题</strong>
                  <el-button text type="danger" :disabled="(scenario?.questions.length ?? 0) <= 1" @click="removeChild(index)">删除子题</el-button>
                </div>
                <AdminQuestionContentFields :model-value="child" allowed-type="single_choice"
                  @update:model-value="updateChild(index, $event)" />
              </section>
              <el-button text type="primary" @click="addChild">添加子题</el-button>
            </div>
          </el-form-item>
        </template>
        <AdminQuestionContentFields v-else :model-value="asContent(form)" :allowed-type="asContent(form).type" @update:model-value="updateContent" />
      </el-form>
    </template>
    <template #footer>
      <div class="bank-drawer__actions">
        <el-button :disabled="busy" @click="beforeClose(() => open = false)">关闭</el-button>
        <template v-if="!readOnly && !loading">
          <el-button v-if="mode !== 'view'" type="primary" :loading="busy" @click="save">{{ record?.status === 'disabled' ? '保存并保持停用' : '保存' }}</el-button>
          <template v-else-if="record">
            <el-button :disabled="busy" @click="mode = 'edit'">编辑</el-button>
            <el-button :disabled="busy" type="danger" plain @click="changeState('delete')">删除</el-button>
            <el-button v-if="record.status === 'active'" :loading="busy" @click="changeState('disable')">停用</el-button>
            <el-button v-else type="primary" :loading="busy" @click="changeState('enable')">启用</el-button>
          </template>
        </template>
      </div>
    </template>
  </el-drawer>
</template>
<style scoped>
.bank-drawer__notice { margin-bottom: 16px; }
.bank-drawer__meta, .bank-drawer__actions { display: flex; align-items: center; gap: 12px; }
.bank-drawer__meta { flex-wrap: wrap; }
.bank-drawer__paper { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-block: 12px; }
.bank-drawer__paper :deep(.el-tag) { max-width: 100%; height: auto; white-space: normal; overflow-wrap: anywhere; }
.bank-drawer__paper--edit { margin-block: 0 8px; }
.bank-drawer__source-field { width: 100%; }
.bank-drawer__source-add { display: flex; gap: 8px; align-items: center; }
.bank-drawer__question { margin-block: 16px; }
.bank-drawer__actions { justify-content: safe flex-end; overflow-x: auto; }
.bank-drawer__material { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.7; padding: 12px; background: var(--zj-surface-muted); border-radius: var(--zj-radius); }
.bank-drawer__children { width: 100%; display: grid; gap: 16px; }
.bank-drawer__child { padding: 16px; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); }
.bank-drawer__child-title { margin: 0 0 8px; font-size: 14px; font-weight: 600; }
.bank-drawer__child-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
</style>
