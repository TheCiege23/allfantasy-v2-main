/**
 * "What runs itself" — every chore AllFantasy does for a commissioner, whether it is on, and what it did in the last
 * seven days (owner, 2026-12-31). One list: before this a commissioner had thirteen switches on one card, six on
 * another, two on a third and a status panel on a fourth, and no league of about 1,300 had ever changed one.
 *
 * Three rules for a row:
 *
 *   1. IT SAYS WHO IT ACTS FOR. "Fill empty starting spots" reads On in every league, but it only moves players for
 *      teams with no manager and for AF Pro managers who turned on automatic swaps (lib/lineup-automation/aiSwapPolicy).
 *   2. A ROW THAT CANNOT WORK HERE IS NOT LISTED. No NFL game-day reminder in an NBA league; no bracket row in a league
 *      with no playoffs; no deadline reminders while the platform is not sending them.
 *   3. THE SERVER SAYS HOW A SWITCH IS SAVED (`save`). Some switches must send settings back whole or lose them (the
 *      message recipes, the rookie order), so the request is written here, from what is stored, and the page only sends it.
 *
 * Every "done" line is counted from a row the work itself wrote. Nothing is estimated, and nothing with no record is
 * claimed: a week's scoring has no timestamp, so it is a fact on its chore ("Week 14 is final"), never a line here.
 *
 * Pure. The reads are in `./runsItselfService.ts`.
 */
import { buildAutomationOverview, type AutomationFacts, type AutomationRow } from './automationOverview'
import { automationToggleRequest } from './automationToggles'
import { countRecapReceipts, recapLines } from './weeklyAutomationRecap'
import type { Receipt } from './productivity'
import { buildRecipeSettingsMerge, RECIPE_KEYS, type RecipeKey } from '@/lib/core-app/commissioner/recipes'
import { buildChimmySpeaksUpMerge } from '@/lib/league-chat/chimmyIdentity'

export type Words = { en: string; es: string }
export type ChoreGroup = 'always' | 'lineups' | 'trades' | 'drafts' | 'chat'
/** `always` has no switch: the league cannot run without it. */
export type ChoreState = 'always' | 'on' | 'off' | 'needs_plan'
export type ChoreSave = { url: string; method: 'POST' | 'PUT' | 'PATCH'; on: Record<string, unknown>; off: Record<string, unknown> }

export type Chore = {
  key: string
  group: ChoreGroup
  label: Words
  detail: Words
  state: ChoreState
  /** When it last did something in this league. Null: no record of it. */
  lastAt: string | null
  save: ChoreSave | null
  /** Where the rest of its choices are, when there is more to it than on or off. */
  options: string | null
}

export type DoneLine = { key: string; text: Words; at: string | null }

export type RunsItselfFormat = 'guillotine' | 'big_brother' | 'survivor' | 'zombie' | 'pirate'

/** How many times something is on record in the last seven days, and when it last was. */
export type Tally = { n: number; at: string | null }
const NONE: Tally = { n: 0, at: null }

export type RunsItselfRecord = {
  /** Imported: the last sync, whenever it was. */
  syncedAt: string | null
  waivers: Tally
  /** The last waiver run on record, in the window or not. */
  lastWaiverRunAt: string | null
  /** The last week whose every recorded matchup is final; null before week 1 is. */
  finalWeek: number | null
  /** What the format's own engine recorded, by the event name it writes. */
  events: Record<string, Tally>
  /** The teams chopped in the window, in Guillotine. */
  chopped: string[]
  playoffs: Tally
  /** Posts AllFantasy made in league chat, by kind: a Chimmy moment, a recipe key, or `storyline`. */
  posts: Record<string, Tally>
  scans: Tally
  lastScanAt: string | null
  autoApprovedTrades: Tally
  receipts: readonly Receipt[]
}

