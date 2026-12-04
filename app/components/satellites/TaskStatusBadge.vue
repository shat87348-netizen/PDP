<script setup lang="ts">
import type { TaskStatus } from '~/types/planning'
import { STATUS_META } from '~/utils/planning/status'

defineProps<{ status: TaskStatus, count?: number }>()
const { t } = useLocale()
</script>

<template>
  <UBadge :color="STATUS_META[status].color" variant="subtle" size="sm">
    {{ t(STATUS_META[status].label) }}<template v-if="count != null"> · {{ count }}</template>
  </UBadge>
</template>
