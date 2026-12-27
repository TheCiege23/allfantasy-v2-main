/**
 * The league log (docs/AF_COMMISSIONER_SETTINGS_SPEC.md §2.1, "Audit log"): every commissioner
 * action, written in plain words, readable by the whole league unless the commissioner sets it to
 * "commish only". Free for every league. Rows come from `LeagueAuditLog`.
 *
 * ⚠ MEMBERS SEE THE SENTENCE, NEVER THE ROW. An audit row's before/after state can carry things the
 * league must not see (a sealed draw, a co-commissioner's scopes, a dispute's private text). So a
 * member gets only the line `describeLogEntry` builds from the few fields it names, and only for the
 * action types listed in `LOG_ACTIONS` with `members: true`. Anything else — automation runs, system
 * jobs, types added later — reaches commissioners only, until someone decides how to word it here.
 *
 * Pure.
 */

export const LEAGUE_LOG_VISIBILITY_KEY = 'league_log_visibility'
export type LeagueLogVisibility = 'league' | 'commish_only'
export const DEFAULT_LEAGUE_LOG_VISIBILITY: LeagueLogVisibility = 'league'

export function readLeagueLogVisibility(settings: unknown): LeagueLogVisibility {
  const s = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {}
  return s[LEAGUE_LOG_VISIBILITY_KEY] === 'commish_only' ? 'commish_only' : DEFAULT_LEAGUE_LOG_VISIBILITY
}

/** Validate a save; unknown values are refused rather than read as the default. */
export function parseLeagueLogVisibility(value: unknown): { ok: true; value: LeagueLogVisibility } | { ok: false; error: string } {
  if (value === 'league' || value === 'commish_only') return { ok: true, value }
  return { ok: false, error: 'The league log is either visible to the league or commish only.' }
}

export type LogLang = 'en' | 'es'
export type LogCategory = 'settings' | 'scoring' | 'rosters' | 'rulings' | 'money' | 'draft' | 'league'

export const LOG_CATEGORY_LABELS: Record<LogCategory, { en: string; es: string }> = {
  settings: { en: 'Settings', es: 'Ajustes' },
  scoring: { en: 'Scores & standings', es: 'Puntos y clasificación' },
  rosters: { en: 'Rosters & waivers', es: 'Plantillas y reclamos' },
  rulings: { en: 'Rulings', es: 'Decisiones' },
  money: { en: 'Dues', es: 'Cuotas' },
  draft: { en: 'Draft', es: 'Draft' },
  league: { en: 'League', es: 'Liga' },
}

/** The slice of a `LeagueAuditLog` row the log reads. */
export type AuditRow = {
  id: string
  actionType: string
  entityId: string | null
  userId: string | null
  beforeState: unknown
  afterState: unknown
  metadata: unknown
  createdAt: Date | string
}

/** Names the service looked up: app users by id, teams by roster id. */
export type LogNames = { users: Record<string, string>; teams: Record<string, string> }

type Ctx = { row: AuditRow; lang: LogLang; names: LogNames }
type Line = { en: string; es: string }

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}
function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}
function signed(n: number): string {
  const r = Math.round(n * 100) / 100
  return r > 0 ? `+${r}` : String(r)
}
function team(ctx: Ctx, rosterId: unknown): Line {
  const id = str(rosterId)
  const name = id ? ctx.names.teams[id] : undefined
  return name ? { en: name, es: name } : { en: 'a team', es: 'un equipo' }
}
function member(ctx: Ctx, userId: unknown): Line {
  const id = str(userId)
  const name = id ? ctx.names.users[id] : undefined
  return name ? { en: name, es: name } : { en: 'a manager', es: 'un mánager' }
}

/** How Chimmy plays a team on autopilot (lib/inactive-manager/inactiveManagerMode.ts AUTOPILOT_STYLES). */
const AUTOPILOT_STYLE_LABEL: Record<string, Line> = {
  dynasty_owner: { en: 'like a dynasty owner, protecting young players and picks', es: 'como dueño dinastía, protegiendo jóvenes y selecciones' },
  win_now: { en: 'to win now', es: 'para ganar ya' },
  rebuild: { en: 'to rebuild', es: 'para reconstruir' },
}

