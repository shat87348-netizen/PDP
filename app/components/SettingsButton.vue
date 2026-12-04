<script setup lang="ts">
import { ACCENTS, ACCENT_LABELS, type AccentName, type ThemeName } from '~/utils/themes'

const { t, locale, locales } = useLocale()
const { theme, accent, themes } = useColorTheme()
const { showDayLinks } = useDisplayOptions()
const open = ref(false)
const names = Object.keys(themes) as ThemeName[]
// Written out in full so Tailwind sees every class name.
const SWATCH: Record<AccentName, string> = { green: 'bg-green-500', blue: 'bg-blue-500', yellow: 'bg-yellow-400' }
</script>

<template>
  <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-settings" :label="t('Settings')" data-testid="settings-button" @click="open = true" />
  <UModal v-model:open="open" :title="t('Settings')" :description="t('Preferences for this device.')">
    <template #body>
      <section class="space-y-3" data-testid="settings-language">
        <h3 class="text-sm font-medium">{{ t('Language') }}</h3>
        <UFieldGroup class="flex">
          <UButton
            v-for="item in locales"
            :key="item.code"
            :label="item.label"
            color="neutral"
            :variant="locale === item.code ? 'solid' : 'outline'"
            :aria-pressed="locale === item.code"
            :lang="item.htmlLang"
            class="flex-1 justify-center"
            :data-locale="item.code"
            @click="locale = item.code"
          />
        </UFieldGroup>
        <p class="text-xs text-muted">{{ t('The language is remembered on this device.') }}</p>
      </section>

      <!-- The look (Color or Black & white) and the accent color (green, blue or yellow), which works in both looks. -->
      <section class="mt-6 space-y-3" data-testid="settings-theme">
        <h3 class="text-sm font-medium">{{ t('Theme') }}</h3>
        <UFieldGroup class="flex">
          <UButton
            v-for="name in names"
            :key="name"
            :label="t(themes[name].label)"
            :title="t(themes[name].description)"
            color="neutral"
            :variant="theme === name ? 'solid' : 'outline'"
            :aria-pressed="theme === name"
            class="flex-1 justify-center"
            :data-theme="name"
            @click="theme = name"
          />
        </UFieldGroup>
        <div class="flex items-center gap-3">
          <span class="text-sm text-muted">{{ t('Accent color') }}</span>
          <div class="flex items-center gap-2" role="group" :aria-label="t('Accent color')" data-testid="accent-picker">
            <button
              v-for="name in ACCENTS"
              :key="name"
              type="button"
              class="size-6 ring-offset-2 ring-offset-default transition focus-visible:outline-2 focus-visible:outline-primary"
              :class="[SWATCH[name], accent === name ? 'ring-2 ring-accented' : 'opacity-70 hover:opacity-100']"
              :title="t(ACCENT_LABELS[name])"
              :aria-label="t(ACCENT_LABELS[name])"
              :aria-pressed="accent === name"
              :data-accent="name"
              @click="accent = name"
            />
          </div>
        </div>
        <p class="text-xs text-muted">{{ t('The theme is remembered on this device.') }}</p>
      </section>

      <section class="mt-6 space-y-3" data-testid="settings-display">
        <h3 class="text-sm font-medium">{{ t('Month views') }}</h3>
        <USwitch v-model="showDayLinks" :label="t('Dotted lines between the days of one task')" data-testid="day-links-switch" />
        <p class="text-xs text-muted">{{ t('A task that works on several days is shown as one block per day. The lines show which blocks belong together. Remembered on this device.') }}</p>
      </section>
    </template>
    <template #footer>
      <div class="flex w-full justify-end">
        <UButton color="neutral" variant="ghost" :label="t('Close')" @click="open = false" />
      </div>
    </template>
  </UModal>
</template>
