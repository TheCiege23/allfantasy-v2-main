/**
 * Commissioner Hub — automation recipes (brief item 8).
 *
 * Five recipes a commissioner can switch on per league: lineup reminders, the
 * weekly recap, inactivity warnings, voting-deadline reminders and the playoff
 * announcement. Each posts ONE message into the league's own chat, where every
 * member already gets it by their own notification settings.
 *
 * ── Where the switches live ──────────────────────────────────────────────
 *
 * `League.settings.commissionerRecipes`, written through the existing
 * `PATCH /api/league/settings` `settingsMerge` path. That route is already
 * commissioner-gated (`requireCommissionerRole`, which admits co-commissioners)
 * and already writes a `settings_patch` audit row, so turning a recipe on shows
 * up in the hub's own timeline. No migration and no new route.
 *
 * ⚠ KNOWN RISK, RECORDED RATHER THAN HIDDEN: a forced re-import rebuilds
 * `League.settings` from the provider payload
 * (`ImportedLeagueCommitService.ts`, the `settingsJson` write) and drops every
 * key AllFantasy added — this one, `publicStandings` and the dues tracker alike.
 * A re-import therefore switches recipes back to their defaults. That bug is
 * tracked separately; the defaults below are chosen so the reset is the quiet
 * direction (everything off except the recap, which already runs today).
 *
 * ── What actually sends ──────────────────────────────────────────────────
 *
 * The weekly recap already runs for every Sleeper league (`/api/cron/weekly-awards`,
 * Tuesdays, no opt-in). Its switch here is an OPT-OUT that route now honours; it
 * defaults on for Sleeper. Native leagues can opt in; their recap reads finalized
 * AllFantasy matchups from the same Tuesday cron.
 *
 * The other four are sent by `runCommissionerRecipes`, riding the daily
 * `/api/cron/commissioner-workspace-refresh` fire. That sender is OFF until the
 * `commissioner_recipes_send_enabled` platform toggle is set — saving a switch
 * here never posts anything by itself, and the screen says so while it is off.
 *
 * Client-safe: no Prisma. `dueRecipeMessages` is the whole decision of what to
 * post; the job only reads rows and writes the messages it returns.
 */

import { commissionerActivityRules } from '@/lib/commissioner-hub/activityRules'
import { commissionerToolsMessages } from '@/lib/core-app/messages/commissionerTools'
import { messagesFor } from '@/lib/i18n/messages'

export type RecipeKey = 'lineupReminder' | 'weeklyRecap' | 'inactivityWarning' | 'votingDeadline' | 'playoffAnnouncement'

export const RECIPE_KEYS: RecipeKey[] = [
  'lineupReminder',
  'weeklyRecap',
  'inactivityWarning',
  'votingDeadline',
  'playoffAnnouncement',
]

export const RECIPES_SEND_TOGGLE = 'commissioner_recipes_send_enabled'
export const RECIPES_JOB_TYPE = 'commissioner.recipes'

export type RecipeDefinition = {
  key: RecipeKey
  label: string
  description: string
  cadence: string
  /** Null when the recipe works for this league; otherwise why it cannot. */
  unavailableReason: (league: RecipeLeague) => string | null
}

/**
 * What a recipe's availability depends on. `bestBall` is `isBestBallLeagueRow` (lib/core-app/leagueBestBall.ts),
 * the test Chimmy's lineup and slate-lock alerts skip by: a Best Ball league or a best ball Guilly league sets
 * its own lineup, so a "check your lineup" post names managers for a slot nobody can fill. `guilly` is
 * `eliminationFormat` (lib/core-app/railMatchupMode.ts): the last team standing wins, so there are no playoffs to
 * announce, and the platform's playoff week on file is only a default.
 */
export type RecipeLeague = { platform: string; sport: string; bestBall?: boolean; guilly?: boolean }

/** English, read straight from the catalog: the recipes job posts these words into league chat. */
const EN = commissionerToolsMessages.en

const nflOnly = (league: { sport: string }) =>
  league.sport.toUpperCase() === 'NFL' ? null : EN.recipesUnavailableNflOnly

