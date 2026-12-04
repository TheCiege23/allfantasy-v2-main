/**
 * "Fine-tune your league" — the opt-in journey behind the Draft tab's "Want to fine-tune it?" door
 * (Simplify Phase 2, mockup artifacts/simplify-phase2 screens 6 and 6a, owner-approved 2026-12-03).
 * A new league is created on defaults; this is where a commissioner changes them, one topic per screen,
 * until the draft.
 *
 * Pure: the topic list reads its current answers from the same rows League Settings shows
 * (buildLeagueSettingsHome) plus the league's own fields, and the choices offered are the ones the
 * existing save paths accept. Nothing here saves.
 */
import type { SettingsHomeSection } from './buildLeagueSettingsHome'
import { leagueHasNoPlayoffs, type NoPlayoffLeagueShape } from '@/lib/playoff-settings/noPlayoffFormats'
import { LEGACY_TIMER_SECONDS, STANDARD_TIMER_SECONDS } from '@/lib/draft/draftSettingsPolicy'
import { draftFormatKeyForLeague, isDraftTypeAllowedOnSettingsTab } from '@/lib/draft-types/draftTypeRegistry'

export type FineTuneTopicId = 'draft' | 'teams' | 'scoring' | 'roster' | 'waivers' | 'playoffs'

export type FineTuneTopic = { id: FineTuneTopicId; label: string; value: string; pending: boolean }

export type FineTuneDraft = { type: string | null; dateIso: string | null; timerSeconds: number | null }

export type FineTuneLeague = NoPlayoffLeagueShape & {
  leagueSize?: number | null
  timezone?: string | null
  waiverType?: string | null
  waiverBudget?: number | null
  playoffTeams?: number | null
}

const LOADING = 'Loading…'
/** The draft row when its settings could not be read: never "Loading…" forever. */
export const DRAFT_LOAD_FAILED = "Couldn't load"

/** Which settings row decides whether the commissioner may edit each topic (a row with a `target`). */
const ROW_FOR: Record<FineTuneTopicId, string> = {
  draft: 'draft-shape',
  teams: 'teams',
  scoring: 'scoring',
  roster: 'roster',
  waivers: 'waivers',
  playoffs: 'playoffs',
}

const ORDER: readonly FineTuneTopicId[] = ['draft', 'teams', 'scoring', 'roster', 'waivers', 'playoffs']

const LABEL: Record<FineTuneTopicId, string> = {
  draft: 'Draft',
  teams: 'Teams',
  scoring: 'Scoring',
  roster: 'Roster',
  waivers: 'Waivers',
  playoffs: 'Playoffs',
}

export const DRAFT_ORDER_CHOICES = ['snake', 'linear', 'auction'] as const
export type DraftOrderChoice = (typeof DRAFT_ORDER_CHOICES)[number]

export const DRAFT_ORDER_LABEL: Record<DraftOrderChoice, string> = { snake: 'Snake', linear: 'Linear', auction: 'Auction' }

export const DRAFT_ORDER_HINT: Record<DraftOrderChoice, string> = {
  snake: 'Snake: the order flips each round, so the last pick in round 1 picks first in round 2.',
  linear: 'Linear: the same order every round. Common for rookie drafts.',
  auction: 'Auction: everyone gets the same budget and bids on players. Every manager can land anyone.',
}

const titleCase = (s: string) => s.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

export function draftOrderLabel(type: string | null | undefined): string {
  const t = String(type ?? 'snake').toLowerCase()
  return (DRAFT_ORDER_LABEL as Record<string, string>)[t] ?? titleCase(t)
}

/** The draft orders this league may switch between, as the draft settings save accepts them. */
export function draftOrderChoices(league: { leagueType?: string | null; leagueVariant?: string | null }): DraftOrderChoice[] {
  const key = draftFormatKeyForLeague(league)
  return DRAFT_ORDER_CHOICES.filter((t) => isDraftTypeAllowedOnSettingsTab(key, t))
}

/** "Sat, Dec 5 · 7:30 PM" in the league's zone; null when there is no usable date. */
export function formatDraftWhen(iso: string | null | undefined, timeZone: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const opts = (tz: string | undefined): Intl.DateTimeFormatOptions => ({
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(tz ? { timeZone: tz } : {}),
  })
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US', opts(timeZone || undefined)).formatToParts(d)
  } catch {
    parts = new Intl.DateTimeFormat('en-US', opts('America/New_York')).formatToParts(d)
  }
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('weekday')}, ${get('month')} ${get('day')} · ${get('hour')}:${get('minute')} ${get('dayPeriod')}`.trim()
}

/** "90 seconds", "1 minute", "4 hours". A long clock is how a league drafts over days; it is not a draft type. */
export function pickClockLabel(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return 'No clock'
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`
  if (seconds < 120 && seconds % 60 !== 0) return plural(seconds, 'second')
  if (seconds < 3600) return plural(Math.round(seconds / 60), 'minute')
  const h = seconds / 3600
  return Number.isInteger(h) ? plural(h, 'hour') : `${h.toFixed(1)} hours`
}