const SECTION_LABELS: Record<string, Line> = {
  general: { en: 'general', es: 'generales' },
  scoring: { en: 'scoring', es: 'puntuación' },
  roster: { en: 'roster', es: 'plantilla' },
  draft: { en: 'draft', es: 'draft' },
  waivers: { en: 'waiver', es: 'reclamos' },
  trades: { en: 'trade', es: 'intercambios' },
  playoffs: { en: 'playoff', es: 'playoffs' },
  commissioner: { en: 'commissioner', es: 'comisionado' },
  conceptRules: { en: 'format', es: 'formato' },
  dynasty: { en: 'dynasty', es: 'dinastía' },
  divisions: { en: 'division', es: 'divisiones' },
  ai: { en: 'Chimmy', es: 'Chimmy' },
}

type Action = {
  category: LogCategory
  /** Shown to members when the log is visible to the league. */
  members: boolean
  line: (ctx: Ctx) => Line & { detailEn?: string | null; detailEs?: string | null }
}

/**
 * Every action type the log knows how to word. A row whose type is missing here is still shown to
 * commissioners, as its raw type.
 */
export const LOG_ACTIONS: Record<string, Action> = {
  settings_patch: {
    category: 'settings',
    members: true,
    line: (ctx) => {
      const section = str(obj(ctx.row.metadata).section)
      const label = section ? SECTION_LABELS[section] : undefined
      // Shared scoring (2026-11-16) says so, without naming the other league: its members are not this league's.
      if (section === 'scoring' && obj(ctx.row.metadata).source === 'shared-scoring') {
        return { en: 'Changed the scoring settings to the commissioner’s shared scoring', es: 'Cambió la puntuación a la puntuación compartida del comisionado' }
      }
      return label
        ? { en: `Changed the ${label.en} settings`, es: `Cambió los ajustes de ${label.es}` }
        : { en: 'Changed the league settings', es: 'Cambió los ajustes de la liga' }
    },
  },
  settings_mid_season_change: {
    category: 'settings',
    members: true,
    line: (ctx) => {
      const section = str(obj(ctx.row.metadata).section)
      if (section === 'scoring' && obj(ctx.row.metadata).source === 'shared-scoring') {
        return { en: 'Changed the scoring rules mid-season to the commissioner’s shared scoring', es: 'Cambió la puntuación a mitad de temporada a la puntuación compartida del comisionado' }
      }
      return section === 'scoring'
        ? { en: 'Changed the scoring rules mid-season', es: 'Cambió la puntuación a mitad de temporada' }
        : { en: 'Changed the roster settings mid-season', es: 'Cambió la plantilla a mitad de temporada' }
    },
  },
  settings_lock_changed: {
    category: 'settings',
    members: true,
    line: (ctx) => {
      const m = obj(ctx.row.metadata)
      const added = Array.isArray(m.added) ? m.added.length : 0
      const removed = Array.isArray(m.removed) ? m.removed.length : 0
      if (added && !removed) return { en: 'Locked settings for the season', es: 'Bloqueó ajustes para la temporada' }
      if (removed && !added) return { en: 'Unlocked settings', es: 'Desbloqueó ajustes' }
      return { en: 'Changed which settings are locked', es: 'Cambió qué ajustes están bloqueados' }
    },
  },
  settings_unlock_vote_started: {
    category: 'settings',
    members: true,
    line: () => ({ en: 'Started a league vote to unlock settings', es: 'Abrió una votación para desbloquear ajustes' }),
  },
  settings_unlock_vote_passed: {
    category: 'settings',
    members: true,
    line: () => ({ en: 'The vote to unlock settings passed', es: 'La votación para desbloquear ajustes se aprobó' }),
  },
  settings_unlock_vote_failed: {
    category: 'settings',
    members: true,
    line: () => ({ en: 'The vote to unlock settings failed', es: 'La votación para desbloquear ajustes no se aprobó' }),
  },
  // Written by the stat-correction review (lib/stat-corrections): a re-check of a sealed week found
  // corrected stats. Nothing was applied, so it is the commissioner's to act on, not the league's news.
  stat_correction_detected: {
    category: 'scoring',
    members: false,
    line: (ctx) => {
      const m = obj(ctx.row.metadata)
      const week = num(m.week)
      const flipped = num(m.flipped) ?? 0
      const changes = obj(ctx.row.afterState).changes
      const n = Array.isArray(changes) ? changes.length : null
      const wk = { en: week != null ? ` for week ${week}` : '', es: week != null ? ` de la semana ${week}` : '' }
      const players = { en: n != null ? `: ${n} player${n === 1 ? '' : 's'} changed` : '', es: n != null ? `: ${n} jugador${n === 1 ? '' : 'es'} con cambios` : '' }
      return {
        en: `Stat corrections found${wk.en}${players.en}`,
        es: `Se encontraron correcciones de estadísticas${wk.es}${players.es}`,
        detailEn: flipped ? `${flipped} result${flipped === 1 ? '' : 's'} would change. Nothing was applied.` : 'No result would change. Nothing was applied.',
        detailEs: flipped ? `Cambiaría${flipped === 1 ? '' : 'n'} ${flipped} resultado${flipped === 1 ? '' : 's'}. No se aplicó nada.` : 'Ningún resultado cambiaría. No se aplicó nada.',
      }
    },
  },
  // Written by the Guilly correction pass (lib/guillotine/statCorrectionHandler.ts): a stat correction
  // after a chop moved that week's scores. Applied to scores and history; the chop always stands.
  guillotine_stat_correction: {
    category: 'scoring',
    members: false,
    line: (ctx) => {
      const m = obj(ctx.row.metadata)
      const a = obj(ctx.row.afterState)
      const week = num(m.week)
      const changes = Array.isArray(a.changes) ? a.changes.length : 0
      const disputed = a.chopDisputed === true
      const names = (v: unknown, lang: LogLang) => (Array.isArray(v) ? v : []).map((id) => team(ctx, id)[lang]).join(', ')
      const wk = { en: week != null ? ` in week ${week}` : '', es: week != null ? ` en la semana ${week}` : '' }
      return {
        en: `Stat corrections updated ${changes} team score${changes === 1 ? '' : 's'}${wk.en}`,
        es: `Las correcciones de estadísticas cambiaron ${changes} puntuaci${changes === 1 ? 'ón' : 'ones'}${wk.es}`,
        detailEn: disputed
          ? `With the corrected scores ${names(a.wouldHaveChoppedRedraftRosterIds, 'en') || 'another team'} would have been chopped instead of ${names(a.choppedRedraftRosterIds, 'en') || 'the chopped team'}. The chop stands.`
          : 'The chop would have been the same. The chop stands.',
        detailEs: disputed
          ? `Con las puntuaciones corregidas habría caído ${names(a.wouldHaveChoppedRedraftRosterIds, 'es') || 'otro equipo'} en lugar de ${names(a.choppedRedraftRosterIds, 'es') || 'el equipo eliminado'}. La eliminación se mantiene.`
          : 'La eliminación habría sido la misma. La eliminación se mantiene.',
      }
    },
  },
  // Written by the week finalizer (lib/redraft/weekFinalizer.ts) when a team's game is final but its box
  // score has been missing from the feed for a day past the grace period. The week is NOT closed on zeros;
  // it keeps waiting, and this is how the commissioner learns why.
  week_stat_gap: {
    category: 'scoring',
    members: false,
    line: (ctx) => {
      const m = obj(ctx.row.metadata)
      const week = num(m.week)
      const teams = obj(ctx.row.afterState).teams
      const list = Array.isArray(teams) ? teams.filter((t): t is string => typeof t === 'string') : []
      const wk = { en: week != null ? `Week ${week}` : 'A week', es: week != null ? `La semana ${week}` : 'Una semana' }
      const named = list.length ? list.slice(0, 6).join(', ') : null
      return {
        en: `${wk.en} is waiting on missing stats`,
        es: `${wk.es} espera estadísticas que faltan`,
        detailEn: `${named ? `No box score has arrived for ${named}. ` : ''}The week stays open rather than score those players 0, and closes on its own once the stats land.`,
        detailEs: `${named ? `No ha llegado la ficha de ${named}. ` : ''}La semana sigue abierta en vez de dar 0 a esos jugadores, y se cierra sola cuando lleguen las estadísticas.`,
      }
    },
  },
  // Written by the week finalizer when a box score is STILL missing three days past the grace period. The
  // week is sealed so the league can move on; the players named scored 0 for now, and a box score that
  // lands later is applied by the stat-correction pass.
  week_stat_gap_sealed: {
    category: 'scoring',
    members: false,
    line: (ctx) => {
      const m = obj(ctx.row.metadata)
      const week = num(m.week)
      const teams = obj(ctx.row.afterState).teams
      const list = Array.isArray(teams) ? teams.filter((t): t is string => typeof t === 'string') : []
      const wk = { en: week != null ? `Week ${week}` : 'A week', es: week != null ? `La semana ${week}` : 'Una semana' }
      const named = list.length ? list.slice(0, 6).join(', ') : null
      return {
        en: `${wk.en} closed with stats still missing`,
        es: `${wk.es} se cerró con estadísticas pendientes`,
        detailEn: `${named ? `No box score arrived for ${named} in three days. ` : ''}The week was closed so the season can continue; those players count 0 until their stats land, and late stats are applied as a correction.`,
        detailEs: `${named ? `No llegó la ficha de ${named} en tres días. ` : ''}La semana se cerró para que la temporada siga; esos jugadores cuentan 0 hasta que lleguen sus estadísticas, y las tardías se aplican como corrección.`,
      }
    },
  },
  // Written once per league per season by lib/bestball/draftUnfinishedAtSeasonStart.ts when a best ball
  // league's first scoring week kicks off with its draft still open. Commissioner-only: it is the
  // commissioner's to act on (finish the draft), and no manager is notified.
  best_ball_draft_unfinished_at_season_start: {
    category: 'draft',
    members: false,
    line: (ctx) => {
      const m = obj(ctx.row.metadata)
      const season = num(m.season)
      const yr = season != null ? `${season} ` : ''
      return {
        en: `The ${yr}season started before the draft finished`,
        es: `La temporada ${yr}empezó antes de terminar el draft`,
        detailEn:
          'No team has a roster until the draft finishes, so best ball scoring has not started. Weeks played before the draft finishes may not count. Finish the draft to start scoring.',
        detailEs:
          'Ningún equipo tiene plantilla hasta que termine el draft, así que la puntuación de best ball no ha empezado. Las semanas jugadas antes de terminar el draft pueden no contar. Termina el draft para empezar a puntuar.',
      }
    },
  },
  score_adjustment_added: {
    category: 'scoring',
    members: true,
    line: (ctx) => {
      const m = obj(ctx.row.metadata)
      const a = obj(ctx.row.afterState)
      const pts = num(a.points)
      const week = num(m.week)
      const t = team(ctx, m.rosterId)
      const reason = str(a.reason)
      return {
        en: `Adjusted ${t.en}'s score${pts != null ? ` by ${signed(pts)}` : ''}${week != null ? ` in week ${week}` : ''}`,
        es: `Ajustó los puntos de ${t.es}${pts != null ? ` en ${signed(pts)}` : ''}${week != null ? ` en la semana ${week}` : ''}`,
        detailEn: reason,
        detailEs: reason,
      }
    },
  },
  score_adjustment_removed: {
    category: 'scoring',
    members: true,
    line: (ctx) => {
      const m = obj(ctx.row.metadata)
      const week = num(m.week)
      const t = team(ctx, m.rosterId)
      return {
        en: `Removed a score adjustment for ${t.en}${week != null ? ` in week ${week}` : ''}`,
        es: `Quitó un ajuste de puntos de ${t.es}${week != null ? ` en la semana ${week}` : ''}`,
      }
    },
  },
  commissioner_edit_standings: {
    category: 'scoring',
    members: true,
    line: () => ({ en: 'Edited the standings', es: 'Editó la clasificación' }),
  },
  // An undo of one of the edits above (lib/commissioner-undo). Members saw the edit, so they see it taken back.
  commissioner_undo: {
    category: 'league',
    members: true,
    line: (ctx) => {
      const m = obj(ctx.row.metadata)
      const t = team(ctx, m.rosterId)
      switch (str(m.undoneActionType)) {
        case 'commissioner_edit_faab':
          return { en: `Undid the FAAB change for ${t.en}`, es: `Deshizo el cambio de FAAB de ${t.es}` }
        case 'commissioner_edit_waiver_priority':
          return { en: `Undid the waiver priority change for ${t.en}`, es: `Deshizo el cambio de prioridad de reclamos de ${t.es}` }
        case 'commissioner_edit_standings':
          return { en: 'Undid a standings edit', es: 'Deshizo una edición de la clasificación' }
        default:
          return { en: 'Undid a commissioner change', es: 'Deshizo un cambio del comisionado' }
      }
    },
  },
  commissioner_recompute_standings: {
    category: 'scoring',
    members: true,
    line: () => ({ en: 'Recalculated the standings', es: 'Recalculó la clasificación' }),
  },
  // Written when a commissioner picks who goes in a tied Guilly chop (lib/guillotine/commissionerTiebreakStore.ts).
  // The chop itself follows on the next score sync; this records that the commissioner, not a rule, decided it.
  guillotine_tiebreak_decided: {
    category: 'rulings',
    members: true,
    line: (ctx) => {
      const a = obj(ctx.row.afterState)
      const week = str(obj(ctx.row.metadata).key)?.split(':')[1]
      const names = (v: unknown, lang: LogLang) => (Array.isArray(v) ? v : []).map((id) => team(ctx, id)[lang]).join(', ')
      const tied = Array.isArray(a.tiedRosterIds) ? a.tiedRosterIds.length : 0
      const wk = { en: week ? ` in week ${week}` : '', es: week ? ` en la semana ${week}` : '' }
      return {
        en: `Broke the chop tie${wk.en}: ${names(a.choppedRosterIds, 'en') || 'a team'} goes`,
        es: `Desempató la eliminación${wk.es}: cae ${names(a.choppedRosterIds, 'es') || 'un equipo'}`,
        detailEn: tied ? `${tied} teams were tied, and the league's tiebreak order left it to the commissioner.` : null,
        detailEs: tied ? `${tied} equipos estaban empatados y el orden de desempate de la liga lo dejó al comisionado.` : null,
      }
    },
  },
  // Written when the commissioner undoes a Guilly chop (lib/guillotine/chopUndoService.ts). Members see it: a chop
  // being taken back is exactly the kind of ruling the league log exists to make visible.
  guillotine_chop_undone: {
    category: 'rulings',
    members: true,
    line: (ctx) => {
      const a = obj(ctx.row.afterState)
      const week = num(obj(ctx.row.metadata).week)
      const names = (v: unknown, lang: LogLang) => (Array.isArray(v) ? v : []).map((id) => team(ctx, id)[lang]).join(', ')
      const wk = { en: week != null ? ` week ${week}` : '', es: week != null ? ` de la semana ${week}` : '' }
      const restored = Array.isArray(a.restoredRosterIds) ? a.restoredRosterIds.length : 0
      return {
        en: `Undid the${wk.en} chop: ${names(a.restoredRosterIds, 'en') || 'a team'} ${restored === 1 ? 'is' : 'are'} back in`,
        es: `Deshizo la eliminación${wk.es}: ${names(a.restoredRosterIds, 'es') || 'un equipo'} ${restored === 1 ? 'vuelve' : 'vuelven'}`,
      }
    },
  },
  dispute_ruled: {
    category: 'rulings',
    members: true,
    // The ruling itself is posted to league chat; the log records that one was made, not the case.
    line: () => ({ en: 'Ruled on a dispute', es: 'Resolvió una disputa' }),
  },
  commissioner_roster_override: {
    category: 'rosters',
    members: true,
    line: (ctx) => {
      const t = team(ctx, ctx.row.entityId)
      return { en: `Changed ${t.en}'s roster`, es: `Cambió la plantilla de ${t.es}` }
    },
  },
  waiver_claim_commissioner_override: {
    category: 'rosters',
    members: true,
    line: () => ({ en: 'Overrode a waiver claim', es: 'Anuló un reclamo' }),
  },
  commissioner_run_waivers: {
    category: 'rosters',
    members: true,
    line: () => ({ en: 'Ran waivers by hand', es: 'Procesó los reclamos a mano' }),
  },
  commissioner_edit_faab: {
    category: 'rosters',
    members: true,
    line: (ctx) => {
      const t = team(ctx, ctx.row.entityId)
      const v = num(obj(ctx.row.afterState).faabRemaining)
      return {
        en: `Set ${t.en}'s FAAB${v != null ? ` to $${v}` : ''}`,
        es: `Fijó el FAAB de ${t.es}${v != null ? ` en $${v}` : ''}`,
      }
    },
  },
  commissioner_edit_waiver_priority: {
    category: 'rosters',
    members: true,
    line: (ctx) => {
      const t = team(ctx, ctx.row.entityId)
      const v = num(obj(ctx.row.afterState).waiverPriority)
      return {
        en: `Set ${t.en}'s waiver priority${v != null ? ` to ${v}` : ''}`,
        es: `Fijó la prioridad de reclamos de ${t.es}${v != null ? ` en ${v}` : ''}`,
      }
    },
  },
  // Written when a seat is emptied, so Chimmy can follow how that manager ran the team (lib/inactive-manager).
  'chimmy.former_manager_seat_released': {
    category: 'rosters',
    members: false,
    line: (ctx) => {
      const name = str(obj(ctx.row.metadata).teamName)
      return { en: `The manager of ${name ?? 'a team'} left, and the team is open`, es: `El mánager de ${name ?? 'un equipo'} se fue y el equipo está libre` }
    },
  },
  // Inactive manager mode (lib/inactive-manager): the league should know who is setting a team's lineup.
  'inactive_manager_mode.on': {
    category: 'rosters',
    members: true,
    line: (ctx) => {
      const t = team(ctx, ctx.row.entityId)
      return { en: `AllFantasy now sets ${t.en}'s best lineup each week while the manager is away`, es: `AllFantasy ahora pone la mejor alineación de ${t.es} cada semana mientras el mánager no está` }
    },
  },
  'inactive_manager_mode.off': {
    category: 'rosters',
    members: true,
    line: (ctx) => {
      const t = team(ctx, ctx.row.entityId)
      return { en: `AllFantasy stopped setting ${t.en}'s lineup`, es: `AllFantasy dejó de poner la alineación de ${t.es}` }
    },
  },
  'inactive_manager_mode.ended': {
    category: 'rosters',
    members: true,
    line: (ctx) => {
      const t = team(ctx, ctx.row.entityId)
      return { en: `${t.en}'s manager is back and set their own lineup, so AllFantasy stopped`, es: `El mánager de ${t.es} volvió y puso su alineación, así que AllFantasy se detuvo` }
    },
  },
  // Chimmy autopilot (AF Commissioner, lib/inactive-manager): Chimmy runs a team a manager left, and
  // the league should see each move it makes in Chimmy's name.
  'chimmy_autopilot.on': {
    category: 'rosters',
    members: true,
    line: (ctx) => {
      const t = team(ctx, ctx.row.entityId)
      const style = AUTOPILOT_STYLE_LABEL[str(obj(ctx.row.metadata).style) ?? ''] ?? AUTOPILOT_STYLE_LABEL.dynasty_owner!
      return { en: `Chimmy now runs ${t.en} ${style.en}`, es: `Chimmy ahora dirige a ${t.es} ${style.es}` }
    },
  },
  'chimmy_autopilot.off': {
    category: 'rosters',
    members: true,
    line: (ctx) => {
      const t = team(ctx, ctx.row.entityId)
      return { en: `Chimmy stopped running ${t.en}`, es: `Chimmy dejó de dirigir a ${t.es}` }
    },
  },
  'chimmy_autopilot.claim': {
    category: 'rosters',
    members: true,
    line: (ctx) => {
      const t = team(ctx, ctx.row.entityId)
      const m = obj(ctx.row.metadata)
      const add = str(m.addPlayerName) ?? str(m.addPlayerId) ?? 'a player'
      const drop = str(m.dropPlayerName) ?? str(m.dropPlayerId)
      const slot = str(m.slot)
      return {
        en: `Chimmy put in a waiver claim for ${add} for ${t.en}${slot ? ` (${slot})` : ''}${drop ? `, dropping ${drop}` : ''}`,
        es: `Chimmy pidió a ${add} en reclamos para ${t.es}${slot ? ` (${slot})` : ''}${drop ? `, soltando a ${drop}` : ''}`,
      }
    },
  },
  'native_autosubs.policy_changed': {
    category: 'rosters',
    members: true,
    line: (ctx) =>
      obj(ctx.row.afterState).enabled === true
        ? { en: 'Turned on auto-subs', es: 'Activó los cambios automáticos' }
        : { en: 'Turned off auto-subs', es: 'Desactivó los cambios automáticos' },
  },
  // lib/schedule-runtime/matchupSwapService.ts — two teams traded places in one week.
  schedule_matchup_swap: {
    category: 'league',
    members: true,
    line: (ctx) => {
      const m = obj(ctx.row.metadata)
      const week = num(m.week)
      const a = team(ctx, m.rosterA)
      const b = team(ctx, m.rosterB)
      const wk = week != null ? week : '?'
      return {
        en: `Swapped ${a.en} and ${b.en} in the week ${wk} schedule`,
        es: `Intercambió a ${a.es} y ${b.es} en el calendario de la semana ${wk}`,
      }
    },
  },
  schedule_rivalry_week: {
    category: 'league',
    members: true,
    line: (ctx) => {
      const week = num(obj(ctx.row.metadata).week)
      const wk = week != null ? week : '?'
      return { en: `Made week ${wk} rivalry week`, es: `Convirtió la semana ${wk} en semana de rivalidades` }
    },
  },
  schedule_regenerated: {
    category: 'league',
    members: true,
    line: () => ({ en: 'Rebuilt the schedule for the weeks that had not started', es: 'Rehízo el calendario de las semanas que no habían empezado' }),
  },
  commissioner_undo_draft_pick: {
    category: 'draft',
    members: true,
    line: () => ({ en: 'Undid the last draft pick', es: 'Deshizo la última elección del draft' }),
  },
  // lib/draft-room/commissionerDraftActions.ts — one row per commissioner action in the draft room. The line reads
  // only `action`, `overall`, `rosterId` and `seconds`; an action this map does not name still shows, generically.
  draft_commissioner_action: {
    category: 'draft',
    members: true,
    line: (ctx) => {
      const m = obj(ctx.row.metadata)
      const action = str(m.action) ?? ''
      const overall = num(m.overall)
      const seconds = num(m.seconds)
      const at = overall != null ? ` #${overall}` : ''
      const t = team(ctx, m.rosterId)
      switch (action) {
        case 'start': return { en: 'Started the draft', es: 'Inició el draft' }
        case 'pause': return { en: 'Paused the draft', es: 'Pausó el draft' }
        case 'resume': return { en: 'Resumed the draft', es: 'Reanudó el draft' }
        case 'reset_timer': return { en: 'Restarted the pick clock', es: 'Reinició el reloj de la elección' }
        case 'set_timer_seconds':
          return seconds != null
            ? { en: `Set the pick clock to ${seconds} seconds`, es: `Puso el reloj de elección en ${seconds} segundos` }
            : { en: 'Changed the pick clock', es: 'Cambió el reloj de elección' }
        case 'force_autopick': return { en: 'Made an automatic pick for the team on the clock', es: 'Hizo una elección automática para el equipo en turno' }
        case 'skip_pick': return { en: `Skipped the pick on the clock`, es: 'Saltó la elección en turno' }
        case 'undo_pick': return { en: 'Undid the last draft pick', es: 'Deshizo la última elección del draft' }
        case 'complete': return { en: 'Ended the draft', es: 'Terminó el draft' }
        case 'resolve_auction': return { en: 'Closed the current auction', es: 'Cerró la subasta en curso' }
        case 'enter_sale': return { en: `Entered an auction sale to ${t.en}`, es: `Registró una venta de la subasta a ${t.es}` }
        case 'reset_draft': return { en: 'Reset the draft', es: 'Reinició el draft' }
        case 'swap_manager': return { en: 'Swapped two teams’ draft slots', es: 'Intercambió los turnos de dos equipos' }
        case 'create_next_draft': return { en: 'Set up next season’s draft', es: 'Preparó el draft de la próxima temporada' }
        case 'pick_edit': return { en: `Changed pick${at}`, es: `Cambió la elección${at}` }
        case 'commissioner_pick': return { en: `Made pick${at} for ${t.en}`, es: `Hizo la elección${at} por ${t.es}` }
        case 'order': return { en: 'Changed the draft order', es: 'Cambió el orden del draft' }
        case 'randomize_order': return { en: 'Randomized the draft order', es: 'Sorteó el orden del draft' }
        default: return { en: 'Made a change in the draft room', es: 'Hizo un cambio en la sala del draft' }
      }
    },
  },
  draft_reset: {
    category: 'draft',
    members: true,
    line: () => ({ en: 'Reset the draft', es: 'Reinició el draft' }),
  },
  league_lock_toggle: {
    category: 'league',
    members: true,
    line: (ctx) =>
      obj(ctx.row.afterState).locked === true
        ? { en: 'Locked the league', es: 'Bloqueó la liga' }
        : { en: 'Unlocked the league', es: 'Desbloqueó la liga' },
  },
  emergency_pause_toggle: {
    category: 'league',
    members: true,
    line: (ctx) =>
      obj(ctx.row.afterState).emergencyPaused === true
        ? { en: 'Paused the league', es: 'Pausó la liga' }
        : { en: 'Resumed the league', es: 'Reanudó la liga' },
  },
  weekly_recap_review_set: {
    category: 'league',
    members: true,
    line: (ctx) =>
      obj(ctx.row.afterState).mode === 'review'
        ? { en: 'Set the weekly recap to be reviewed before it posts', es: 'Hizo que el resumen semanal se revise antes de publicarse' }
        : { en: 'Set the weekly recap to post on its own', es: 'Hizo que el resumen semanal se publique solo' },
  },
  finance_settings_edit: {
    category: 'money',
    members: true,
    line: () => ({ en: 'Changed the dues settings', es: 'Cambió los ajustes de cuotas' }),
  },
  finance_dues_manual: {
    category: 'money',
    members: true,
    // Who paid, not how much: the amount stays with the dues tracker.
    line: (ctx) => {
      const who = member(ctx, obj(ctx.row.afterState).targetUserId)
      return { en: `Marked ${who.en}'s dues as paid`, es: `Marcó como pagada la cuota de ${who.es}` }
    },
  },
  finance_dues_waived: {
    category: 'money',
    members: true,
    line: (ctx) => {
      const who = member(ctx, obj(ctx.row.afterState).targetUserId)
      return { en: `Waived ${who.en}'s dues`, es: `Eximió de la cuota a ${who.es}` }
    },
  },
}