export const RECIPES: RecipeDefinition[] = [
  {
    key: 'lineupReminder',
    label: EN.recipesLineupReminderLabel,
    description: EN.recipesLineupReminderDescription,
    cadence: EN.recipesLineupReminderCadence,
    unavailableReason: (league) => {
      if (league.bestBall) return EN.recipesUnavailableBestBall
      const p = league.platform.toLowerCase()
      if (p === 'mfl' || p === 'fantrax') {
        return p === 'mfl' ? EN.recipesUnavailableMflLineups : EN.recipesUnavailableFantraxLineups
      }
      return nflOnly(league)
    },
  },
  {
    key: 'weeklyRecap',
    label: EN.recipesWeeklyRecapLabel,
    description: EN.recipesWeeklyRecapDescription,
    cadence: EN.recipesWeeklyRecapCadence,
    unavailableReason: (league) => {
      const platform = league.platform.toLowerCase()
      return platform === 'sleeper' || ['manual', 'allfantasy', 'af', 'native'].includes(platform)
        ? null
        : EN.recipesUnavailableWeeklyRecap
    },
  },
  {
    key: 'inactivityWarning',
    label: EN.recipesInactivityWarningLabel,
    description: EN.recipesInactivityWarningDescription,
    cadence: EN.recipesInactivityWarningCadence,
    unavailableReason: () => null,
  },
  {
    key: 'votingDeadline',
    label: EN.recipesVotingDeadlineLabel,
    description: EN.recipesVotingDeadlineDescription,
    cadence: EN.recipesVotingDeadlineCadence,
    unavailableReason: () => null,
  },
  {
    key: 'playoffAnnouncement',
    label: EN.recipesPlayoffAnnouncementLabel,
    description: EN.recipesPlayoffAnnouncementDescription,
    cadence: EN.recipesPlayoffAnnouncementCadence,
    unavailableReason: (league) => (league.guilly ? EN.recipesUnavailableGuillyPlayoffs : nflOnly(league)),
  },
]

/** The catalog keys whose value is a plain string. */
type ToolsKey = { [K in keyof typeof EN]: (typeof EN)[K] extends string ? K : never }[keyof typeof EN]

/**
 * The catalog's words in the reader's language (2026-10-05), for the hub's Automations section. `RECIPES`
 * itself stays English: the recipes job reads it, and the posts it writes into league CHAT are league
 * content, not this reader's UI — they are deliberately left as written. Only the catalog the hub shows
 * is worded.
 */
const RECIPE_COPY_KEYS: Record<RecipeKey, { label: ToolsKey; description: ToolsKey; cadence: ToolsKey }> = {
  lineupReminder: {
    label: 'recipesLineupReminderLabel',
    description: 'recipesLineupReminderDescription',
    cadence: 'recipesLineupReminderCadence',
  },
  weeklyRecap: {
    label: 'recipesWeeklyRecapLabel',
    description: 'recipesWeeklyRecapDescription',
    cadence: 'recipesWeeklyRecapCadence',
  },
  inactivityWarning: {
    label: 'recipesInactivityWarningLabel',
    description: 'recipesInactivityWarningDescription',
    cadence: 'recipesInactivityWarningCadence',
  },
  votingDeadline: {
    label: 'recipesVotingDeadlineLabel',
    description: 'recipesVotingDeadlineDescription',
    cadence: 'recipesVotingDeadlineCadence',
  },
  playoffAnnouncement: {
    label: 'recipesPlayoffAnnouncementLabel',
    description: 'recipesPlayoffAnnouncementDescription',
    cadence: 'recipesPlayoffAnnouncementCadence',
  },
}

/** The unavailable reasons `RECIPES` can return, so each is worded by key. */
const UNAVAILABLE_KEYS = [
  'recipesUnavailableNflOnly',
  'recipesUnavailableMflLineups',
  'recipesUnavailableFantraxLineups',
  'recipesUnavailableWeeklyRecap',
  'recipesUnavailableBestBall',
  'recipesUnavailableGuillyPlayoffs',
] as const

/** One recipe as the hub's catalog shows it, in the reader's language (default English). */
export function recipeCatalogEntry(
  recipe: RecipeDefinition,
  league: RecipeLeague,
  language = 'en',
): { key: RecipeKey; label: string; description: string; cadence: string; unavailable: string | null } {
  const unavailable = recipe.unavailableReason(league)
  const m = messagesFor(commissionerToolsMessages, language)
  const copy = RECIPE_COPY_KEYS[recipe.key]
  const reasonKey = UNAVAILABLE_KEYS.find((k) => EN[k] === unavailable)
  return {
    key: recipe.key,
    label: m[copy.label],
    description: m[copy.description],
    cadence: m[copy.cadence],
    // A reason with no translation stays whole English rather than vanishing.
    unavailable: unavailable == null ? null : reasonKey ? m[reasonKey] : unavailable,
  }
}

