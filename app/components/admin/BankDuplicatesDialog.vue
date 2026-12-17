<script setup lang="ts">
import type { BankDuplicateGroup } from '#shared/types'
import { BANK_STATUS_LABELS } from '#shared/types'

const open = defineModel<boolean>({ required: true })
const emit = defineEmits<{ changed: []; edit: [id: string] }>()
const groups = shallowRef<BankDuplicateGroup[]>([])
const selected = ref(new Set<string>())
const page = ref(1)
const pageSize = 8
const busy = ref<'scan' | 'delete' | null>(null)
const error = ref('')
const labels = {
  exact: { text: '完全重复', type: 'success' },
  suspected: { text: '疑似重复', type: 'warning' },
  answer_conflict: { text: '答案冲突', type: 'danger' },
} as const
const counts = computed(() => groups.value.reduce((result, group) => {
  result[group.kind]++
  return result
}, { exact: 0, suspected: 0, answer_conflict: 0 }))
const visibleGroups = computed(() => groups.value.slice((page.value - 1) * pageSize, page.value * pageSize))

async function scan(preselect = true) {
  busy.value = 'scan'
  error.value = ''
  page.value = 1
  groups.value = []
  selected.value = new Set()
  try {
    groups.value = await apiFetch<BankDuplicateGroup[]>('/api/admin/question-bank/duplicates', { silent: true })
    if (preselect) selected.value = new Set(groups.value.flatMap((group) => group.items.filter((item) => item.recommendedDelete).map((item) => item.id)))
  } catch (cause) { error.value = describeApiError(cause, '扫描失败，请重试') }
  finally { busy.value = null }
}
watch(open, (value) => { if (value) void scan() })

function toggle(id: string, value: boolean) {
  if (value) selected.value.add(id)
  else selected.value.delete(id)
}
function editItem(id: string) {
  open.value = false
  emit('edit', id)
}
async function removeSelected() {
  if (busy.value || !selected.value.size) return
  const hasAnswerConflict = groups.value.some((group) => group.kind === 'answer_conflict' && group.items.some((item) => selected.value.has(item.id)))
  const message = `删除选中的 ${selected.value.size} 道题库题目？删除后无法撤销，历史试卷、答卷和成绩不变。`
  busy.value = 'delete'
  try {
    await ElMessageBox.confirm(message + (hasAnswerConflict ? ' 所选题目包含答案冲突，请确认保留题目的答案。' : ''), '删除重复题',
      { type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消' })
  } catch {
    busy.value = null
    return
  }
  error.value = ''
  try {
    const selection = groups.value.map((group) => ({
      revision: group.revision, itemIds: group.items.filter((item) => selected.value.has(item.id)).map((item) => item.id),
    })).filter((group) => group.itemIds.length)
    const result = await apiFetch<{ deletedCount: number }>('/api/admin/question-bank/duplicates', {
      method: 'POST', body: { groups: selection }, silent: true,
    })
    ElMessage.success(`已删除 ${result.deletedCount} 道重复题`)
    emit('changed')
    await scan(false)
  } catch (cause) { error.value = describeApiError(cause, '删除失败，请重新扫描') }
  finally { busy.value = null }
}
</script>

<template>
  <el-dialog v-model="open" title="清理重复题" width="min(1050px, 96vw)" top="4vh" append-to-body
    :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy">
    <el-alert v-if="error" type="error" :closable="false" :title="error" show-icon />
    <StatePanel v-if="busy === 'scan'" state="loading" title="正在扫描全库…" />
    <StatePanel v-else-if="!groups.length && !error" state="empty" title="未发现重复题" />
    <template v-if="groups.length">
      <div class="duplicate-dialog__bar">
        <el-tag v-for="(label, kind) in labels" :key="kind" :type="label.type">{{ label.text }} {{ counts[kind] }} 组</el-tag>
        <span class="zj-muted">每组至少保留一题</span>
      </div>
      <div class="duplicate-dialog__list">
        <section v-for="group in visibleGroups" :key="group.revision" class="duplicate-dialog__group">
          <div class="duplicate-dialog__bar">
            <el-tag size="small" :type="labels[group.kind].type">{{ labels[group.kind].text }}</el-tag>
            <span v-if="group.kind === 'answer_conflict'" class="zj-muted">请先核对标准答案</span>
            <span v-else-if="group.items.filter((item) => item.examCount > 0).length > 1" class="zj-muted">多条已被试卷引用</span>
          </div>
          <div class="duplicate-dialog__comparison">
            <article v-for="item in group.items" :key="item.id" class="duplicate-dialog__item">
              <div class="duplicate-dialog__bar">
                <el-tag size="small" :type="item.status === 'active' ? 'success' : 'info'">{{ BANK_STATUS_LABELS[item.status] }}</el-tag>
                <span class="zj-muted">{{ item.examCount ? '引用于 ' + item.examCount + ' 场考试' : '未被试卷引用' }}</span>
                <span class="zj-muted">{{ formatDateTime(item.createdAt) }} 入库</span>
                <el-button v-if="group.kind === 'answer_conflict'" link type="primary" :disabled="!!busy" @click="editItem(item.id)">核对答案</el-button>
                <el-checkbox v-if="!item.examCount" :model-value="selected.has(item.id)"
                  :disabled="!!busy || (!selected.has(item.id) && group.items.every((other) => other.id === item.id || selected.has(other.id)))"
                  @change="toggle(item.id, $event === true)">删除</el-checkbox>
                <el-tag v-else size="small" type="info">保留</el-tag>
              </div>
              <template v-if="'material' in item.question">
                <p class="duplicate-dialog__material">{{ item.question.material }}</p>
                <AdminQuestionContentView v-for="(child, index) in item.question.questions" :key="index" :question="child" highlight-correct />
              </template>
              <AdminQuestionContentView v-else :question="item.question" highlight-correct />
            </article>
          </div>
        </section>
      </div>
    </template>
    <template #footer>
      <div class="duplicate-dialog__footer">
        <el-pagination v-if="groups.length > pageSize" v-model:current-page="page" :page-size="pageSize"
          :total="groups.length" :disabled="!!busy" :pager-count="5" layout="prev, pager, next" />
        <div class="duplicate-dialog__actions">
          <el-button :disabled="!!busy" @click="scan()">重新扫描</el-button>
          <el-button :disabled="!!busy" @click="open = false">关闭</el-button>
          <el-button type="danger" :loading="busy === 'delete'" :disabled="!!busy || !selected.size" @click="removeSelected">
            删除所选（{{ selected.size }}）
          </el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.duplicate-dialog__bar, .duplicate-dialog__footer, .duplicate-dialog__actions {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
}
.duplicate-dialog__list { max-height: 56vh; overflow-y: auto; margin-top: 14px; }
.duplicate-dialog__group + .duplicate-dialog__group { border-top: 1px solid var(--zj-border); padding-top: 16px; margin-top: 16px; }
.duplicate-dialog__comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 8px; }
.duplicate-dialog__item { min-width: 0; padding: 12px; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); }
.duplicate-dialog__material { white-space: pre-wrap; overflow-wrap: anywhere; }
.duplicate-dialog__actions { margin-inline-start: auto; }
.duplicate-dialog__actions :deep(.el-button + .el-button) { margin-left: 0; }
@media (max-width: 650px) {
  .duplicate-dialog__comparison { grid-template-columns: minmax(0, 1fr); }
}
</style>
