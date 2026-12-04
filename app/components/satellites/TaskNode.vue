<script setup lang="ts">
import type { TestTask } from '~/types/planning'
import { canMoveOnBoard, laneDate } from '~/utils/planning/arrange'
import { clockOf, dateOfMinute } from '~/utils/planning/timing'

const props = defineProps<{
  task: TestTask
  dashed?: boolean
  /** Fill a box whose size is set by the parent (a lane block) instead of growing with the content. */
  fill?: boolean
  /** The block of a later day of a task that works on several days: shows the task, cannot be moved or linked. */
  continuation?: boolean
  /** The key arrows find this block by (default: the task id). */
  cardKey?: string
}>()
const emit = defineEmits<{
  /** The edit button: opens the task's schedule (device, start, duration, milestone), as in the day view. */
  edit: [task: TestTask]
  linkstart: [event: PointerEvent, task: TestTask]
  /** Pointer pressed on the block itself: the board decides whether this becomes a drag. */
  grab: [event: PointerEvent, task: TestTask]
}>()

const { t } = useLocale()
const { selectedTaskId, selectedDay, times } = usePlanning()
/**
 * When the task starts: a lead task at its set time, a follow-on task (marked with an arrow) the strategy's interval after its
 * prerequisites end; the date is added when that falls on another day than the block's. Empty when it cannot be known yet.
 */
/** The planned working hours (changed in the edit dialog). */
const hours = computed(() => props.task.baseSlots / 2)
const start = computed(() => {
  const time = times.value.get(props.task.id)
  if (!time) return { text: '', missing: false }
  if (time.start == null) return time.missing === 'link' ? { text: t('No line yet'), missing: true } : { text: time.role === 'follower' ? `≈ ${hours.value} h` : '', missing: false }
  // A follow-on task's start is only expected (shown under its block on the board); its hours are an estimate.
  if (time.role === 'follower') return { text: `≈ ${hours.value} h`, missing: false }
  const date = dateOfMinute(time.start)
  const clock = date === laneDate(props.task) ? clockOf(time.start) : `${date.slice(5)} ${clockOf(time.start)}`
  return { text: `${clock} · ${hours.value} h`, missing: false }
})
// A continuation block belongs to its own day; the card to the task's first day.
function select() { selectedTaskId.value = props.task.id; selectedDay.value = props.cardKey?.includes('~') ? props.cardKey.split('~')[1]! : laneDate(props.task) }
const dragging = useState<string | null>('board:dragging', () => null)
const movable = computed(() => canMoveOnBoard(props.task))

function onPointerDown(event: PointerEvent) {
  if (props.continuation || event.button !== 0 || !movable.value || (event.target as HTMLElement).closest('button')) return
  emit('grab', event, props.task)
}
</script>

<template>
  <div
    role="button"
    tabindex="0"
    :data-task="task.id"
    :data-card="cardKey ?? task.id"
    class="relative touch-none select-none border bg-default text-left text-[11px] leading-tight transition-colors hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
    :class="[ fill ? 'size-full overflow-hidden' : 'w-full', 'min-h-10 px-2 py-0', task.planningIssue ? 'border-error' : dashed ? 'border-dashed border-accented' : 'border-solid border-default', selectedTaskId === task.id && 'ring-2 ring-primary', movable ? 'cursor-grab active:cursor-grabbing' : 'cursor-default opacity-90', dragging === task.id && 'opacity-40' ]"
    @pointerdown="onPointerDown"
    @click="select"
    @keydown.enter.self="select"
  >
      <!-- The name and the device, nothing more; the status is in the log, the prerequisites are the arrows. -->
      <div class="flex h-full items-center gap-1" :title="task.planningIssue ? t(task.planningIssue) : undefined">
        <div class="min-w-0 flex-1">
          <div class="truncate font-medium" :title="task.name">{{ task.name }}</div>
          <div class="truncate text-muted" :title="start.text ? t('Start time and hours (≈ estimated)') : undefined">
            <span v-if="start.text && !continuation" :class="start.missing ? 'text-warning' : 'font-medium text-default'" data-testid="task-start">{{ start.text }}</span>
            <span v-if="start.text && !continuation && (task.equipment || task.requestedDate)"> · </span>
            {{ task.equipment ?? (task.requestedDate ? t('From {date}', { date: task.requestedDate }) : '') }}
          </div>
        </div>
        <UIcon v-if="!movable && !continuation" name="i-lucide-lock" class="size-3 shrink-0 text-muted" />
        <template v-if="!continuation">
          <UButton
            class="shrink-0" size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil"
            :aria-label="t('Edit {id}', { id: task.name })" :title="t('Edit')" data-testid="task-edit" @click.stop="emit('edit', task)"
          />
          <!-- A link is always started from the PREREQUISITE and dropped on the task that follows it: the arrow points the way time runs. -->
          <UButton
            v-if="task.status !== 'cancelled'" class="shrink-0 cursor-crosshair touch-none" size="xs" color="primary" variant="soft" icon="i-lucide-arrow-right"
            :aria-label="t('Drag onto a task that comes later to make {id} its prerequisite', { id: task.id })"
            :title="t('Drag onto a task that comes later to make {id} its prerequisite', { id: task.id })"
            data-handle="successor" @pointerdown.stop.prevent="emit('linkstart', $event, task)" @click.stop
          />
        </template>
      </div>
  </div>
</template>
