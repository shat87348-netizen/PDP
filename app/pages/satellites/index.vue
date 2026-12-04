<script setup lang="ts">
definePageMeta({ title: 'Satellite Tasks', rightPanel: 'create-task' })

const { t } = useLocale()
const { satellites, tasksOf, expandedSatelliteId } = usePlanning()
const { matches } = useSatelliteFilter()
const shown = computed(() => satellites.value.filter(s => matches(s, tasksOf(s.id))))
const open = computed(() => shown.value.find(s => s.id === expandedSatelliteId.value))
const others = computed(() => shown.value.filter(s => s.id !== expandedSatelliteId.value))
// Exactly one satellite is open for editing; the first one by default.
watchEffect(() => {
  if (shown.value.length && !shown.value.some(s => s.id === expandedSatelliteId.value)) expandedSatelliteId.value = shown.value[0]!.id
})
</script>

<template>
  <div class="space-y-4">
    <SatelliteFilterBar />
    <!-- Minimised satellites sit in a row (four per line); the one being edited is full width below them. -->
    <div v-if="others.length" class="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3" data-testid="collapsed-satellites">
      <SatellitesSatelliteCard v-for="satellite in others" :key="satellite.id" :satellite="satellite" />
    </div>
    <SatellitesSatelliteCard v-if="open" :key="open.id" :satellite="open" />
    <p v-if="!shown.length" class="text-sm text-muted">{{ t('No satellites match.') }}</p>
    <SatellitesCreateTaskDialog />
  </div>
</template>
