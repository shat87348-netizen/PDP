<script setup lang="ts">
import type { RightPanelKind } from '~/utils/navigation'

defineProps<{ kind: RightPanelKind }>()
</script>

<template>
  <div class="text-sm">
    <MonitorLogPanel v-if="kind === 'log'" />
    <template v-else>
      <SatellitesCreatePanel />
      <TaskDeleteBar class="mt-6" />
    </template>
  </div>
</template>