export const EMPTY_RECORD: RunsItselfRecord = {
  syncedAt: null, waivers: NONE, lastWaiverRunAt: null, finalWeek: null, events: {}, chopped: [], playoffs: NONE,
  posts: {}, scans: NONE, lastScanAt: null, autoApprovedTrades: NONE, receipts: [],
}

export type RunsItselfInput = {
  leagueId: string
  now: Date
  /** The platform's name for an imported league ("Sleeper"); null when AllFantasy runs the league. */
  host: string | null
  /** An AllFantasy league's switches (./automationOverviewService). Null for an imported one. */
  facts: AutomationFacts | null
  format: RunsItselfFormat | null
  hasWaivers: boolean
  hasPlayoffs: boolean
  hasTrades: boolean
  /** Trades wait for the commissioner. False for an instant or league-vote league, where there is no review to miss. */
  commissionerReviewsTrades: boolean
  /** Best ball: the lineup sets itself, so there is none to fill, minimum or take over. */
  lineupSetsItself: boolean
  /** The rookie order's saved settings, sent back whole when its switch is flipped. */
  rookieOrderConfig: Record<string, unknown> | null
  /** League-wide auto-subs; null for an imported league. */
  autoSubsOn: boolean | null
  messages: {
    chimmyOn: boolean
    recipes: Record<RecipeKey, boolean>
    /** Name and line for each recipe this league can use, in both languages. A recipe that cannot work is absent. */
    catalog: Partial<Record<RecipeKey, { label: Words; detail: Words }>>
    /** On before anyone chose: the weekly recap in a Sleeper league. Never behind a plan. */
    defaultOn: readonly RecipeKey[]
    /** This reader's plan does not include automated messages. */
    locked: boolean
  }
  /** Null while the platform is not sending them, or for an imported league where the post has no chat to go to. */
  deadlines: { on: boolean; entitled: boolean } | null
  storyline: { on: boolean; entitled: boolean; mode?: string; offseason?: boolean } | null
  record: RunsItselfRecord
}

export type RunsItselfView = {
  host: string | null
  done: DoneLine[]
  chores: Chore[]
  /** How many run here now, the ones with no switch included. */
  on: number
  /** The keys of switches that are off and that most leagues want on: one button turns them all on. */
  recommended: string[]
}

/**
 * The same set as the "recommended" preset (./automationPreset.ts), which says why each is in it and why taxi rules and
 * trade approval are not. Here it is only the ones this league can use and has off.
 */
export const RECOMMENDED_CHORES: readonly string[] = [
  'fill_empty_starters', 'draft_as_me', 'eliminated_lineups', 'ir_auto_move', 'tanking', 'rookie_draft_opens', 'rookie_draft_starts', 'live_rookie_order',
]

const w = (en: string, es: string): Words => ({ en, es })
const WINDOW_MS = 7 * 86_400_000

const FORMAT_CHORE: Record<RunsItselfFormat, { label: Words; detail: Words }> = {
  guillotine: { label: w('Chops the lowest team', 'Elimina al equipo más bajo'), detail: w('When each week is final.', 'Cuando la semana es definitiva.') },
  big_brother: { label: w('Runs the house', 'Lleva la casa'), detail: w('Comps, votes and evictions, on the clock you set.', 'Competencias, votos y eliminaciones, con los plazos que pusiste.') },
  survivor: { label: w('Runs the island', 'Lleva la isla'), detail: w('Challenges, votes and eliminations.', 'Retos, votos y eliminaciones.') },
  zombie: { label: w('Settles the outbreak', 'Resuelve el brote'), detail: w('Infections, items and winnings, each week.', 'Infecciones, objetos y ganancias, cada semana.') },
  pirate: { label: w('Moves plundered players', 'Mueve a los jugadores saqueados'), detail: w('As soon as a plunder is settled.', 'En cuanto se resuelve un saqueo.') },
}

