<script setup lang="ts">
/**
 * A name search for the satellites and the frequently used ones: click to show only those, hover for the remove button. The
 * favourites sit below the search, or with `inline` beside it on one row, followed by whatever the page puts in the slot.
 */
defineProps<{ inline?: boolean }>()
const { state } = usePlanning()
const { t } = useLocale()
const { favourites, query, picked, active, removeFavourite, togglePicked, clear } = useSatelliteFilter()
const chips = computed(() => favourites.value.flatMap((id) => { const satellite = state.value.satellites.find(s => s.id === id); return satellite ? [satellite] : [] }))
</script>

<template>
  <div :class="inline ? 'relative flex flex-wrap items-center gap-x-4 gap-y-3' : 'space-y-2'" data-testid="satellite-filter">
    <div class="flex items-center gap-2" :class="inline && 'w-72 max-w-full'">
      <UInput v-model="query" icon="i-lucide-search" :placeholder="t('Search satellite or task name')" class="w-full max-w-xl" :aria-label="t('Search satellite or task name')" data-testid="satellite-search" />
      <UButton v-if="active" color="neutral" variant="ghost" size="sm" icon="i-lucide-x" :label="t('Show all')" @click="clear" />
    </div>
    <div class="flex flex-wrap items-center gap-x-2 gap-y-3" data-testid="favourite-satellites">
      <span class="text-xs text-muted">{{ t('Frequently used') }}</span>
      <span v-if="!chips.length" class="text-xs text-muted">{{ t('None yet. Use the star next to a satellite name in Satellite Tasks.') }}</span>
      <div v-for="satellite in chips" :key="satellite.id" class="group relative">
        <button
          type="button" class="border px-3 py-1 text-sm transition-colors hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
          :class="picked.includes(satellite.id) ? 'border-primary bg-primary/10 text-primary' : 'border-default'"
          :aria-pressed="picked.includes(satellite.id)" :data-favourite="satellite.id" @click="togglePicked(satellite.id)"
        >{{ satellite.name }}</button>
        <button
          type="button"
          class="absolute -right-1.5 -top-1.5 hidden size-4 items-center justify-center bg-error text-white group-hover:flex group-focus-within:flex"
          :aria-label="t('Remove {name} from the frequently used satellites', { name: satellite.name })"
          :title="t('Remove')" data-testid="remove-favourite" @click="removeFavourite(satellite.id)"
        ><UIcon name="i-lucide-x" class="size-3" /></button>
      </div>
    </div>
    <slot />
  </div>
</template>
