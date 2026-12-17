<script setup lang="ts">
import type { BankAvailabilityDTO } from '#shared/types'
import { ROLLING_PAPER_RULES } from '#shared/utils/rolling'

withDefaults(defineProps<{ availability?: BankAvailabilityDTO | null; showAvailability?: boolean; sourceMode?: boolean }>(), {
  availability: null, showAvailability: false, sourceMode: false,
})
</script>

<template>
  <div class="rolling-rules">
    <el-table :data="[...ROLLING_PAPER_RULES]">
      <el-table-column prop="label" label="题型" min-width="100" />
      <el-table-column :label="sourceMode ? '固定题量' : '每日抽取'" min-width="170"><template #default="{ row }">{{ row.type === 'scenario' ? '1 组，共 5 道子题' : `${row.quantity} ${row.unit}` }}</template></el-table-column>
      <el-table-column label="单项分值" min-width="110"><template #default="{ row }">每{{ row.type === 'scenario' ? '子题' : row.unit }} {{ row.unitScore }} 分</template></el-table-column>
      <el-table-column label="合计" width="90"><template #default="{ row }">{{ row.totalScore }} 分</template></el-table-column>
      <el-table-column v-if="showAvailability" :label="sourceMode ? '本卷题量' : '当前可用'" min-width="120"><template #default="{ row }"><span :class="{ 'rolling-rules__short': availability && (sourceMode ? availability.available[row.type as keyof typeof availability.available] !== row.quantity : availability.missing[row.type as keyof typeof availability.missing] > 0) }">{{ availability ? `${availability.available[row.type as keyof typeof availability.available]} ${row.unit}` : '—' }}</span></template></el-table-column>
    </el-table>
    <p class="zj-muted">{{ sourceMode ? '按试卷列表顺序整卷使用，最后一份之后回到第一份。总分 100 分，90 分及格。' : '填空题整题抽取，合计恰好 30 空；情景题完整抽取 1 组 5 道子题。总分 100 分，90 分及格。' }}</p>
    <ul v-if="availability?.issues?.length" class="rolling-rules__short"><li v-for="issue in availability.issues" :key="issue">{{ issue }}</li></ul>
  </div>
</template>

<style scoped>
.rolling-rules p { margin: 12px 0; line-height: 1.7; }
.rolling-rules__short { color: var(--zj-danger); }
.rolling-rules ul { margin: 12px 0 0; padding-left: 20px; line-height: 1.7; }
</style>
