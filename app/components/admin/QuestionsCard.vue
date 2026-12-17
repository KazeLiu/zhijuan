<script setup lang="ts">
/**
 * 题目编辑（契约 §9.2 / §10.5）：
 * 列表 + 新增 + 编辑 + 上移/下移 + 删除，整体 PUT 保存；配分只读展示服务端结果。
 * 情景题叶子：材料与组信息由题库整组抽取写入，这里只能改题干/选项/答案/解析，删除按整组。
 */
import type {
  AnswerDefinition,
  ExamAdminDTO,
  QuestionAdminDTO,
  QuestionDraftInput,
  QuestionOption,
  QuestionType,
  ScenarioContext,
  SourceRef,
} from '#shared/types'
import {
  MAX_BLANK_ANSWER_CHARS,
  MAX_EXPLANATION_CHARS,
  MAX_OPTION_TEXT_CHARS,
  MAX_QUESTIONS,
  MAX_STEM_CHARS,
} from '#shared/constants'
import { QUESTION_TYPE_LABELS } from '#shared/types'

const MIN_CHOICE_OPTIONS = 2
const MAX_CHOICE_OPTIONS = 26

interface Props {
  exam: ExamAdminDTO
  locked?: boolean
  /** 暂停态：题干/选项/答案/解析与排序可改，增删题目与改题型锁定（EXAM_STRUCTURE_LOCKED） */
  structureLocked?: boolean
}
const props = withDefaults(defineProps<Props>(), { locked: false, structureLocked: false })
const emit = defineEmits<{ changed: []; 'dirty-change': [dirty: boolean] }>()
const fixedRolling = computed(() => props.exam.blueprint.scoring === 'rolling_fixed')

interface DraftQuestion {
  /** 服务端已有题目的 id；新增为 undefined */
  id?: string
  type: QuestionType
  stem: string
  options: QuestionOption[]
  answerDefinition: AnswerDefinition
  explanation: string
  sourceRefs: SourceRef[]
  /** 情景题叶子：来自题库整组抽取，保存时原样保留 */
  scenario?: ScenarioContext | null
  /** 仅展示：服务端配分 */
  maxScoreUnits: number
}

const drafts = ref<DraftQuestion[]>([])
const originalSignature = ref('')
const saving = ref(false)
const dialogOpen = ref(false)
const saveError = ref('')
const fieldErrors = ref<Record<string, string>>({})
const baseVersion = ref(props.exam.version)
const serverConflict = ref(false)

function toDraft(question: QuestionAdminDTO): DraftQuestion {
  return {
    id: question.id,
    type: question.type,
    stem: question.stem,
    options: question.options.map((option) => ({ ...option })),
    answerDefinition: {
      correctOptionIds: [...question.answerDefinition.correctOptionIds],
      blanks: question.answerDefinition.blanks.map((blank) => ({
        id: blank.id,
        acceptedAnswers: [...blank.acceptedAnswers],
        caseSensitive: false,
      })),
    },
    explanation: question.explanation,
    sourceRefs: question.sourceRefs.map((ref) => ({ ...ref })),
    scenario: question.scenario ?? null,
    maxScoreUnits: question.maxScoreUnits,
  }
}

function syncFromExam(exam: ExamAdminDTO = props.exam): void {
  drafts.value = exam.questions.map(toDraft)
  originalSignature.value = signatureOf(drafts.value)
  baseVersion.value = exam.version
  serverConflict.value = false
  saveError.value = ''
}

function signatureOf(list: DraftQuestion[]): string {
  return JSON.stringify(
    list.map((item) => ({
      id: item.id ?? '',
      type: item.type,
      stem: item.stem,
      options: item.options,
      answerDefinition: item.answerDefinition,
      explanation: item.explanation,
      sourceRefs: item.sourceRefs,
      scenario: item.scenario ?? null,
    })),
  )
}

const dirty = computed(() => signatureOf(drafts.value) !== originalSignature.value)
watch(() => dirty.value || dialogOpen.value || saving.value, (value) => emit('dirty-change', value), { immediate: true })
watch(() => props.exam.version, (version, previousVersion) => {
  if (previousVersion === undefined || (!dirty.value && !dialogOpen.value)) {
    syncFromExam()
  } else if (signatureOf(props.exam.questions.map(toDraft)) !== originalSignature.value) {
    serverConflict.value = true
    saveError.value = '服务器题目已发生变化，本地修改已保留。请先复制需要的内容，再放弃修改以载入服务器题目。'
  } else {
    // 其他卡片只改了场次信息，题目草稿继续保留。
    baseVersion.value = version
  }
}, { immediate: true })

