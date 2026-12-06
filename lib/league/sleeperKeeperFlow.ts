import { nativeLeaguePhase } from './nativeLeagueNavigation'

export type SleeperKeeperLanding = 'keepers' | 'draft-hq' | 'matchup'

export type SleeperKeeperWindow = {
  previousLeagueId: string | null
  deadline: string | number | null
  draftStartsAt: number | null
}

type SleeperKeeperLeague = {
  platform?: string | null
  status?: string | null
  lifecycleState?: string | null
  leagueType?: string | null
  settings?: unknown
}

const dayMs = 86_400_000
const supportedLeadDays = [1, 2, 3, 7, 14, 30, 31]
const earliestDate = Date.UTC(2000, 0, 1)
const latestDate = Date.UTC(2200, 0, 1)

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function dateMs(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const number = typeof value === 'number' || /^\d+$/.test(value) ? Number(value) : NaN
  const ms = Number.isFinite(number)
    ? (number < 1e12 ? number * 1000 : number)
    : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? Date.parse(value) : NaN
  return ms >= earliestDate && ms < latestDate ? ms : null
}

/** Preserve the current league's keeper settings without copying unrelated Sleeper metadata. */
export function sleeperKeeperWindowSnapshot(
  league: { metadata?: unknown; previous_league_id?: unknown },
  draftStartTime?: unknown,
): SleeperKeeperWindow {
  const deadline = record(league.metadata).keeper_deadline
  const previous = league.previous_league_id
  return {
    previousLeagueId: typeof previous === 'string' && /^\d+$/.test(previous) && previous !== '0' ? previous : null,
    deadline: typeof deadline === 'string' || typeof deadline === 'number' ? deadline : null,
    draftStartsAt: dateMs(draftStartTime),
  }
}

function keeperDeadlineMs(raw: unknown, draftStartsAt: number | null): number | null {
  const lead = Number(raw)
  const days = supportedLeadDays.find(day => [day, day * 86_400, day * dayMs].includes(lead))
  if (days == null) return dateMs(raw)
  return draftStartsAt == null ? null : draftStartsAt - days * dayMs
}

export function resolveSleeperKeeperFlow(league: SleeperKeeperLeague, now = Date.now()): {
  landing: SleeperKeeperLanding
  deadlineAt: string | null
} | null {
  if (league.platform?.trim().toLowerCase() !== 'sleeper') return null
  const settings = record(league.settings)
  const rawSettings = record(settings.raw_settings ?? settings.settings)
  const format = settings.sleeper_league_type ?? rawSettings.type
  if (format != null ? String(format) !== '1' : league.leagueType?.trim().toLowerCase() !== 'keeper') return null

  // The imported League lifecycle can retain its default or an earlier stage. Sleeper's status wins.
  const phase = nativeLeaguePhase({ ...league, lifecycleState: league.status?.trim() || league.lifecycleState })
  if (phase === 'Regular season' || phase === 'Playoffs' || phase === 'Offseason') return { landing: 'matchup', deadlineAt: null }
  if (phase === 'Draft') return { landing: 'draft-hq', deadlineAt: null }

  const window = record(settings.sleeper_keeper_window)
  const legacyWindow = sleeperKeeperWindowSnapshot(settings, settings.draft_start ?? settings.draft_date)
  const draftStartsAt = dateMs(window.draftStartsAt) ?? legacyWindow.draftStartsAt
  const rawDeadline = Object.hasOwn(window, 'deadline') ? window.deadline : legacyWindow.deadline
  const deadline = dateMs(settings.keeper_deadline_at ?? settings.keeperDeadlineAt) ?? keeperDeadlineMs(rawDeadline, draftStartsAt)
  const deadlineAt = deadline == null ? null : new Date(deadline).toISOString()
  const renewed = Boolean(window.previousLeagueId ?? legacyWindow.previousLeagueId)
  const noEarlyDeadline = rawDeadline == null || rawDeadline === '' || rawDeadline === '0' || rawDeadline === 0
  const keeperCount = settings.max_keepers ?? rawSettings.max_keepers
  // Sleeper allows returning managers to select keepers until the draft starts if there is no earlier deadline.
  const open = keeperCount !== 0 && keeperCount !== '0' &&
    (deadline != null ? deadline > now : renewed && noEarlyDeadline)
  return { landing: open ? 'keepers' : 'draft-hq', deadlineAt }
}
