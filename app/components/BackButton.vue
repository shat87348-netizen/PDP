<script setup lang="ts">
const { t } = useLocale()
const { canBack, backLabel, goBack } = useNavHistory()
const target = computed(() => backLabel.value ? t(backLabel.value) : null)
</script>

<template>
  <UButton
    color="neutral"
    variant="ghost"
    size="sm"
    icon="i-lucide-arrow-left"
    :label="t('Back')"
    :disabled="!canBack"
    :aria-label="target ? t('Back to {page}', { page: target }) : t('Back')"
    :title="target ? t('Back to {page}', { page: target }) : t('Nothing to go back to')"
    @click="goBack"
  />
</template>