const editingIndex = ref(-1)
const dialogError = ref('')
const dialogFieldErrors = ref<Record<string, string>>({})
const form = reactive<DraftQuestion>({
  type: 'single_choice',
  stem: '',
  options: [],
  answerDefinition: { correctOptionIds: [], blanks: [] },
  explanation: '',
  sourceRefs: [],
  scenario: null,
  maxScoreUnits: 0,
})

const isEditing = computed(() => editingIndex.value >= 0)
const dialogTitle = computed(() => (isEditing.value ? `编辑第 ${editingIndex.value + 1} 题` : '新增题目'))
/** 情景题叶子固定单选，不允许单独改题型 */
const editingScenario = computed(() => Boolean(form.scenario))
const typeLocked = computed(() => props.structureLocked || editingScenario.value || fixedRolling.value)

function openCreate(): void {
  editingIndex.value = -1
  dialogError.value = ''
  dialogFieldErrors.value = {}
  form.id = undefined
  form.type = 'single_choice'
  form.stem = ''
  form.options = newQuestionContent().options
  form.answerDefinition = { correctOptionIds: [], blanks: [] }
  form.explanation = ''
  form.sourceRefs = []
  form.scenario = null
  form.maxScoreUnits = 0
  dialogOpen.value = true
}

function openEdit(index: number): void {
  const target = drafts.value[index]
  if (!target) return
  editingIndex.value = index
  dialogError.value = ''
  dialogFieldErrors.value = {}
  form.id = target.id
  form.type = target.type
  form.stem = target.stem
  form.options = target.options.map((option) => ({ ...option }))
  form.answerDefinition = {
    correctOptionIds: [...target.answerDefinition.correctOptionIds],
    blanks: target.answerDefinition.blanks.map((blank) => ({
      id: blank.id,
      acceptedAnswers: [...blank.acceptedAnswers],
      caseSensitive: false,
    })),
  }
  form.explanation = target.explanation
  form.sourceRefs = target.sourceRefs.map((ref) => ({ ...ref }))
  form.scenario = target.scenario ?? null
  form.maxScoreUnits = target.maxScoreUnits
  dialogOpen.value = true
}

function validateForm(): Record<string, string> {
  const errors: Record<string, string> = {}
  if (!form.stem.trim()) errors.stem = '题干不能为空'
  if (form.stem.trim().length > MAX_STEM_CHARS) errors.stem = `题干最多 ${MAX_STEM_CHARS} 字`
  if (form.explanation.trim().length > MAX_EXPLANATION_CHARS) errors.explanation = `解析最多 ${MAX_EXPLANATION_CHARS} 字`

  if (form.type === 'single_choice' || form.type === 'multiple_choice' || form.type === 'true_false') {
    if (form.options.length < MIN_CHOICE_OPTIONS || form.options.length > MAX_CHOICE_OPTIONS) {
      errors.options = `选择题需要 ${MIN_CHOICE_OPTIONS}–${MAX_CHOICE_OPTIONS} 个选项`
    }
    if (form.options.some((option) => !option.text.trim())) errors.options = '选项内容不能为空'
    if (form.options.some((option) => option.text.trim().length > MAX_OPTION_TEXT_CHARS)) {
      errors.options = `每个选项最多 ${MAX_OPTION_TEXT_CHARS} 字`
    }
    const correct = form.answerDefinition.correctOptionIds
    if (form.type === 'single_choice' && correct.length !== 1) errors.correct = '单选题需恰好 1 个正确选项'
    if (form.type === 'true_false' && correct.length !== 1) errors.correct = '判断题需选择「正确」或「错误」'
    if (form.type === 'multiple_choice' && correct.length < 2) errors.correct = '多选题至少需要 2 个正确答案'
  }

  if (form.type === 'fill_blank') {
    if (form.answerDefinition.blanks.length === 0) errors.blanks = '填空题至少 1 个空'
    form.answerDefinition.blanks.forEach((blank, index) => {
      const answers = blank.acceptedAnswers.map((item) => item.trim()).filter(Boolean)
      if (answers.length === 0) errors.blanks = `第 ${index + 1} 空需要填写标准答案`
      if (answers.some((item) => item.length > MAX_BLANK_ANSWER_CHARS)) {
        errors.blanks = `第 ${index + 1} 空的答案最多 ${MAX_BLANK_ANSWER_CHARS} 字`
      }
    })
  }

  return errors
}

