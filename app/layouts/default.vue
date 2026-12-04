<script setup lang="ts">
import { MAIN_ROUTES, toMenuItems } from '~/utils/navigation'

const route = useRoute()
const { t, htmlLang } = useLocale()
const items = computed(() => toMenuItems(MAIN_ROUTES).map(item => ({ ...item, label: t(String(item.label)) })))

const title = computed(() => t(route.meta.title ?? 'Task Planning'))
const rightPanel = computed(() => route.meta.rightPanel ?? null)

useLiveStream() // the live task status stream feeds the log on every page

useHead({ titleTemplate: page => (page ? `${page} · ${t('Task Planning')}` : t('Task Planning')), htmlAttrs: { lang: htmlLang } })
useHead({ title })
</script>

<template>
  <UDashboardGroup unit="rem">
    <UDashboardSidebar id="left" side="left" collapsible resizable :default-size="16" :min-size="12" :max-size="22">
      <template #header="{ collapsed }">
        <div class="flex items-center gap-2 px-1">
          <AppLogo />
          <span v-if="!collapsed" class="truncate font-semibold">{{ t('Task Planning') }}</span>
        </div>
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu :items="items" :collapsed="collapsed" orientation="vertical" tooltip />
      </template>

      <template #footer="{ collapsed }">
        <UDashboardSidebarCollapse side="left" :class="collapsed ? 'mx-auto' : 'ml-auto'" />
      </template>
    </UDashboardSidebar>

    <!-- Everything right of the menu: the page and its right panel, with the real-time log under both. -->
    <div class="flex min-w-0 flex-1 flex-col">
      <div class="flex min-h-0 flex-1 [&>*]:min-h-0!">
        <UDashboardPanel id="main">
          <template #header>
            <UDashboardNavbar :title="title">
              <template #leading>
                <UDashboardSidebarToggle side="left" class="lg:hidden" />
                <BackButton />
              </template>
              <template #right>
                <StrategyButton />
                <SettingsButton />
                <UColorModeButton />
                <UserMenu />
                <UDashboardSidebarToggle v-if="rightPanel" side="right" />
              </template>
            </UDashboardNavbar>
          </template>

          <template #body>
            <slot />
          </template>
        </UDashboardPanel>

        <UDashboardSidebar
          v-if="rightPanel"
          id="right"
          side="right"
          collapsible
          resizable
          :default-size="20"
          :min-size="14"
          :max-size="30"
          :ui="{ footer: 'hidden' }"
        >
          <template #header="{ collapsed }">
            <span v-if="!collapsed" class="font-semibold">{{ rightPanel === 'log' ? t('Log') : t('Create task') }}</span>
            <UDashboardSidebarCollapse side="right" :class="collapsed ? 'mx-auto' : 'ml-auto'" class="hidden lg:flex" />
          </template>
          <template #default="{ collapsed }">
            <RightPanel v-if="!collapsed" :kind="rightPanel" />
          </template>
        </UDashboardSidebar>
      </div>
      <RealtimeLog />
    </div>
  </UDashboardGroup>
</template>