/** The switches' names and one line each. A row missing here keeps the words its own builder wrote. */
const SWITCH_COPY: Record<string, { label: Words; detail: Words }> = {
  fill_empty_starters: {
    label: w('Fill empty starting spots', 'Llenar puestos titulares vacíos'),
    detail: w('For teams with no manager, and AF Pro managers who turned on automatic swaps.', 'Para equipos sin mánager y mánagers con AF Pro que activaron los cambios automáticos.'),
  },
  auto_subs: {
    label: w('Auto-subs', 'Suplentes automáticos'),
    detail: w('Plays the backup an AF Pro manager picked when a starter is ruled out.', 'Pone al suplente que eligió un mánager con AF Pro cuando un titular queda fuera.'),
  },
  auto_handover: {
    label: w('Take over a quiet team', 'Hacerse cargo de un equipo inactivo'),
    detail: w('AllFantasy sets its lineup after 14 days with no activity.', 'AllFantasy pone su alineación tras 14 días sin actividad.'),
  },
  eliminated_lineups: {
    label: w('Keep eliminated teams playing', 'Que los eliminados sigan compitiendo'),
    detail: w('Fills their empty spots, so nobody gets a free win.', 'Llena sus puestos vacíos para que nadie gane gratis.'),
  },
  ir_auto_move: {
    label: w('Move healthy players off IR', 'Sacar de IR a los jugadores sanos'),
    detail: w('To the bench, once they are activated.', 'A la banca, cuando los activan.'),
  },
  trade_review_auto_approve: {
    label: w('Approve trades nobody reviewed', 'Aprobar intercambios sin revisar'),
    detail: w('After 48 hours, when nothing was flagged.', 'Tras 48 horas, si nada fue marcado.'),
  },
  hold_flagged_trades: {
    label: w('Hold suspicious trades', 'Retener intercambios sospechosos'),
    detail: w('They wait for you before the rosters move.', 'Te esperan antes de mover las plantillas.'),
  },
  tanking: {
    label: w('Watch for tanking', 'Vigilar el tanking'),
    detail: w('Flags teams that stop trying to win.', 'Marca a los equipos que dejan de intentar ganar.'),
  },
  taxi_rules: {
    label: w('Enforce taxi squad rules', 'Aplicar las reglas del taxi squad'),
    detail: w('On every save, with a warning before each deadline.', 'En cada guardado, con aviso antes de cada plazo.'),
  },
  draft_as_me: {
    label: w('Make missed draft picks', 'Hacer los picks perdidos'),
    detail: w('The way that manager drafts.', 'Como draftea ese mánager.'),
  },
  rookie_draft_opens: {
    label: w('Open the rookie draft', 'Abrir el draft de novatos'),
    detail: w('On the sport’s calendar.', 'Según el calendario del deporte.'),
  },
  rookie_draft_starts: {
    label: w('Start the rookie draft', 'Empezar el draft de novatos'),
    detail: w('7 days after it opens.', '7 días después de abrirse.'),
  },
  live_rookie_order: {
    label: w('Keep the rookie draft order current', 'Mantener al día el orden del draft de novatos'),
    detail: w('Each spot locks as the playoffs finish.', 'Cada puesto se fija al terminar los playoffs.'),
  },
}

const GROUP_OF: Record<string, ChoreGroup> = {
  fill_empty_starters: 'lineups', managed_teams: 'lineups', auto_handover: 'lineups', eliminated_lineups: 'lineups', ir_auto_move: 'lineups',
  tanking: 'trades', trade_review_auto_approve: 'trades', hold_flagged_trades: 'trades', taxi_rules: 'trades',
  draft_as_me: 'drafts', rookie_draft_opens: 'drafts', rookie_draft_starts: 'drafts', live_rookie_order: 'drafts',
}

/** Nothing to do here: no lineup to set, no trades to review, no bracket to be knocked out of. */
function cannotWork(key: string, input: RunsItselfInput): boolean {
  if (input.lineupSetsItself && ['fill_empty_starters', 'auto_handover', 'eliminated_lineups'].includes(key)) return true
  if (!input.hasPlayoffs && key === 'eliminated_lineups') return true
  if (!input.commissionerReviewsTrades && key === 'trade_review_auto_approve') return true
  return !input.hasTrades && ['trade_review_auto_approve', 'hold_flagged_trades'].includes(key)
}