function applyForm(): void {
  const errors = validateForm()
  dialogFieldErrors.value = errors
  if (Object.keys(errors).length > 0) return

  const normalized: DraftQuestion = {
    id: form.id,
    type: form.type,
    stem: form.stem.trim(),
    options: form.type === 'fill_blank'
      ? []
      : form.options.map((option) => ({ id: option.id, text: option.text.trim() })),
    answerDefinition: {
      correctOptionIds: form.type === 'fill_blank' ? [] : [...form.answerDefinition.correctOptionIds].sort(),
      blanks:
        form.type === 'fill_blank'
          ? form.answerDefinition.blanks.map((blank, index) => ({
              id: `b${index + 1}`,
              acceptedAnswers: Array.from(
                new Set(blank.acceptedAnswers.map((item) => item.trim()).filter(Boolean)),
              ),
              caseSensitive: false,
            }))
          : [],
    },
    explanation: form.explanation.trim(),
    sourceRefs: form.sourceRefs.map((ref) => ({ ...ref })),
    scenario: form.scenario ?? null,
    maxScoreUnits: form.maxScoreUnits,
  }

  if (editingIndex.value >= 0) {
    drafts.value.splice(editingIndex.value, 1, normalized)
  } else {
    if (drafts.value.length >= MAX_QUESTIONS) {
      dialogError.value = `单场次最多 ${MAX_QUESTIONS} 题`
      return
    }
    drafts.value.push(normalized)
  }
  dialogOpen.value = false
}

/** 不移动单个情景子题，避免拆散组内连续顺序。 */
function canMove(index: number, offset: -1 | 1): boolean {
  const list = drafts.value
  const target = list[index]
  const neighbor = list[index + offset]
  if (!target || !neighbor) return false
  return !target.scenario && !neighbor.scenario
}

function moveUp(index: number): void {
  if (!canMove(index, -1)) return
  const list = drafts.value
  const current = list[index]
  const previous = list[index - 1]
  if (!current || !previous) return
  list.splice(index - 1, 2, current, previous)
}

function moveDown(index: number): void {
  if (!canMove(index, 1)) return
  const list = drafts.value
  const current = list[index]
  const next = list[index + 1]
  if (!current || !next) return
  list.splice(index, 2, next, current)
}

function scenarioGroupSize(groupId: string): number {
  return drafts.value.filter((item) => item.scenario?.groupId === groupId).length
}

