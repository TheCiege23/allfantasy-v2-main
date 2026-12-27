import type { TimerMode } from '@/lib/draft-defaults/DraftUISettingsResolver'

/**
 * The timer modes and what each one does, for both of the draft room's settings screens. They used to name
 * Soft pause differently, and one said it stopped the clock "overnight", which it never did.
 */
const TIMER_MODES: ReadonlyArray<{ value: TimerMode; label: string }> = [
  { value: 'per_pick', label: 'Per pick' },
  { value: 'soft_pause', label: 'Soft pause' },
  { value: 'overnight_pause', label: 'Overnight pause' },
  { value: 'none', label: 'No timer' },
]

/** An auction runs on bid clocks, which Soft pause does not reach: not offered there, unless already saved. */
export function timerModeChoices(isAuction: boolean, saved?: TimerMode | null) {
  return isAuction && saved !== 'soft_pause' ? TIMER_MODES.filter((mode) => mode.value !== 'soft_pause') : [...TIMER_MODES]
}

export function timerModeHelp(isAuction: boolean): string {
  return [
    'Per pick: every pick has a clock.',
    ...(isAuction ? [] : ['Soft pause: the clock stops now. Managers can still pick, and nobody is auto-picked.']),
    'Overnight pause: the clock stops overnight.',
    'No timer: picks wait.',
  ].join(' ')
}
