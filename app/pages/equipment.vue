<script setup lang="ts">
import { MAX_WEEKS, MIN_WEEKS } from '~/utils/planning/overview'
import { addDays, weekRange } from '~/utils/planning/time'

definePageMeta({ title: 'Equipment' })

const { t } = useLocale()
const { today } = usePlanning()

// The window size is remembered between visits (a cookie, so it is also right on first paint).
const savedWeeks = useCookie<number>('equipment-weeks', { default: () => MIN_WEEKS, maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
const weeks = computed({
  get: () => Math.min(MAX_WEEKS, Math.max(MIN_WEEKS, Math.round(Number(savedWeeks.value) || MIN_WEEKS))),
  set: (value) => { savedWeeks.value = Math.min(MAX_WEEKS, Math.max(MIN_WEEKS, value)) }
})
const offset = ref(0)
const start = computed(() => addDays(weekRange(today.value, 1).start, offset.value * 7))
const end = computed(() => addDays(start.value, weeks.value * 7 - 1))
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center gap-2">
      <UButton icon="i-lucide-chevron-left" color="neutral" variant="outline" size="sm" :aria-label="t('Earlier week')" @click="offset--" />
      <span class="min-w-52 text-center text-sm font-medium">{{ start }} – {{ end }}</span>
      <UButton icon="i-lucide-chevron-right" color="neutral" variant="outline" size="sm" :aria-label="t('Later week')" @click="offset++" />
      <UButton color="neutral" variant="outline" size="sm" :label="t('This week')" :disabled="offset === 0" @click="offset = 0" />
      <div class="ml-auto flex items-center gap-2">
        <UButton icon="i-lucide-minus" color="neutral" variant="outline" size="sm" :aria-label="t('Show one week less')" :disabled="weeks <= MIN_WEEKS" @click="weeks--" />
        <span class="w-16 text-center text-sm" data-testid="weeks">{{ t('{weeks} weeks', { weeks }) }}</span>
        <UButton icon="i-lucide-plus" color="neutral" variant="outline" size="sm" :aria-label="t('Show one week more')" :disabled="weeks >= MAX_WEEKS" @click="weeks++" />
      </div>
    </div>
    <EquipmentGrid :start="start" :weeks="weeks" />
  </div>
</template>