/** Switches whose stored choice says more than on: the row reads that choice while it is on. */
const SAYS_ITS_CHOICE: ReadonlySet<string> = new Set(['managed_teams', 'auto_handover', 'eliminated_lineups', 'hold_flagged_trades', 'rookie_draft_opens', 'rookie_draft_starts'])

/** The automations whose receipts prove them (`RECAP_ACTIONS`), for "last did something". */
const RECEIPTS_OF: Record<string, ReadonlyArray<Receipt['kind']>> = {
  fill_empty_starters: ['emptySpotsFilled'],
  managed_teams: ['managedLineupsSet', 'autopilotClaims'],
  auto_handover: ['autoHandovers'],
  eliminated_lineups: ['eliminatedLineupsFilled'],
  ir_auto_move: ['irMoves'],
  tanking: ['tankingWarnings', 'tankingPenalties'],
  draft_as_me: ['autoPicks'],
}

const latest = (...at: Array<string | null | undefined>): string | null =>
  at.filter((v): v is string => Boolean(v)).sort().at(-1) ?? null

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`

/** How each switch is saved: the request its own card already sends, so the same checks and audit apply. */
function saveOf(key: string, input: RunsItselfInput, facts: AutomationFacts): ChoreSave | null {
  const base = `/api/leagues/${encodeURIComponent(input.leagueId)}`
  switch (key) {
    case 'fill_empty_starters':
    case 'auto_handover':
    case 'rookie_draft_opens':
    case 'rookie_draft_starts':
    case 'trade_review_auto_approve': {
      const on = automationToggleRequest(input.leagueId, key, true)
      return { url: on.url, method: on.method, on: on.body, off: automationToggleRequest(input.leagueId, key, false).body }
    }
    case 'eliminated_lineups':
      // The same standard the recommended setup uses (./automationPresetService.ts).
      return { url: `${base}/eliminated-lineups`, method: 'POST', on: { rule: { enabled: true, standard: 'playable', autoFill: true } }, off: { rule: { enabled: false } } }
    case 'ir_auto_move':
      return { url: `${base}/ir-auto-move`, method: 'POST', on: { rule: { enabled: true } }, off: { rule: { enabled: false } } }
    case 'draft_as_me':
      return { url: `${base}/inactive-managers`, method: 'POST', on: { draftAsMe: true }, off: { draftAsMe: false } }
    case 'tanking':
      return { url: `${base}/integrity`, method: 'PUT', on: { tankingMonitorEnabled: true }, off: { tankingMonitorEnabled: false } }
    case 'hold_flagged_trades':
      return { url: `${base}/integrity`, method: 'PUT', on: { holdFlaggedTradesMode: facts.holdFlaggedTradesMode === 'all' ? 'all' : 'severe' }, off: { holdFlaggedTradesMode: 'off' } }
    case 'live_rookie_order': {
      // A save with no `config` would put the order back on its defaults.
      const config = input.rookieOrderConfig
      return {
        url: `/api/commissioner/leagues/${encodeURIComponent(input.leagueId)}/rookie-draft-order/live`, method: 'PUT',
        on: { enabled: true, ...(config ? { config } : {}) }, off: { enabled: false, ...(config ? { config } : {}) },
      }
    }
    default:
      // `taxi_rules` enforces rules a commissioner should read first, and `managed_teams` is chosen team by team.
      return null
  }
}

/** Where the rest of a switch's choices are. Only for a row with more to choose than on or off. */
function optionsOf(key: string, leagueId: string): string | null {
  const league = `/league/${encodeURIComponent(leagueId)}`
  switch (key) {
    case 'managed_teams':
    case 'auto_handover':
    case 'eliminated_lineups':
    case 'auto_subs':
      return `${league}?view=commissioner#af-lsh-ops`
    case 'tanking':
    case 'hold_flagged_trades':
      return `${league}/commissioner/integrity`
    case 'taxi_rules':
    case 'rookie_draft_opens':
    case 'rookie_draft_starts':
    case 'live_rookie_order':
      return `${league}?view=settings`
    default:
      return null
  }
}

