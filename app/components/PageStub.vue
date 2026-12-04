<script setup lang="ts">
defineProps<{ title: string, description: string, icon: string }>()
</script>

<template>
  <UEmpty :icon="icon" :title="title" :description="description" />
</template>
