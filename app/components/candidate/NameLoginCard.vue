<script setup lang="ts">
/** 姓名登录卡片（设计 §6.1、契约 §9.1）：输入姓名即进入，无密码 */
import type { LoginResultDTO } from '#shared/types'
import { MAX_NAME_LENGTH } from '#shared/constants'

const emit = defineEmits<{ 'logged-in': [result: LoginResultDTO] }>()

const { login } = useAuthSession()

const name = ref('')
const submitting = ref(false)
const errorMessage = ref('')
const inputRef = ref<{ focus: () => void } | null>(null)

async function handleSubmit(): Promise<void> {
  if (submitting.value) return
  const trimmed = name.value.trim()
  if (!trimmed) {
    errorMessage.value = '请输入姓名'
    return
  }
  submitting.value = true
  errorMessage.value = ''
  try {
    const result = await login(trimmed)
    emit('logged-in', result)
  } catch (error) {
    errorMessage.value = describeApiError(error, '登录失败，请重试')
  } finally {
    submitting.value = false
  }
}

onMounted(() => {
  inputRef.value?.focus()
})
</script>

<template>
  <el-card shadow="never" class="login-card">
    <div class="login-card__top">
      <div>
        <h2 class="login-card__title">输入姓名开始备考</h2>
        <p class="login-card__intro">
          无需密码，系统按姓名保存你的真题模拟成绩、错题计数与考试记录。
        </p>
      </div>
      <span class="login-card__badge">内网直登</span>
    </div>

    <el-form label-position="top" @submit.prevent="handleSubmit">
      <el-form-item label="姓名" required>
        <el-input
          ref="inputRef"
          v-model="name"
          :maxlength="MAX_NAME_LENGTH"
          size="large"
          placeholder="请输入你的姓名（如：张三）"
          autocomplete="off"
          clearable
        />
      </el-form-item>

      <el-alert
        v-if="errorMessage"
        :title="errorMessage"
        type="error"
        :closable="false"
        show-icon
        class="login-card__error"
      />

      <el-button
        type="primary"
        size="large"
        class="login-card__submit"
        :loading="submitting"
        native-type="submit"
      >
        进入知卷
      </el-button>
    </el-form>
  </el-card>
</template>

<style scoped>
.login-card {
  max-width: 460px;
  margin: 0 auto;
  border-radius: var(--zj-radius-lg);
  box-shadow: var(--zj-shadow-md);
}

.login-card__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 20px;
}

.login-card__title {
  margin: 0;
  font-size: 19px;
  font-weight: 600;
  color: var(--zj-text);
}

.login-card__intro {
  margin: 6px 0 0;
  color: var(--zj-text-muted);
  font-size: 13.5px;
  line-height: 1.6;
}

.login-card__badge {
  flex-shrink: 0;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--zj-primary-weak);
  color: var(--zj-primary);
  font-size: 12px;
  font-weight: 600;
}

.login-card__error {
  margin-bottom: 14px;
}

.login-card__submit {
  width: 100%;
  min-height: 44px;
  margin-top: 4px;
  font-size: 15px;
}
</style>
