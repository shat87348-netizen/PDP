import type { NavigationMenuItem } from '@nuxt/ui'

/** Contextual panel shown in the right sidebar (null = the right sidebar is hidden). */
export type RightPanelKind = 'create-task' | 'log'

export interface AppRoute {
  to: string
  label: string
  icon: string
}

// Constellation management is intentionally out of scope for now.
export const MAIN_ROUTES: AppRoute[] = [
  { to: '/', label: 'Overview', icon: 'i-lucide-layout-dashboard' },
  { to: '/satellites', label: 'Satellite Tasks', icon: 'i-lucide-satellite' },
  { to: '/monitor', label: 'Task Monitoring', icon: 'i-lucide-activity' },
  { to: '/equipment', label: 'Equipment', icon: 'i-lucide-server-cog' }
]

export const toMenuItems = (routes: AppRoute[]): NavigationMenuItem[] =>
  routes.map(({ to, label, icon }) => ({ label, icon, to }))