export type RecipeSettings = {
  values: Record<RecipeKey, boolean>
  /** False when nothing has ever been saved — the values are the defaults. */
  saved: boolean
  updatedAt: string | null
}

export function defaultRecipeValue(key: RecipeKey, platform: string): boolean {
  // The recap already runs for Sleeper leagues; defaulting it off would silently stop it.
  return key === 'weeklyRecap' && platform.toLowerCase() === 'sleeper'
}

export function readRecipeSettings(settings: unknown, platform: string): RecipeSettings {
  const bag = settings && typeof settings === 'object' ? (settings as Record<string, unknown>) : {}
  const raw = bag.commissionerRecipes && typeof bag.commissionerRecipes === 'object'
    ? (bag.commissionerRecipes as Record<string, unknown>)
    : null
  const stored = raw?.recipes && typeof raw.recipes === 'object' ? (raw.recipes as Record<string, unknown>) : {}
  const values = {} as Record<RecipeKey, boolean>
  for (const key of RECIPE_KEYS) {
    values[key] = typeof stored[key] === 'boolean' ? (stored[key] as boolean) : defaultRecipeValue(key, platform)
  }
  return {
    values,
    saved: raw != null,
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : null,
  }
}

/**
 * The whole `commissionerRecipes` object to send as a `settingsMerge`.
 *
 * ⚠ ALWAYS THE WHOLE OBJECT. `settingsMerge` merges one level deep, so sending
 * `{ commissionerRecipes: { recipes: { lineupReminder: true } } }` would replace
 * the stored `recipes` with that single key and silently switch the others back
 * to their defaults.
 *
 * `active` exists so the daily job can find leagues with ANY sender-run recipe
 * on in one indexed JSON-path query, instead of reading every league's settings.
 */
export function buildRecipeSettingsMerge(
  current: Record<RecipeKey, boolean>,
  change: { key: RecipeKey; enabled: boolean },
  now: Date,
): { commissionerRecipes: { version: 1; recipes: Record<RecipeKey, boolean>; active: boolean; updatedAt: string } } {
  const recipes = { ...current, [change.key]: change.enabled }
  const active = RECIPE_KEYS.some((k) => k !== 'weeklyRecap' && recipes[k])
  return { commissionerRecipes: { version: 1, recipes, active, updatedAt: now.toISOString() } }
}

/** Whether the weekly-awards cron may post to this league. */
export function weeklyRecapAllowed(settings: unknown, platform: string): boolean {
  return readRecipeSettings(settings, platform).values.weeklyRecap
}

// ── What is due ─────────────────────────────────────────────────────────────

export type RecipeFacts = {
  now: Date
  leagueName: string
  sport: string
  platform: string
  /** Lineups set themselves (`RecipeLeague.bestBall`): no lineup reminder is ever due. */
  bestBall?: boolean
  /** A Guilly league (`RecipeLeague.guilly`): no playoff announcement is ever due. */
  guilly?: boolean
  /** pre_draft | drafting | in_season | complete */
  status: string | null
  lifecycleState?: string | null
  season: number | null
  currentWeek: number | null
  playoffStartWeek: number | null
  playoffSpots: number | null
  /** NFL regular-season kickoffs for the league's season. */
  kickoffs: Date[]
  emptyLineups: Array<{ name: string; empty: number }>
  inactiveTeams: string[]
  inactivityDays?: number
  /**
   * True when an imported league has not synced for two days. Lineups and idle
   * time are then last week's picture, and posting "these five managers have gone
   * quiet" to the whole league off it would be a public accusation built on our
   * own outage — measured on a test league whose stale sync made 13 of 12 teams
   * look inactive. Both of those recipes wait for fresh data.
   */
  dataStale: boolean
  /** Open league-chat polls. */
  polls: Array<{ id: string; question: string; closesAt: string | null }>
  /** Teams by record, best first. */
  standings: Array<{ name: string; wins: number; losses: number; ties: number }>
}

export type DueMessage = {
  recipe: RecipeKey
  /**
   * Identity of the thing being announced — the job records it once posted, so
   * the same reminder is never sent twice however often the job runs.
   */
  windowKey: string
  text: string
}