/**
 * The slider's stops: the standard list everyone may save, plus the league's current clock when it is a
 * legacy or custom one, so opening the screen never changes it.
 */
export function pickClockSteps(current: number | null | undefined): number[] {
  const steps = new Set<number>(STANDARD_TIMER_SECONDS)
  if (current != null && Number.isFinite(current) && current > 0) steps.add(current)
  return [...steps].sort((a, b) => a - b)
}

export const isStandardOrLegacyClock = (s: number) => STANDARD_TIMER_SECONDS.includes(s) || LEGACY_TIMER_SECONDS.includes(s)

/** The smallest league the Teams screen offers, before anyone joins. */
export const MIN_TEAMS_OFFERED = 4

/**
 * Team counts on offer: even sizes from the joined managers up, so nobody is pushed out (the save refuses
 * removing a claimed seat anyway). The current size always stays on the list, odd or not.
 */
export function teamCountChoices(current: number, joined: number): number[] {
  const floor = Math.max(MIN_TEAMS_OFFERED, joined + (joined % 2))
  const top = Math.max(20, current)
  const out = new Set<number>()
  for (let n = floor; n <= top; n += 2) out.add(n)
  if (current > 0) out.add(current)
  return [...out].sort((a, b) => a - b)
}

/** Playoff field sizes that fit this league. The current one stays on the list. */
export function playoffTeamChoices(teamCount: number, current: number | null | undefined): number[] {
  const out = new Set<number>([2, 4, 6, 8, 10, 12].filter((n) => n <= teamCount))
  if (current != null && current > 0) out.add(current)
  return [...out].sort((a, b) => a - b)
}

export const WAIVER_CHOICES = ['faab', 'rolling', 'reverse_standings', 'fcfs'] as const
export type WaiverChoice = (typeof WAIVER_CHOICES)[number]

export const WAIVER_LABEL: Record<WaiverChoice, [string, string]> = {
  faab: ['Free-agent budget', 'Everyone bids from the same budget. The highest bid wins the player.'],
  rolling: ['Rolling waivers', 'Whoever claims gets the player and drops to the back of the line.'],
  reverse_standings: ['Worst team first', 'The team lowest in the standings gets first claim every week.'],
  fcfs: ['First come, first served', 'No waiting period. Whoever adds a player first gets him.'],
}

export function waiverSummary(type: string | null | undefined, budget: number | null | undefined): string {
  const t = String(type ?? 'rolling').toLowerCase()
  if (t === 'faab') return `$${Number(budget ?? 100).toLocaleString('en-US')} free-agent budget`
  return (WAIVER_LABEL as Record<string, [string, string]>)[t]?.[0] ?? titleCase(t)
}

/**
 * The topics, in the mockup's order. A topic whose settings row the viewer cannot edit (no `target`) is
 * left out, as is Playoffs for formats that have none (Guillotine, Survivor, Big Brother).
 */
export function buildFineTuneTopics(input: {
  sections: readonly SettingsHomeSection[]
  league: FineTuneLeague
  teamCount: number
  draft: FineTuneDraft | null
  /** The draft settings read failed (so `draft` stays null). */
  draftLoadFailed?: boolean
}): FineTuneTopic[] {
  const rows = new Map(input.sections.flatMap((s) => s.rows).map((r) => [r.id, r]))
  const { league, draft } = input
  const out: FineTuneTopic[] = []
  for (const id of ORDER) {
    const row = rows.get(ROW_FOR[id])
    if (!row?.target) continue
    if (id === 'playoffs' && leagueHasNoPlayoffs(league)) continue
    let value: string
    let pending = Boolean(row.pending)
    switch (id) {
      case 'draft':
        if (!draft) {
          value = input.draftLoadFailed ? DRAFT_LOAD_FAILED : LOADING
          pending = true
        } else {
          value = `${draftOrderLabel(draft.type)} · ${formatDraftWhen(draft.dateIso, league.timezone) ?? 'date not set'}`
        }
        break
      case 'teams':
        value = String(input.teamCount)
        break
      case 'waivers':
        value = waiverSummary(league.waiverType, league.waiverBudget)
        break
      case 'playoffs':
        value = `${league.playoffTeams ?? 6} teams`
        break
      default:
        value = row.value
    }
    out.push({ id, label: LABEL[id], value, pending })
  }
  return out
}
