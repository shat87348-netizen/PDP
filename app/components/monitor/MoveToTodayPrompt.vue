<script setup lang="ts">
const props = defineProps<{ x: number, y: number, count: number }>()
const emit = defineEmits<{ confirm: [], cancel: [] }>()

const { t } = useLocale()
const root = ref<HTMLElement | null>(null)
// Fixed next to the pointer, kept inside the window.
const style = computed(() => ({
  left: `${Math.min(props.x + 8, window.innerWidth - 260)}px`,
  top: `${Math.min(props.y + 8, window.innerHeight - 110)}px`
}))

function onOutside(event: PointerEvent) { if (!root.value?.contains(event.target as Node)) emit('cancel') }
function onKey(event: KeyboardEvent) { if (event.key === 'Escape') emit('cancel') }
onMounted(() => {
  document.addEventListener('pointerdown', onOutside, true)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onOutside, true)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div ref="root" role="dialog" :aria-label="t('Move to today')" class="fixed z-50 w-60 border border-default bg-default p-3 text-sm" :style="style" data-testid="move-today-prompt">
    <p class="font-medium">{{ t('Move to today?') }}</p>
    <p class="mt-1 text-xs text-muted">{{ t(count === 1 ? '{n} task will run today as a separate line, with the same working time.' : '{n} tasks will run today as a separate line, with the same working time.', { n: count }) }}</p>
    <div class="mt-3 flex justify-end gap-2">
      <UButton size="sm" color="neutral" variant="ghost" :label="t('Cancel')" @click="emit('cancel')" />
      <UButton size="sm" :label="t('Move to Today')" @click="emit('confirm')" />
    </div>
  </div>
</template>