function switchRow(row: AutomationRow, input: RunsItselfInput, facts: AutomationFacts): Chore {
  const copy = SWITCH_COPY[row.key] ?? { label: w(row.label, row.label), detail: w(row.detail ?? '', row.detailEs ?? '') }
  const chosen = row.state === 'on' && SAYS_ITS_CHOICE.has(row.key) && row.detail
  const kinds = RECEIPTS_OF[row.key] ?? []
  const lastReceipt = latest(...input.record.receipts.filter((r) => kinds.includes(r.kind)).map((r) => r.at))
  return {
    key: row.key,
    group: GROUP_OF[row.key] ?? 'lineups',
    label: copy.label,
    detail: chosen ? w(sentence(row.detail ?? ''), sentence(row.detailEs ?? '')) : copy.detail,
    state: row.state,
    lastAt: row.key === 'trade_review_auto_approve' ? input.record.autoApprovedTrades.at : lastReceipt,
    // The plan is checked again by each endpoint; a row that needs one shows no switch to press and be refused.
    save: row.state === 'needs_plan' ? null : saveOf(row.key, input, facts),
    options: row.state === 'needs_plan' ? null : optionsOf(row.key, input.leagueId),
  }
}

function alwaysOn(input: RunsItselfInput): Chore[] {
  const { record } = input
  const league = `/league/${encodeURIComponent(input.leagueId)}`
  const row = (key: string, label: Words, detail: Words, lastAt: string | null, options: string | null = null): Chore =>
    ({ key, group: 'always', label, detail, state: 'always', lastAt, save: null, options })
  const rows: Chore[] = []

  if (input.host) {
    // A league that has stopped syncing has a to-do card saying so; this row would contradict it.
    const fresh = record.syncedAt != null && input.now.getTime() - Date.parse(record.syncedAt) < WINDOW_MS
    if (fresh) rows.push(row('sync', w(`Keeps up with ${input.host}`, `Se mantiene al día con ${input.host}`), w('Rosters, scores, trades and standings.', 'Plantillas, puntuaciones, intercambios y clasificación.'), record.syncedAt))
  } else {
    if (input.hasWaivers) rows.push(row('waivers', w('Runs waivers', 'Procesa los reclamos'), w('On the schedule you set.', 'En el horario que pusiste.'), latest(record.waivers.at, record.lastWaiverRunAt), `${league}?view=commissioner#af-lsh-waiverrun`))
    rows.push(row('scoring', w('Scores the games', 'Puntúa los partidos'), record.finalWeek != null
      ? w(`Week ${record.finalWeek} is final.`, `La semana ${record.finalWeek} es definitiva.`)
      : w('Closes each week and updates the standings.', 'Cierra cada semana y actualiza la clasificación.'), null))
    if (input.format) rows.push(row(input.format, FORMAT_CHORE[input.format].label, FORMAT_CHORE[input.format].detail, latest(...Object.values(record.events).map((e) => e.at))))
    if (input.hasPlayoffs) rows.push(row('playoffs', w('Runs the playoffs', 'Lleva los playoffs'), w('Seeds the bracket and moves winners on.', 'Arma el cuadro y avanza a los ganadores.'), record.playoffs.at))
  }
  if (record.lastScanAt) rows.push(row('trade_scan', w('Checks trades and claims', 'Revisa intercambios y reclamos'), w('Flags anything odd for you to look at.', 'Marca lo que parezca raro para que lo veas.'), latest(record.scans.at, record.lastScanAt), `${league}/commissioner/integrity`))
  return rows
}

