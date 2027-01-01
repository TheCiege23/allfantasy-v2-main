/**
 * "What runs itself" for the preview page, through the real builder (lib/commissioner-hub/runsItself.ts): only the
 * league and its record are made up, so the words, the order and the switches are the ones a live league gets.
 */
import { buildRunsItself, EMPTY_RECORD, type RunsItselfFormat, type RunsItselfInput, type RunsItselfView } from '@/lib/commissioner-hub/runsItself'
import { RECIPES, recipeCatalogEntry } from '@/lib/core-app/commissioner/recipes'

const at = (daysAgo: number, now: Date) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString()

export function previewRunsItself({ host, format = null, dynasty = false, bestBall = false, plan = true, now = new Date('2026-12-30T17:00:00Z') }: {
  /** The platform's name for an imported league ("Sleeper"); null for an AllFantasy league. */
  host: string | null
  format?: RunsItselfFormat | null
  dynasty?: boolean
  bestBall?: boolean
  /** The league owner holds AF Commissioner. */
  plan?: boolean
  now?: Date
}): RunsItselfView {
  const catalog: RunsItselfInput['messages']['catalog'] = {}
  const league = { platform: host ? host.toLowerCase() : 'manual', sport: 'NFL', bestBall, guilly: format === 'guillotine' }
  for (const recipe of RECIPES) {
    const en = recipeCatalogEntry(recipe, league, 'en')
    if (en.unavailable != null) continue
    const es = recipeCatalogEntry(recipe, league, 'es')
    catalog[recipe.key] = { label: { en: en.label, es: es.label }, detail: { en: en.description, es: es.description } }
  }
  const one = (daysAgo: number) => ({ n: 1, at: at(daysAgo, now) })
  return buildRunsItself({
    leagueId: 'kn-2026',
    now,
    host,
    facts: host ? null : {
      leagueId: 'kn-2026',
      settings: { fill_empty_starters: true },
      dynasty,
      commissionerPlan: plan,
      autopilotPlan: plan,
      rookieDraftAutoOpen: false,
      liveRookieOrderOn: false,
      tankingMonitorOn: false,
      tankingPenaltiesOn: false,
      holdFlaggedTradesMode: 'severe',
    },
    format,
    hasWaivers: true,
    hasPlayoffs: format !== 'guillotine',
    hasTrades: true,
    commissionerReviewsTrades: true,
    lineupSetsItself: bestBall,
    rookieOrderConfig: dynasty ? {} : null,
    autoSubsOn: host ? null : false,
    messages: {
      chimmyOn: true,
      recipes: { lineupReminder: true, weeklyRecap: true, inactivityWarning: false, votingDeadline: false, playoffAnnouncement: false },
      catalog,
      defaultOn: host ? ['weeklyRecap'] : [],
      locked: !plan,
    },
    deadlines: host ? null : { on: false, entitled: plan },
    storyline: { on: false, entitled: plan },
    record: {
      ...EMPTY_RECORD,
      syncedAt: host ? at(0.1, now) : null,
      waivers: host ? EMPTY_RECORD.waivers : { n: 2, at: at(1, now) },
      lastWaiverRunAt: host ? null : at(1, now),
      finalWeek: host ? null : 16,
      events: format === 'guillotine' ? { chop: one(2) } : format === 'big_brother' ? { step: { n: 3, at: at(1, now) }, eviction: one(2) } : {},
      chopped: format === 'guillotine' ? ['Gridiron Ghosts'] : [],
      playoffs: host || format ? EMPTY_RECORD.playoffs : one(2),
      posts: { weekly_awards: one(1), trade: { n: 2, at: at(3, now) } },
      scans: one(0.5),
      lastScanAt: at(0.5, now),
      receipts: host || bestBall ? [] : [
        { id: 'r1', kind: 'emptySpotsFilled', source: 'automation', at: at(3, now), week: 16 },
        { id: 'r2', kind: 'emptySpotsFilled', source: 'automation', at: at(3, now), week: 16 },
      ],
    },
  })
}
