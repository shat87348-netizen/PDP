import type { RightPanelKind } from '~/utils/navigation'

declare module '#app' {
  interface PageMeta {
    /** Page title for the navbar and the document title. */
    title?: string
    /** Which contextual panel to show in the right sidebar. */
    rightPanel?: RightPanelKind
  }
}

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    rightPanel?: RightPanelKind
  }
}

export {}
