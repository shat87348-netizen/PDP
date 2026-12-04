<script setup lang="ts">
/** The real-time log at the bottom of every page: live task events, control commands and connection changes, newest at the bottom. */
const { entries, open, clear } = useRealtimeLog()
const { t } = useLocale()
const body = ref<HTMLElement | null>(null)
const COLOR: Record<string, string> = { info: '', success: '', warning: 'text-warning', error: 'text-error' }

// Follow the newest line, unless the reader has scrolled up to look at older ones.
watch(() => entries.value.length, async () => {
  const el = body.value
  const atEnd = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 40
  await nextTick()
  if (el && atEnd) el.scrollTop = el.scrollHeight
})
</script>

<template>
  <section class="shrink-0 border-t border-default bg-default" data-testid="realtime-log" :aria-label="t('Real-time logs')">
    <div class="flex items-center gap-2 px-3 py-1.5">
      <button type="button" class="flex items-center gap-1 text-sm font-medium" :aria-expanded="open" @click="open = !open">
        <UIcon :name="open ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'" class="size-4" />
        {{ t('Real-time logs') }}
      </button>
      <span class="text-xs text-muted">{{ entries.length }}</span>
      <UButton v-if="open && entries.length" class="ml-auto" size="xs" color="neutral" variant="ghost" icon="i-lucide-trash-2" :label="t('Clear')" @click="clear" />
    </div>
    <div v-if="open" ref="body" class="h-36 overflow-auto border-t border-default px-3 py-1.5 text-xs" data-selectable data-testid="realtime-log-body">
      <p v-if="!entries.length" class="text-muted">{{ t('Nothing has happened yet.') }}</p>
      <!-- satellite, task, its status, what happened, when -->
      <p v-for="entry in entries" :key="entry.id" class="flex items-center gap-2 py-0.5" :data-level="entry.level">
        <template v-if="entry.task">
          <span class="shrink-0 border border-default bg-elevated px-1.5 py-px text-muted">{{ entry.satellite }}</span>
          <span class="shrink-0">{{ entry.task }}</span>
          <SatellitesTaskStatusBadge v-if="entry.status" class="shrink-0" :status="entry.status" />
        </template>
        <span class="min-w-0 flex-1 truncate font-semibold" :class="COLOR[entry.level]" :title="entry.text">{{ entry.text }}</span>
        <span class="shrink-0 italic text-muted">{{ entry.at }}</span>
      </p>
    </div>
  </section>
</template>
