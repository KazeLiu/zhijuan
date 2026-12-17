<script setup lang="ts">
/**
 * 设置试卷题型数量；情景题按组计数，一组含多道子题。
 */
import type { BlueprintDTO, ExamAdminDTO, ExamUpdateRequest } from '#shared/types'
import {
  MAX_QUESTIONS,
  MIN_QUESTIONS,
} from '#shared/constants'

interface Props {
  exam: ExamAdminDTO
  locked?: boolean
}
const props = withDefaults(defineProps<Props>(), { locked: false })
const emit = defineEmits<{ changed: []; 'dirty-change': [dirty: boolean] }>()

const blueprint = reactive<BlueprintDTO>({ ...props.exam.blueprint })
const saving = ref(false)
const saveError = ref('')
const fixedRolling = computed(() => props.exam.blueprint.scoring === 'rolling_fixed')

watch(
  () => props.exam.version,
  () => {
    Object.assign(blueprint, props.exam.blueprint)
  },
)

const total = computed(
  () => blueprint.singleChoice + blueprint.multipleChoice + blueprint.trueFalse + blueprint.fillBlank + blueprint.scenario,
)

const blueprintDirty = computed(() => {
  const before = props.exam.blueprint
  return (
    before.singleChoice !== blueprint.singleChoice
    || before.multipleChoice !== blueprint.multipleChoice
    || before.trueFalse !== blueprint.trueFalse
    || before.fillBlank !== blueprint.fillBlank
    || before.scenario !== blueprint.scenario
    || before.difficulty !== blueprint.difficulty
    || before.extraPrompt !== blueprint.extraPrompt
  )
})

function clampCount(key: 'singleChoice' | 'multipleChoice' | 'trueFalse' | 'fillBlank' | 'scenario'): void {
  const value = Number(blueprint[key])
  blueprint[key] = Number.isFinite(value) ? Math.max(0, Math.min(MAX_QUESTIONS, Math.trunc(value))) : 0
}
watch(() => blueprintDirty.value || saving.value, (value) => emit('dirty-change', value), { immediate: true })

async function saveBlueprint(): Promise<void> {
  saving.value = true
  saveError.value = ''
  try {
    const payload: ExamUpdateRequest = {
      expectedVersion: props.exam.version,
      blueprint: { ...blueprint },
    }
    await apiFetch<ExamAdminDTO>(`/api/admin/exams/${props.exam.id}`, {
      method: 'PATCH',
      body: payload,
      silent: true,
    })
    ElMessage.success('试卷题量已保存')
    emit('changed')
  } catch (error) {
    if (error instanceof ApiClientError && error.code === 'VERSION_CONFLICT') {
      saveError.value = '场次数据已被其他操作更新，请刷新后重试'
      emit('changed')
    } else {
      saveError.value = describeApiError(error, '保存失败')
    }
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-card shadow="never" class="bp">
    <template #header>
      <div class="bp__head">
        <span class="bp__title">试卷题量</span>
        <span v-if="fixedRolling" class="zj-muted bp__total">填空 {{ exam.blueprint.fillBlank }} 道，共 30 空 · 总分 100 分</span>
        <span v-else class="zj-muted bp__total">合计 <strong class="zj-tabular">{{ total }}</strong> 题／组</span>
      </div>
    </template>

    <template v-if="!fixedRolling">
    <div class="bp__counts">
      <label class="bp__field">
        <span class="bp__label">单选题</span>
        <el-input-number
          v-model="blueprint.singleChoice"
          :min="0"
          :max="MAX_QUESTIONS"
          :step="1"
          :disabled="locked"
          @change="clampCount('singleChoice')"
        />
      </label>
      <label class="bp__field">
        <span class="bp__label">多选题</span>
        <el-input-number
          v-model="blueprint.multipleChoice"
          :min="0"
          :max="MAX_QUESTIONS"
          :step="1"
          :disabled="locked"
          @change="clampCount('multipleChoice')"
        />
      </label>
      <label class="bp__field">
        <span class="bp__label">判断题</span>
        <el-input-number
          v-model="blueprint.trueFalse"
          :min="0"
          :max="MAX_QUESTIONS"
          :step="1"
          :disabled="locked"
          @change="clampCount('trueFalse')"
        />
      </label>
      <label class="bp__field">
        <span class="bp__label">填空题</span>
        <el-input-number
          v-model="blueprint.fillBlank"
          :min="0"
          :max="MAX_QUESTIONS"
          :step="1"
          :disabled="locked"
          @change="clampCount('fillBlank')"
        />
      </label>
      <label class="bp__field">
        <span class="bp__label">情景题（组）</span>
        <el-input-number
          v-model="blueprint.scenario"
          :min="0"
          :max="MAX_QUESTIONS"
          :step="1"
          :disabled="locked"
          @change="clampCount('scenario')"
        />
        <span class="zj-muted bp__hint">每组含多道子题，整组抽取，子题各自计分。</span>
      </label>
    </div>

    <el-alert v-if="total < MIN_QUESTIONS || total > MAX_QUESTIONS" type="warning" :closable="false" :title="`题数合计需在 ${MIN_QUESTIONS}–${MAX_QUESTIONS} 之间`" />
    <el-alert v-if="saveError" type="error" :closable="false" show-icon :title="saveError" class="bp__alert" />

    <div class="bp__actions">
      <el-button :loading="saving" :disabled="locked || !blueprintDirty || total < MIN_QUESTIONS || total > MAX_QUESTIONS" @click="saveBlueprint">
        保存题量
      </el-button>
      <span v-if="blueprintDirty" class="zj-muted bp__dirty">题量已修改，请先保存再组卷</span>
    </div>

    </template>
    <slot name="question-bank" />
  </el-card>
</template>

<style scoped>
.bp__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.bp__title {
  font-size: 17px;
  font-weight: 600;
}

.bp__total {
  font-size: 14px;
}

.bp__counts {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 24px;
}

.bp__field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bp__field .el-input-number { width: 100%; }

.bp__label {
  font-size: 15px;
  color: var(--zj-text);
}

.bp__hint {
  font-size: 14px;
  line-height: 1.5;
}

.bp__alert {
  margin-top: 16px;
}

.bp__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 16px;
}

.bp__dirty {
  font-size: 13px;
}
@media (max-width: 768px) {
  .bp__counts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