function messageRows(input: RunsItselfInput): Chore[] {
  const { messages, record } = input
  const id = encodeURIComponent(input.leagueId)
  const patch = (on: Record<string, unknown>, off: Record<string, unknown>): ChoreSave => ({
    url: '/api/league/settings', method: 'PATCH',
    on: { leagueId: input.leagueId, settingsMerge: on }, off: { leagueId: input.leagueId, settingsMerge: off },
  })
  const rows: Chore[] = [{
    key: 'chimmy_speaks_up', group: 'chat',
    label: w('Chimmy speaks up in league chat', 'Chimmy habla en el chat de la liga'),
    detail: w('The weekly awards and a take on every trade.', 'Los premios de la semana y su opinión de cada intercambio.'),
    // On for every league from the start, on any plan, so turning it off or back on is never behind one.
    state: messages.chimmyOn ? 'on' : 'off',
    lastAt: latest(...['weekly_awards', 'trade', 'close_finish', 'upset', 'starter_injury', 'playoff_story', 'season_recap'].map((k) => record.posts[k]?.at)),
    save: patch(buildChimmySpeaksUpMerge(true), buildChimmySpeaksUpMerge(false)),
    options: null,
  }]
  for (const key of RECIPE_KEYS) {
    const copy = messages.catalog[key]
    if (!copy) continue
    const on = messages.recipes[key]
    const free = messages.defaultOn.includes(key)
    const needsPlan = messages.locked && !free && !on
    rows.push({
      key, group: 'chat', label: copy.label, detail: copy.detail,
      state: needsPlan ? 'needs_plan' : on ? 'on' : 'off',
      lastAt: key === 'weeklyRecap' ? (record.posts.weekly_awards?.at ?? null) : (record.posts[key]?.at ?? null),
      save: needsPlan ? null : patch(
        buildRecipeSettingsMerge(messages.recipes, { key, enabled: true }, input.now),
        buildRecipeSettingsMerge(messages.recipes, { key, enabled: false }, input.now),
      ),
      options: null,
    })
  }
  if (input.deadlines) {
    const needsPlan = !input.deadlines.entitled && !input.deadlines.on
    rows.push({
      key: 'deadline_reminders', group: 'chat',
      label: w('Deadline reminders', 'Recordatorios de plazos'),
      detail: w('Only to managers who still have something to do.', 'Solo a los mánagers a los que les falta algo por hacer.'),
      state: needsPlan ? 'needs_plan' : input.deadlines.on ? 'on' : 'off',
      lastAt: null,
      save: needsPlan ? null : { url: `/api/commissioner/leagues/${id}/deadline-autopilot`, method: 'PUT', on: { enabled: true }, off: { enabled: false } },
      options: null,
    })
  }
  if (input.storyline) {
    const needsPlan = !input.storyline.entitled && !input.storyline.on
    const coverage = input.storyline.mode === 'review'
      ? w('Only approved stories go to league chat.', 'Solo se publican las historias aprobadas.')
      : input.storyline.mode === 'matchups' ? w('Matchup stories and a league headline.', 'Duelos y un titular de liga.')
      : input.storyline.mode === 'all' ? w('All eligible stories except exclusions.', 'Todas las historias salvo las excluidas.')
      : w('The week’s best storyline, posted in league chat.', 'La mejor historia de la semana, publicada en el chat de la liga.')
    rows.push({
      key: 'storyline', group: 'chat',
      label: w('Story of the week', 'La historia de la semana'),
      detail: input.storyline.offseason
        ? w(coverage.en + ' Offseason schedule on in Storyline Studio.', coverage.es + ' Envíos de pretemporada activos en Storyline Studio.')
        : coverage,
      state: needsPlan ? 'needs_plan' : input.storyline.on ? 'on' : 'off',
      lastAt: record.posts.storyline?.at ?? null,
      save: needsPlan ? null : { url: `/api/leagues/${id}/storylines`, method: 'PUT', on: { autoPost: true }, off: { autoPost: false } },
      options: null,
    })
  }
  return rows
}