/** Action types a member may read, when the log is visible to the league. */
export const MEMBER_LOG_ACTION_TYPES: readonly string[] = Object.entries(LOG_ACTIONS)
  .filter(([, a]) => a.members)
  .map(([type]) => type)

export type LeagueLogEntry = {
  id: string
  at: string
  actor: string
  category: LogCategory | null
  title: string
  detail: string | null
  /** Commissioners only: the action type and the row's states, for the cases the sentence leaves out. */
  raw?: { actionType: string; beforeState: unknown; afterState: unknown; metadata: unknown }
  /** Commissioners only, on an action that can be undone (lib/commissioner-undo): whether it still can, and why not. */
  undo?: { available: boolean; reason: string | null }
}

/**
 * One row as a log line. `forCommissioner` adds the raw row and words unknown types by their name;
 * for a member, a type that is not member-visible returns null (the service never asks, but this is
 * the second lock on the same door).
 */
export function describeLogEntry(row: AuditRow, opts: { lang: LogLang; names: LogNames; forCommissioner: boolean }): LeagueLogEntry | null {
  const action = LOG_ACTIONS[row.actionType]
  if (!opts.forCommissioner && !action?.members) return null
  const at = row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt)
  const actor = row.userId
    ? opts.names.users[row.userId] ?? (opts.lang === 'es' ? 'Un comisionado' : 'A commissioner')
    : opts.lang === 'es' ? 'AllFantasy (automático)' : 'AllFantasy (automatic)'
  let title: string
  let detail: string | null = null
  if (action) {
    const l = action.line({ row, lang: opts.lang, names: opts.names })
    title = opts.lang === 'es' ? l.es : l.en
    detail = (opts.lang === 'es' ? l.detailEs : l.detailEn) ?? null
  } else {
    title = row.actionType.replace(/[._]+/g, ' ')
  }
  const entry: LeagueLogEntry = { id: row.id, at, actor, category: action?.category ?? null, title, detail }
  if (opts.forCommissioner) {
    entry.raw = { actionType: row.actionType, beforeState: row.beforeState, afterState: row.afterState, metadata: row.metadata }
  }
  return entry
}