function easternDay(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}

/** Monday-anchored week key, so one inactivity nudge per week at most. */
function weekKey(d: Date): string {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const back = (day.getUTCDay() + 6) % 7
  return new Date(day.getTime() - back * 86_400_000).toISOString().slice(0, 10)
}

function list(names: string[], max = 6): string {
  const shown = names.slice(0, max).join(', ')
  return names.length > max ? `${shown} and ${names.length - max} more` : shown
}

export function dueRecipeMessages(values: Record<RecipeKey, boolean>, facts: RecipeFacts): DueMessage[] {
  const out: DueMessage[] = []
  const { inSeason } = commissionerActivityRules(facts)
  const league: RecipeLeague = { platform: facts.platform, sport: facts.sport, bestBall: facts.bestBall === true, guilly: facts.guilly === true }
  const usable = (key: RecipeKey) =>
    values[key] && (RECIPES.find((r) => r.key === key)?.unavailableReason(league) ?? null) === null

  // Lineup reminder — only on a day with NFL kickoffs, only in season, only when someone has a hole.
  if (usable('lineupReminder') && inSeason && !facts.dataStale) {
    const today = easternDay(facts.now)
    const gameDay = facts.kickoffs.some((k) => easternDay(k) === today && k.getTime() > facts.now.getTime())
    if (gameDay && facts.emptyLineups.length > 0) {
      out.push({
        recipe: 'lineupReminder',
        windowKey: `lineup:${today}`,
        text: [
          `🏈 Game day${facts.currentWeek ? ` — Week ${facts.currentWeek}` : ''}. Before kickoff, check your lineup.`,
          `Starting with an empty slot right now: ${list(
            facts.emptyLineups.map((t) => `${t.name} (${t.empty})`),
          )}.`,
        ].join('\n'),
      })
    }
  }

  // An explicit offseason window enables the same weekly reminder during that phase.
  if (usable('inactivityWarning') && !facts.dataStale && (facts.inactivityDays == null ? inSeason : facts.inactivityDays > 0) && facts.inactiveTeams.length > 0) {
    out.push({
      recipe: 'inactivityWarning',
      windowKey: `inactive:${weekKey(facts.now)}`,
      text: [
        `👋 Checking in: ${list(facts.inactiveTeams)} ${
          facts.inactiveTeams.length === 1 ? 'hasn’t' : 'haven’t'
        } made a trade, waiver claim or roster move in ${facts.inactivityDays == null ? 'two weeks' : facts.inactivityDays + ' days'}.`,
        'If you’re stepping away, tell the commissioner so the team can be covered.',
      ].join('\n'),
    })
  }

  // Voting deadline — polls closing in the next 24 hours, each reminded once.
  if (usable('votingDeadline')) {
    for (const p of facts.polls) {
      if (!p.closesAt) continue
      const ms = Date.parse(p.closesAt) - facts.now.getTime()
      if (ms <= 0 || ms > 24 * 60 * 60 * 1000) continue
      const hours = Math.max(1, Math.round(ms / (60 * 60 * 1000)))
      out.push({
        recipe: 'votingDeadline',
        windowKey: `vote:${p.id}`,
        text: `🗳️ Voting closes in about ${hours} ${hours === 1 ? 'hour' : 'hours'}: “${p.question}”. Cast your vote in league chat.`,
      })
    }
  }

  // Playoff announcement — once per season, the week playoffs begin.
  if (
    usable('playoffAnnouncement') &&
    inSeason &&
    facts.playoffStartWeek != null &&
    facts.currentWeek === facts.playoffStartWeek &&
    facts.season != null
  ) {
    const spots = facts.playoffSpots ?? 0
    const seeds = spots > 0 ? facts.standings.slice(0, spots) : []
    const lines = [`🏆 The ${facts.leagueName} playoffs start this week (Week ${facts.playoffStartWeek}).`]
    if (seeds.length > 0) {
      lines.push(
        `Seeds as the standings have them: ${seeds
          .map((t, i) => `${i + 1}. ${t.name} (${t.wins}-${t.losses}${t.ties ? `-${t.ties}` : ''})`)
          .join(' · ')}.`,
      )
      lines.push('Your platform’s bracket is the final word on seeding.')
    }
    out.push({ recipe: 'playoffAnnouncement', windowKey: `playoffs:${facts.season}`, text: lines.join('\n') })
  }

  return out
}