/** "Ann, Bo and Cy". */
const listOf = (names: readonly string[], and: string): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${and} ${names.at(-1)}`

const times = (n: number, one: Words, many: (n: number) => Words): Words => (n === 1 ? one : many(n))

/** One line per event each format's engine writes (`RunsItselfRecord.events`). An event with no line here is not shown. */
const EVENT_DONE: Record<string, (n: number) => Words> = {
  // Big Brother (lib/big-brother/BigBrotherAuditLog.ts)
  step: (n) => times(n, w('Moved the house to its next step.', 'Llevó la casa a su siguiente paso.'), (k) => w(`Moved the house on ${k} steps.`, `Hizo avanzar la casa ${k} pasos.`)),
  week_scored: () => w('Scored the week’s competition.', 'Puntuó la competencia de la semana.'),
  eviction: (n) => times(n, w('Ran the eviction.', 'Hizo la eliminación.'), (k) => w(`Ran ${k} evictions.`, `Hizo ${k} eliminaciones.`)),
  // Survivor (survivor_audit_entries.action)
  council_closed: (n) => times(n, w('Ran Tribal Council.', 'Llevó a cabo el Consejo Tribal.'), (k) => w(`Ran ${k} Tribal Councils.`, `Llevó a cabo ${k} Consejos Tribales.`)),
  WEEK_ADVANCED: (n) => times(n, w('Moved the island to a new week.', 'Pasó la isla a una nueva semana.'), (k) => w(`Moved the island on ${k} weeks.`, `Hizo avanzar la isla ${k} semanas.`)),
  weekly_recap_posted: () => w('Posted the island recap.', 'Publicó el resumen de la isla.'),
  // Zombie and Pirate: their own tables.
  infections: (n) => times(n, w('Settled the week’s infections.', 'Resolvió las infecciones de la semana.'), (k) => w(`Settled ${k} weeks of infections.`, `Resolvió ${k} semanas de infecciones.`)),
  plunder: (n) => times(n, w('Moved 1 plundered player.', 'Movió a 1 jugador saqueado.'), (k) => w(`Moved ${k} plundered players.`, `Movió a ${k} jugadores saqueados.`)),
}

const POST_DONE: Record<string, (n: number) => Words> = {
  weekly_awards: () => w('Posted the weekly awards in league chat.', 'Publicó los premios de la semana en el chat de la liga.'),
  season_recap: () => w('Posted the season recap.', 'Publicó el resumen de la temporada.'),
  playoff_story: (n) => times(n, w('Told a playoff story in league chat.', 'Contó una historia de playoffs en el chat de la liga.'), (k) => w(`Told ${k} playoff stories in league chat.`, `Contó ${k} historias de playoffs en el chat de la liga.`)),
  trade: (n) => times(n, w('Gave a take on 1 trade.', 'Opinó de 1 intercambio.'), (k) => w(`Gave a take on ${k} trades.`, `Opinó de ${k} intercambios.`)),
  storyline: () => w('Posted the story of the week.', 'Publicó la historia de la semana.'),
  lineupReminder: (n) => times(n, w('Reminded managers about an empty lineup spot.', 'Recordó a los mánagers un puesto vacío.'), (k) => w(`Sent ${k} lineup reminders.`, `Envió ${k} recordatorios de alineación.`)),
  inactivityWarning: () => w('Checked in on quiet managers.', 'Preguntó por los mánagers inactivos.'),
  votingDeadline: (n) => times(n, w('Reminded the league that a vote was closing.', 'Recordó a la liga que una votación cerraba.'), (k) => w(`Sent ${k} reminders that a vote was closing.`, `Envió ${k} recordatorios de votaciones por cerrar.`)),
  playoffAnnouncement: () => w('Announced the playoffs.', 'Anunció los playoffs.'),
}

/** What is on record for the last seven days, newest first. */
export function doneLines(input: Pick<RunsItselfInput, 'host' | 'now' | 'record'>): DoneLine[] {
  const { record } = input
  const lines: DoneLine[] = []
  const add = (key: string, t: Tally, text: (n: number) => Words) => {
    if (t.n > 0) lines.push({ key, text: text(t.n), at: t.at })
  }
  if (input.host && record.syncedAt && input.now.getTime() - Date.parse(record.syncedAt) < WINDOW_MS) {
    lines.push({ key: 'sync', text: w(`Updated the league from ${input.host}.`, `Actualizó la liga desde ${input.host}.`), at: record.syncedAt })
  }
  add('waivers', record.waivers, (n) => times(n, w('Ran waivers.', 'Procesó los reclamos.'), (k) => w(`Ran waivers ${k} times.`, `Procesó los reclamos ${k} veces.`)))
  if (record.chopped.length) add('chop', record.events.chop ?? NONE, () => w(`Chopped ${listOf(record.chopped, 'and')}.`, `Eliminó a ${listOf(record.chopped, 'y')}.`))
  for (const [event, text] of Object.entries(EVENT_DONE)) add(event, record.events[event] ?? NONE, text)
  add('playoffs', record.playoffs, () => w('Updated the playoff bracket.', 'Actualizó el cuadro de playoffs.'))
  for (const [kind, text] of Object.entries(POST_DONE)) add(`post:${kind}`, record.posts[kind] ?? NONE, text)
  add('scan', record.scans, () => w('Checked new trades and claims for anything odd.', 'Revisó los intercambios y reclamos nuevos.'))
  add('auto_approved', record.autoApprovedTrades, (n) => times(n, w('Approved 1 trade nobody reviewed.', 'Aprobó 1 intercambio sin revisar.'), (k) => w(`Approved ${k} trades nobody reviewed.`, `Aprobó ${k} intercambios sin revisar.`)))
  for (const kind of [...new Set(record.receipts.map((r) => r.kind))]) {
    const own = record.receipts.filter((r) => r.kind === kind)
    const counts = countRecapReceipts(own)
    const [en] = recapLines(counts, 'en')
    const [es] = recapLines(counts, 'es')
    if (en && es) lines.push({ key: `receipt:${kind}`, text: w(sentence(en), sentence(es)), at: latest(...own.map((r) => r.at)) })
  }
  return lines.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '') || a.key.localeCompare(b.key))
}

export function buildRunsItself(input: RunsItselfInput): RunsItselfView {
  const chores = [...alwaysOn(input)]
  const facts = input.facts
  if (facts) {
    // "Teams AllFantasy runs" is a fact about teams already handed over, so it is listed once there is one.
    const rows = buildAutomationOverview(facts).filter((r) => !cannotWork(r.key, input) && (r.key !== 'managed_teams' || r.state === 'on'))
    for (const r of rows) chores.push(switchRow(r, input, facts))
    if (input.autoSubsOn != null && !input.lineupSetsItself) {
      const url = `/api/core/native-auto-subs/commissioner?league=${encodeURIComponent(input.leagueId)}`
      chores.splice(chores.findIndex((c) => c.key === 'fill_empty_starters') + 1, 0, {
        key: 'auto_subs', group: 'lineups', ...SWITCH_COPY.auto_subs, state: input.autoSubsOn ? 'on' : 'off', lastAt: null,
        save: { url, method: 'PUT', on: { enabled: true, expectedEnabled: input.autoSubsOn }, off: { enabled: false, expectedEnabled: input.autoSubsOn } },
        options: optionsOf('auto_subs', input.leagueId),
      })
    }
  }
  chores.push(...messageRows(input))
  return {
    host: input.host,
    done: doneLines(input),
    chores,
    on: chores.filter((c) => c.state === 'on' || c.state === 'always').length,
    recommended: chores.filter((c) => c.state === 'off' && c.save && RECOMMENDED_CHORES.includes(c.key)).map((c) => c.key),
  }
}