async function removeQuestion(index: number): Promise<void> {
  if (props.structureLocked) return
  const target = drafts.value[index]
  if (!target) return
  const groupId = target.scenario?.groupId
  const groupSize = groupId ? scenarioGroupSize(groupId) : 0
  try {
    await ElMessageBox.confirm(
      groupSize > 1
        ? `删除该情景题组的全部 ${groupSize} 道子题？保存后不可恢复。`
        : `删除第 ${index + 1} 题？保存后不可恢复。`,
      groupSize > 1 ? '删除情景题组' : '删除题目',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  drafts.value = groupId
    ? drafts.value.filter((item) => item.scenario?.groupId !== groupId)
    : drafts.value.filter((item) => item !== target)
}

async function discardChanges(): Promise<void> {
  if (!dirty.value && !serverConflict.value) return
  try {
    await ElMessageBox.confirm('放弃本次未保存的题目修改？', '放弃修改', {
      type: 'warning',
      confirmButtonText: '放弃',
      cancelButtonText: '继续编辑',
    })
  } catch {
    return
  }
  syncFromExam()
}

async function save(): Promise<void> {
  if (serverConflict.value || props.locked) return
  saving.value = true
  saveError.value = ''
  fieldErrors.value = {}
  try {
    const payload = {
      expectedVersion: baseVersion.value,
      questions: drafts.value.map<QuestionDraftInput>((item) => ({
        ...(item.id ? { id: item.id } : {}),
        type: item.type,
        stem: item.stem,
        options: item.options,
        answerDefinition: item.answerDefinition,
        explanation: item.explanation,
        sourceRefs: item.sourceRefs,
      })),
    }
    const updated = await apiFetch<ExamAdminDTO & { syncedBankItems: number; skippedBankItems: number }>(`/api/admin/exams/${props.exam.id}/questions`, {
      method: 'PUT',
      body: payload,
      silent: true,
    })
    syncFromExam(updated)
    ElMessage.success(props.structureLocked
      ? '题目已保存，已交卷成绩已重新核算，人工复核分保留'
      : fixedRolling.value ? '题目已保存，固定题型分值已保留' : '题目已保存，分值已按整卷 100 分重新分配')
    emit('changed')
  } catch (error) {
    fieldErrors.value = readFieldErrors(error)
    if (error instanceof ApiClientError && error.code === 'VERSION_CONFLICT') {
      saveError.value = '场次数据已被其他操作更新，请刷新后重试'
      emit('changed')
    } else {
      saveError.value = describeLifecycleError(error, '保存题目失败')
    }
  } finally {
    saving.value = false
  }
}

const typeTag: Record<QuestionType, 'primary' | 'success' | 'warning' | 'info'> = {
  single_choice: 'primary',
  multiple_choice: 'success',
  true_false: 'warning',
  fill_blank: 'info',
}

/** 情景组内只有第 1 小题展示材料，其余指向它，避免同一材料重复铺满列表 */
function isScenarioHead(question: DraftQuestion): boolean {
  return question.scenario?.index === 1
}
function scenarioHeadNumber(index: number): number {
  const groupId = drafts.value[index]?.scenario?.groupId
  if (!groupId) return index + 1
  const head = drafts.value.findIndex((item) => item.scenario?.groupId === groupId && item.scenario?.index === 1)
  return head >= 0 ? head + 1 : index + 1
}

function bankOrigin(question: DraftQuestion) {
  return props.exam.questions.find((item) => item.id === question.id)?.bankOrigin
}
</script>

<template>
  <el-card shadow="never" class="qs">
    <template #header>
      <div class="qs__head">
        <div>
          <span class="qs__title">题目编辑</span>
          <span class="zj-muted qs__meta">共 {{ drafts.length }} 题 · {{ fixedRolling ? '固定题型分值，填空每空 1 分' : '配分由服务端按整卷 100 分自动分配（只读）' }}</span>
        </div>
        <div class="qs__actions">
          <el-button type="primary" :disabled="locked || structureLocked || fixedRolling || saving" @click="openCreate">新增题目</el-button>
          <el-button :disabled="(!dirty && !serverConflict) || saving" @click="discardChanges">放弃修改</el-button>
          <el-button type="primary" plain :loading="saving" :disabled="locked || !dirty || serverConflict" @click="save">
            保存全部题目
          </el-button>
        </div>
      </div>
    </template>

    <el-alert
      v-if="locked"
      type="info"
      :closable="false"
      show-icon
      class="qs__alert"
      title="场次已发布或已有答卷，题目暂不可修改。"
    />
    <el-alert
      v-if="structureLocked && !locked"
      type="info"
      :closable="false"
      show-icon
      class="qs__alert"
      title="场次已暂停：只能修改题干、选项、答案与解析，不能增删题目或改题型。"
    />
    <el-alert v-if="dirty" type="warning" :closable="false" show-icon class="qs__alert"
      title="题目有未保存的修改，保存后才对考生生效。" />
    <el-alert v-if="saveError" type="error" :closable="false" show-icon :title="saveError" class="qs__alert" />
    <el-alert v-if="Object.keys(fieldErrors).length" type="error" :closable="false" class="qs__alert">
      <template #title><span>服务端校验未通过</span></template>
      <ul class="qs__field-errors">
        <li v-for="(message, field) in fieldErrors" :key="field">{{ field }}：{{ message }}</li>
      </ul>
    </el-alert>

    <el-empty v-if="drafts.length === 0" description="还没有题目。在「试卷题量」里设好题型数量后从题库组卷，或手动新增题目。" />

    <ol v-else class="qs__list">
      <li v-for="(question, index) in drafts" :key="question.id ?? `new-${index}`" class="qs__item">
        <div class="qs__item-main">
          <div class="qs__item-title">
            <span class="qs__index zj-tabular">{{ index + 1 }}</span>
            <el-tag :type="typeTag[question.type]" effect="plain" size="small">
              {{ QUESTION_TYPE_LABELS[question.type] }}
            </el-tag>
            <el-tag v-if="question.scenario" type="info" effect="plain" size="small">
              情景题 {{ question.scenario.index }}/{{ question.scenario.total }}
            </el-tag>
            <span class="zj-muted qs__score zj-tabular">
              满分 {{ question.maxScoreUnits ? formatScoreUnits(question.maxScoreUnits) : '保存后分配' }}
            </span>
          </div>
          <template v-if="question.scenario">
            <p v-if="isScenarioHead(question)" class="qs__material">{{ question.scenario.material }}</p>
            <p v-else class="zj-muted qs__material-ref">情景材料见第 {{ scenarioHeadNumber(index) }} 题</p>
          </template>
          <AdminQuestionContentView :question="question" highlight-correct class="qs__content" />
          <p v-if="bankOrigin(question)" class="zj-muted">
            <span v-if="bankOrigin(question)?.deleted">来源题库题目已删除</span>
            <NuxtLink v-else :to="`/admin/question-bank?itemId=${bankOrigin(question)?.itemId}`">来源题库 · v{{ bankOrigin(question)?.version }}</NuxtLink>
            · 本场修改不会同步到题库
          </p>
        </div>
        <div class="qs__item-actions">
          <el-button text type="primary" :disabled="locked || saving" @click="openEdit(index)">编辑</el-button>
          <el-button text :disabled="locked || structureLocked || saving || !canMove(index, -1)" @click="moveUp(index)">上移</el-button>
          <el-button text :disabled="locked || structureLocked || saving || !canMove(index, 1)" @click="moveDown(index)">下移</el-button>
          <el-button text type="danger" :disabled="locked || structureLocked || fixedRolling || saving" @click="removeQuestion(index)">
            {{ question.scenario ? '删除整组' : '删除' }}
          </el-button>
        </div>
      </li>
    </ol>

    <el-dialog v-model="dialogOpen" :title="dialogTitle" width="min(760px, 95vw)" top="6vh">
      <el-alert v-if="editingScenario" type="info" :closable="false" show-icon class="qs__alert"
        title="情景题子题：可改题干、选项、答案与解析；题型固定为单选，不能单独删除或拆组排序。" />
      <el-form label-position="top" class="qs__form">
        <AdminQuestionContentFields :model-value="form" :errors="dialogFieldErrors" :type-locked="typeLocked" :blank-count-locked="fixedRolling" :allowed-type="editingScenario || fixedRolling ? form.type : undefined" @update:model-value="Object.assign(form, $event)" />
      </el-form>

      <el-alert v-if="dialogError" type="error" :closable="false" show-icon :title="dialogError" />

      <template #footer>
        <el-button @click="dialogOpen = false">取消</el-button>
        <el-button type="primary" @click="applyForm">确定</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<style scoped>
.qs__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.qs__title {
  font-size: 17px;
  font-weight: 600;
  margin-right: 12px;
}

.qs__meta {
  font-size: 13px;
}

.qs__actions {
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 100%;
  overflow-x: auto;
}
.qs__actions > * { flex-shrink: 0; }

.qs__alert {
  margin-bottom: 12px;
}

.qs__field-errors {
  margin: 4px 0 0;
  padding-left: 18px;
  font-size: 14px;
}

.qs__list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.qs__item {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  justify-content: space-between;
  padding: 16px 0;
  border-bottom: 1px solid var(--zj-border);
}

.qs__item:last-child {
  border-bottom: none;
}

.qs__item-main {
  flex: 1 1 320px;
  min-width: 0;
}

.qs__item-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.qs__index {
  font-weight: 600;
}

.qs__score {
  font-size: 13px;
}

.qs__content {
  margin-top: 8px;
}

.qs__material {
  margin: 8px 0 0;
  padding: 8px 12px;
  border-radius: var(--zj-radius);
  background: var(--zj-surface-muted);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.qs__material-ref {
  margin: 8px 0 0;
  font-size: 13px;
}

.qs__item-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  max-width: 100%;
  overflow-x: auto;
}
</style>
