import type { TaskStatus } from '../../types/planning.ts'

export interface StatusMeta {
  label: string
  /** Nuxt UI color token; stays valid in both themes. */
  color: 'neutral' | 'info' | 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error'
}

export const STATUS_META: Record<TaskStatus, StatusMeta> = {
  pending_arrangement: { label: 'Pending arrangement', color: 'neutral' },
  pending_allocation: { label: 'Pending allocation', color: 'warning' },
  pending_dispatch: { label: 'Pending dispatch', color: 'info' },
  dispatched: { label: 'Dispatched', color: 'secondary' },
  running: { label: 'Running', color: 'primary' },
  interrupted: { label: 'Interrupted', color: 'warning' },
  succeeded: { label: 'Succeeded', color: 'success' },
  failed: { label: 'Failed', color: 'error' },
  cancelled: { label: 'Cancelled', color: 'neutral' },
  ended: { label: 'Ended', color: 'tertiary' }
}

/** Literal class names (Tailwind only generates classes it can find written out in full). */
export const BAR_CLASS: Record<StatusMeta['color'], string> = {
  neutral: 'bg-neutral',
  info: 'bg-info',
  primary: 'bg-primary',
  secondary: 'bg-secondary',
  tertiary: 'bg-tertiary',
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-error'
}
