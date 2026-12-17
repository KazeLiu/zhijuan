<script setup lang="ts">
defineProps<{ disabled?: boolean }>()
const layout = defineModel<'scroll' | 'paper'>({ required: true })
</script>

<template>
  <el-radio-group v-model="layout" :disabled="disabled" aria-label="答题版式">
    <el-radio-button value="scroll">滚动模式</el-radio-button>
    <el-radio-button value="paper">考卷模式</el-radio-button>
  </el-radio-group>
</template>