/** Roster ids a set of rows names, so the service can look their team names up in one query. */
export function rosterIdsNamedBy(rows: readonly AuditRow[]): string[] {
  const ids = new Set<string>()
  for (const row of rows) {
    const m = obj(row.metadata)
    if ((row.actionType.startsWith('score_adjustment_') || row.actionType === 'commissioner_undo' || row.actionType === 'draft_commissioner_action') && str(m.rosterId)) ids.add(str(m.rosterId)!)
    if (row.actionType === 'schedule_matchup_swap') for (const k of ['rosterA', 'rosterB']) if (str(m[k])) ids.add(str(m[k])!)
    if (
      (row.actionType === 'commissioner_roster_override' ||
        row.actionType === 'commissioner_edit_faab' ||
        row.actionType === 'commissioner_edit_waiver_priority' ||
        row.actionType.startsWith('inactive_manager_mode.') ||
        row.actionType.startsWith('chimmy_autopilot.')) &&
      str(row.entityId)
    ) {
      ids.add(str(row.entityId)!)
    }
    if (row.actionType === 'guillotine_chop_undone') {
      for (const id of (Array.isArray(obj(row.afterState).restoredRosterIds) ? (obj(row.afterState).restoredRosterIds as unknown[]) : [])) {
        if (str(id)) ids.add(str(id)!)
      }
    }
    if (row.actionType === 'guillotine_tiebreak_decided') {
      const a = obj(row.afterState)
      for (const id of [a.choppedRosterIds, a.tiedRosterIds].flatMap((v) => (Array.isArray(v) ? v : []))) {
        if (str(id)) ids.add(str(id)!)
      }
    }
    if (row.actionType === 'guillotine_stat_correction') {
      const a = obj(row.afterState)
      for (const id of [a.choppedRedraftRosterIds, a.wouldHaveChoppedRedraftRosterIds].flatMap((v) => (Array.isArray(v) ? v : []))) {
        if (str(id)) ids.add(str(id)!)
      }
    }
  }
  return [...ids]
}

/** App users a set of rows names: the actors and the members a dues line is about. */
export function userIdsNamedBy(rows: readonly AuditRow[]): string[] {
  const ids = new Set<string>()
  for (const row of rows) {
    if (row.userId) ids.add(row.userId)
    if (row.actionType === 'finance_dues_manual' || row.actionType === 'finance_dues_waived') {
      const t = str(obj(row.afterState).targetUserId)
      if (t) ids.add(t)
    }
  }
  return [...ids]
}
