export interface Maintenance {
  equipment: string
  /** Inclusive plant-local dates. */
  from: string
  to: string
  label: string
}

export interface Calendar {
  holidays: ReadonlySet<string>
  /** Default automatic allocation pool, in preference order. */
  equipment: readonly string[]
  /** Every known device, including idle ones; the workbench can assign any of them manually. */
  catalog: readonly string[]
  maintenance: readonly Maintenance[]
}

/** Demo data until the equipment and holiday services are defined. */
export const DEMO_CALENDAR: Calendar = {
  holidays: new Set(['2026-12-25', '2027-01-01']),
  equipment: ['Device A', 'Device B', 'Device C'],
  catalog: ['Device A', 'Device B', 'Device C', 'Device D', 'Device E', 'Device F', 'Device G', 'Device H'],
  maintenance: [
    { equipment: 'Device B', from: '2026-11-18', to: '2026-11-20', label: 'Maintenance' },
    { equipment: 'Device C', from: '2026-12-01', to: '2026-12-02', label: 'Maintenance' }
  ]
}
