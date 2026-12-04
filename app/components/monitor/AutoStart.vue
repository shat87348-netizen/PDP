<script setup lang="ts">
import { clockOf, dateOfMinute } from '~/utils/planning/timing'
import { formatSlot } from '~/utils/planning/time'

/**
 * A waiting task is started by the backend at its time, not from here: a first task at its start time, a follow-on task its interval
 * after the task before it ends. This shows when that is (expected, for a follow-on task).
 */
const props = defineProps<{ taskId: string, date?: string }>()
const { state, times } = usePlanning()
const { t } = useLocale()
const WAITING = new Set(['pending_arrangement', 'pending_allocation', 'pending_dispatch', 'dispatched'])

const info = computed(() => {
  const task = state.value.tasks.find(x => x.id === props.taskId)
  if (!task || !WAITING.has(task.status)) return null
  const time = times.value.get(task.id)
  let at: string | null = null
  if (time?.start != null) at = (props.date && dateOfMinute(time.start) !== props.date ? `${dateOfMinute(time.start).slice(5)} ` : '') + clockOf(time.start)
  else if (task.startSlot != null) at = formatSlot(task.startSlot).slice(11)
  if (!at) return null
  return { at, follower: time?.role === 'follower' }
})
</script>

<template>
  <span
    v-if="info" class="inline-flex shrink-0 items-center gap-0.5 text-[10px] text-muted" data-testid="auto-start"
    :title="info.follower ? t('Started by the backend about {time}, {n} min after the task before it ends', { time: info.at, n: state.strategy.taskIntervalMinutes }) : t('Started by the backend at {time}', { time: info.at })"
  >
    <UIcon name="i-lucide-alarm-clock" class="size-3" />{{ info.follower ? `≈ ${info.at}` : info.at }}
  </span>
</template>
