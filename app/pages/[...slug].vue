<script setup lang="ts">
definePageMeta({ title: 'Not found' })
setResponseStatus(404)
const { t } = useLocale()
</script>

<template>
  <UEmpty icon="i-lucide-circle-alert" :title="t('Page not found')" :description="t('This page does not exist.')">
    <UButton to="/" :label="t('Back to overview')" />
  </UEmpty>
</template>
