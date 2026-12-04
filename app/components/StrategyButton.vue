<script setup lang="ts">
import { DEFAULT_STRATEGY } from '~/utils/planning/strategy'
import { PlanningError } from '~/utils/planning/tasks'
import { BackendError } from '~/utils/backend/mapping'
import type { StrategyInput } from '~/utils/planning/settings'

const { t } = useLocale()
const { state, saveStrategyAsync, previewStrategy } = usePlanning()
const toast = useToast()

const open = ref(false)
interface Form { nodeOverdueDays: string, taskBufferDays: string, skipHolidays: boolean, workStart: string, workEnd: string, taskIntervalMinutes: string }
const form = reactive<Form>({ nodeOverdueDays: '', taskBufferDays: '', skipHolidays: true, workStart: '09:00', workEnd: '18:00', taskIntervalMinutes: '15' })

function load(source: StrategyInput = state.value.strategy) {
  Object.assign(form, { ...source, nodeOverdueDays: String(source.nodeOverdueDays), taskBufferDays: String(source.taskBufferDays), taskIntervalMinutes: String(source.taskIntervalMinutes ?? DEFAULT_STRATEGY.taskIntervalMinutes) })
}
watch(open, (isOpen) => { if (isOpen) load() })

// The preview updates as you type; an invalid value shows its message instead and disables Save.
const result = computed(() => {
  try { return { impact: previewStrategy({ ...form }), error: null as string | null } } catch (error) {
    if (error instanceof PlanningError) return { impact: null, error: t(error.message) }
    throw error
  }
})

const saving = ref(false)
async function save() {
  saving.value = true
  try {
    await saveStrategyAsync({ ...form })
    toast.add({ title: t('Strategy saved'), description: t('The current plan was checked again.'), color: 'success' })
    open.value = false
  } catch (error) {
    if (error instanceof PlanningError || error instanceof BackendError) toast.add({ title: t('Strategy not saved'), description: t(error.message), color: 'error' })
    else throw error
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-sliders-horizontal" :label="t('Strategy')" @click="open = true" />
  <UModal v-model:open="open" :title="t('Strategy')" :content="NO_DESCRIPTION">
    <template #body>
      <form class="space-y-4" @submit.prevent="save">
        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField :label="t('Working hours start')" :help="t('30-minute steps')">
            <UInput v-model="form.workStart" type="time" step="1800" class="w-full" />
          </UFormField>
          <UFormField :label="t('Working hours end')">
            <UInput v-model="form.workEnd" type="time" step="1800" class="w-full" />
          </UFormField>
          <UFormField :label="t('Preparation buffer (days)')">
            <UInput v-model="form.taskBufferDays" type="number" min="0" max="30" step="1" class="w-full" />
          </UFormField>
          <UFormField :label="t('Milestone threshold (days)')">
            <UInput v-model="form.nodeOverdueDays" type="number" min="1" max="30" step="1" class="w-full" />
          </UFormField>
          <UFormField :label="t('Task interval (minutes)')" :help="t('A follow-on task starts this long after the task before it ends.')" class="sm:col-span-2">
            <UInput v-model="form.taskIntervalMinutes" type="number" min="0" max="1440" step="1" class="w-full sm:w-40" data-testid="strategy-interval" />
          </UFormField>
        </div>
        <USwitch v-model="form.skipHolidays" :label="t('Skip weekends and holidays')" />

        <UAlert v-if="result.error" color="error" variant="subtle" icon="i-lucide-circle-alert" :title="result.error" />
        <div v-else-if="result.impact && (result.impact.newOvertime.length || result.impact.blockingBefore !== result.impact.blockingAfter || result.impact.needsRepublish)" class="space-y-1 border border-default bg-elevated/40 p-3 text-sm" data-testid="strategy-impact">
          <p v-if="result.impact.newOvertime.length" class="text-warning">{{ t('Scheduled time outside the new hours becomes overtime for: {tasks}.', { tasks: result.impact.newOvertime.join(', ') }) }}</p>
          <p v-if="result.impact.blockingBefore !== result.impact.blockingAfter">{{ t('Blocking issues: {before} → {after}.', { before: result.impact.blockingBefore, after: result.impact.blockingAfter }) }}</p>
          <p v-if="result.impact.needsRepublish" class="text-warning">{{ t('The published monitoring plan uses the previous strategy. Lines cannot start until you use Complete in the workbench.') }}</p>
        </div>

        <div class="flex justify-between gap-2">
          <UButton color="neutral" variant="ghost" :label="t('Reset to defaults')" @click="load({ ...DEFAULT_STRATEGY })" />
          <div class="flex gap-2">
            <UButton color="neutral" variant="ghost" :label="t('Cancel')" @click="open = false" />
            <UButton type="submit" :label="t('Save')" :disabled="!!result.error" :loading="saving" />
          </div>
        </div>
      </form>
    </template>
  </UModal>
</template>
