<script setup lang="ts">
import type { BankApplyRequest, BankAvailabilityDTO, BankFilters, ExamAdminDTO } from '#shared/types'
import { BANK_QUESTION_TYPE_LABELS, BANK_QUESTION_TYPES } from '#shared/types'
const props = withDefaults(defineProps<{ exam: ExamAdminDTO; locked?: boolean }>(), { locked: false })
const emit = defineEmits<{ changed: [] }>()
const filters = ref<BankFilters>({})
const counts = ref<BankAvailabilityDTO | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const pickerOpen = ref(false)
const manualVersion = ref(0)
const fixedRolling = computed(() => props.exam.blueprint.scoring === 'rolling_fixed')

const rows = computed(() => BANK_QUESTION_TYPES.map((type) => ({
  type,
  label: type === 'scenario' ? '情景题（组）' : BANK_QUESTION_TYPE_LABELS[type],
  required: counts.value?.required[type] ?? 0,
  available: counts.value?.available[type] ?? 0,
  missing: counts.value?.missing[type] ?? 0,
})))
const requiredTotal = computed(() => Object.values(counts.value?.required ?? {}).reduce((sum, value) => sum + value, 0))
const shortage = computed(() => Object.values(counts.value?.missing ?? {}).some((value) => value > 0))

async function load() {
  loading.value = true; error.value = ''
  try {
    counts.value = await apiFetch<BankAvailabilityDTO>(`/api/admin/exams/${props.exam.id}/question-bank-availability`, {
      query: { ...bankFilterQuery(filters.value) }, silent: true,
    })
  } catch (cause) { error.value = describeApiError(cause, '无法读取题库可用题数') }
  finally { loading.value = false }
}
watch([() => props.exam.version, () => filters.value.mistakeTopN], () => {
  void load()
})
onMounted(load)

async function apply(payload: BankApplyRequest) {
  if (busy.value) return
  busy.value = true; error.value = ''
  try {
    await apiFetch(`/api/admin/exams/${props.exam.id}/questions/from-bank`, { method: 'POST', body: payload, silent: true })
    ElMessage.success(payload.mode === 'random' ? '已从题库组成固定试卷' : '已追加题目并重新配分')
    emit('changed'); await load()
  } catch (cause) {
    const details = cause instanceof ApiClientError ? cause.details as BankAvailabilityDTO & { itemId?: string } : null
    if (cause instanceof ApiClientError && cause.code === 'QUESTION_BANK_SHORTAGE' && details) counts.value = details
    error.value = describeApiError(cause, '组卷失败，原试题与所选条件已保留')
  } finally { busy.value = false }
}
async function random() {
  try {
    await ElMessageBox.confirm('将替换本场全部试题，确定随机组卷？', '随机组卷', { type: 'warning', confirmButtonText: '组卷', cancelButtonText: '取消' })
  } catch { return }
  await apply({ mode: 'random', expectedVersion: props.exam.version, filters: filters.value })
}
function openPicker() { manualVersion.value = props.exam.version; pickerOpen.value = true }
</script>

<template>
  <section class="bank-apply">
    <h3>从题库组卷</h3>
    <p class="zj-muted">情景题按整组入库、整组抽取，组内各子题单独计分。</p>
    <AdminBankMistakeRange v-model="filters.mistakeTopN" :disabled="locked || busy" />
    <el-alert v-if="error" type="error" :closable="false" :title="error" show-icon class="bank-apply__notice" />
    <AdminRollingPaperRules v-if="fixedRolling" :availability="counts" show-availability />
    <el-table v-else :data="rows" size="small" class="bank-apply__table">
      <el-table-column prop="label" label="题型" />
      <el-table-column prop="required" label="所需" width="90" />
      <el-table-column label="可用条目" width="110">
        <template #default="{ row }">{{ loading ? '…' : row.available }}</template>
      </el-table-column>
      <el-table-column label="缺少" width="90">
        <template #default="{ row }"><span :class="{ 'bank-apply__short': row.missing > 0 }">{{ row.missing }}</span></template>
      </el-table-column>
    </el-table>
    <p v-if="!fixedRolling && counts && shortage" class="bank-apply__hint">
      {{ filters.mistakeTopN === undefined
        ? '可用条目不足，可调整题型数量，或去题库补充题目。'
        : '错题范围不足以满足题型数量；可扩大排名范围、调整题数或关闭错题集选项。' }}
    </p>
    <div class="bank-apply__actions">
      <el-button :disabled="loading" @click="load">查看可用题数</el-button>
      <el-button :disabled="locked || busy || !requiredTotal" @click="random">随机组卷（替换整卷）</el-button>
      <el-button v-if="!fixedRolling" type="primary" :disabled="locked || busy" @click="openPicker">手动挑题（追加）</el-button>
      <NuxtLink to="/admin/question-bank"><el-button text type="primary">管理题库</el-button></NuxtLink>
    </div>
    <AdminBankPickerDialog v-model="pickerOpen" :exam="exam" :expected-version="manualVersion" :initial-filters="filters"
      :locked="locked" @applied="emit('changed')" @clear-error="error = ''" />
  </section>
</template>

<style scoped>
.bank-apply { display: grid; gap: 12px; }
.bank-apply h3 { margin: 0; }
.bank-apply__notice { margin: 0; }
.bank-apply__table { margin-top: 4px; }
.bank-apply__short { color: var(--zj-danger); font-weight: 600; }
.bank-apply__hint { margin: 0; color: var(--zj-danger); }
.bank-apply__actions { display: flex; flex-wrap: wrap; gap: 12px; }
</style>
