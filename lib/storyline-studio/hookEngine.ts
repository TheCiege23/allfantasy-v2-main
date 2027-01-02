import { feature, leagueFeatures } from './features'
import { storyPressure } from './storyPressure'
import type {
  HookFact,
  HookKind,
  HookLanguage,
  StoryData,
  StoryEvent,
  StoryStanding,
  StoryFixture,
  StoryHook,
  TeamKey,
} from './types'

/**
 * THE HOOK ENGINE — deterministic trash-talk starters for this week's matchups, built only from
 * rows the league already has in Postgres.
 *
 * 🛑 EVERY NUMBER IN A HOOK'S TEXT COMES FROM ITS FACTS, AND THAT IS CHECKED, NOT HOPED. A hook is a
 * template plus a list of facts; the text is rendered by substituting facts into `{placeholders}`,
 * and `guardHook` then re-reads the rendered text and refuses it if any number in it is not one of
 * its facts. A template that names a fact the data did not supply is DROPPED, never filled with a
 * default — "{points} points" with no points is the fabricated recap `app/api/league-story` was
 * rewritten to stop, and a dropped hook costs nothing.
 *
 * Pure: no prisma, no fetch, no clock. `./loadStoryData.ts` reads the rows.
 *
 * Trash talk is about fantasy teams and play — records, scores, picks. Templates name teams and
 * players, never managers as people.
 */

const round1 = (n: number) => Math.round(n * 10) / 10

/** How a numeric fact appears in text. One rule, so the guard can recognise it. */
function formatFactNumber(n: number): string {
  if (!Number.isFinite(n)) return ''
  const r = round1(n)
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
}

/* ─── Templates ─────────────────────────────────────────────────────────────────────────────── */

type TemplateSet = Record<HookLanguage, string>

/**
 * Spanish uses «reclamo» for waiver concepts, never «waiver» — the house rule for every string.
 */
const HOOK_TEMPLATES: Record<string, TemplateSet> = {
  world_role_en: {
    en: '{publisher} lists {player} as {role}. {team} has {player} on its roster.',
    es: '{publisher} informa que {player} figura como {role}. {team} tiene a {player} en su plantilla.',
  },
  world_role_record: {
    en: '{publisher} lists {player} as {role}. {team}, which rosters {player}, enters the week at {record}.',
    es: '{publisher} informa que {player} figura como {role}. {team}, que tiene a {player}, llega a la semana con marca de {record}.',
  },
  world_role_rank: {
    en: '{publisher} lists {player} as {role}. {team}, which rosters {player}, is ranked {rank} in the league standings.',
    es: '{publisher} informa que {player} figura como {role}. {team}, que tiene a {player}, ocupa el puesto {rank} de la liga.',
  },
  exile_sent: {
    en: '{team} was sent to Exile Island.',
    es: '{team} fue enviado a la Isla del Exilio.',
  },
  exile_return: {
    en: '{team} returned from Exile Island to the main Survivor league.',
    es: '{team} regresó de la Isla del Exilio a la liga principal de Survivor.',
  },
  zombie_infection: {
    en: '{infector} infected {team} in week {week}.',
    es: '{infector} infectó a {team} en la semana {week}.',
  },
  zombie_tier: {
    en: '{team} moved from {fromTier} to {toTier} in the Zombie universe.',
    es: '{team} pasó de {fromTier} a {toTier} en el universo Zombi.',
  },
  tournament_advance: {
    en: '{team} advanced to the next tournament round.',
    es: '{team} avanzó a la siguiente ronda del torneo.',
  },
  tournament_advance_rank: {
    en: '{team} advanced to the next tournament round after finishing in place {place}.',
    es: '{team} avanzó a la siguiente ronda del torneo tras terminar en el puesto {place}.',
  },
  prospect_move: {
    en: '{player} moved to {bucket} for {team}.',
    es: '{player} pasó a {bucket} para {team}.',
  },
  weekly_result: {
    en: '{winner} beat {loser} {winnerScore}-{loserScore} in week {week}.',
    es: '{winner} venció a {loser} {winnerScore}-{loserScore} en la semana {week}.',
  },
  weekly_tie: {
    en: '{winner} and {loser} tied {winnerScore}-{loserScore} in week {week}.',
    es: '{winner} y {loser} empataron {winnerScore}-{loserScore} en la semana {week}.',
  },
  trade_rematch_contribution: {
    en: '{fromTeam} traded {player} to {team} in {tradeSeason}. {player} has put up {playerPoints} points as a starter for {team} this season. The teams enter the rematch at {oldRecord} and {newRecord}.',
    es: '{fromTeam} envió a {player} a {team} en un intercambio en {tradeSeason}. {player} ha sumado {playerPoints} puntos como titular de {team} esta temporada. Los equipos llegan a la revancha con marcas de {oldRecord} y {newRecord}.',
  },
  draft_pick_trade: {
    en: '{fromTeam} traded a round {round} pick for the {pickYear} draft to {team}.',
    es: '{fromTeam} envió a {team} una selección de la ronda {round} del draft de {pickYear} en un intercambio.',
  },
  completed_trade: {
    en: 'Trade completed: {fromTeam} sent {player} to {team}.',
    es: 'Intercambio completado: {fromTeam} envió a {player} a {team}.',
  },
  completed_trade_package: {
    en: 'Trade completed: {fromTeam} sent {player} to {team} in a deal involving {assetCount} assets.',
    es: 'Intercambio completado: {fromTeam} envió a {player} a {team} en un intercambio de {assetCount} activos.',
  },
  trade_rematch: {
    en: '{fromTeam} traded {player} to {team} in {tradeSeason}. The teams meet again this week.',
    es: '{fromTeam} envió a {player} a {team} en un intercambio en {tradeSeason}. Los equipos vuelven a enfrentarse esta semana.',
  },
  trade_rematch_records: {
    en: '{fromTeam} traded {player} to {team} in {tradeSeason}. Entering the rematch, {team} is {newRecord} and {fromTeam} is {oldRecord}.',
    es: '{fromTeam} envió a {player} a {team} en un intercambio en {tradeSeason}. Antes de la revancha, {team} tiene marca de {newRecord} y {fromTeam} de {oldRecord}.',
  },
  waiver_pickup: {
    en: '{team} added {player} on waivers.',
    es: '{team} incorporó a {player} por reclamos.',
  },
  waiver_spend: {
    en: '{team} spent {faab} FAAB to claim {player}.',
    es: '{team} gastó {faab} de FAAB para reclamar a {player}.',
  },
  lineup_start: {
    en: '{team} moved {player} into its fantasy starting lineup for week {week}.',
    es: '{team} puso a {player} en su alineación titular de fantasía para la semana {week}.',
  },
  lineup_bench: {
    en: '{team} moved {player} out of its fantasy starting lineup for week {week}.',
    es: '{team} sacó a {player} de su alineación titular de fantasía para la semana {week}.',
  },
  lineup_start_comparison: {
    en: '{player} started for {team} in week {week} after playing from the fantasy bench in week {priorWeek}.',
    es: '{player} fue titular con {team} en la semana {week} tras estar en la banca en la semana {priorWeek}.',
  },
  lineup_bench_comparison: {
    en: '{player} was on {team}’s fantasy bench in week {week} after starting in week {priorWeek}.',
    es: '{player} estuvo en la banca de {team} en la semana {week} tras ser titular en la semana {priorWeek}.',
  },
  player_news: {
    en: '{team} rosters {player}. From {publisher}: “{headline}”',
    es: '{team} tiene a {player} en su plantilla. Según {publisher}: «{headline}»',
  },
  table_leader: {
    en: '{team} is the current leader in the {table} standings.',
    es: '{team} lidera actualmente la clasificación de {table}.',
  },
  elimination: {
    en: '{team} was eliminated in week {week}.',
    es: '{team} quedó eliminado en la semana {week}.',
  },
  role_playoff_close: {
    en: '{publisher} reports that {player} is now {role}. {team} is within {distance} win equivalents of the current record at the {slots}-team playoff cutoff. The lineup change could matter in this race.',
    es: '{publisher} informa que {player} ahora es {role}. {team} está a {distance} victorias equivalentes del corte actual para {slots} plazas de playoffs. El cambio de alineación podría influir en la carrera.',
  },
  role_roto_close: {
    en: '{publisher} reports that {player} is now {role}. {team} is {distance} roto points from the next team. The change could affect its category totals in a close race.',
    es: '{publisher} informa que {player} ahora es {role}. {team} está a {distance} puntos roto del equipo anterior. El cambio podría afectar sus totales por categoría.',
  },
  role_points_close: {
    en: '{publisher} reports that {player} is now {role}. {team} trails the next spot by {distance} total points. A different lineup could matter in this race.',
    es: '{publisher} informa que {player} ahora es {role}. A {team} le faltan {distance} puntos totales para el puesto anterior. Un cambio de alineación podría influir en la carrera.',
  },
  role_elimination_close: {
    en: '{publisher} reports that {player} is now {role}. {team} finished period {period} just {distance} points above the lowest score among teams still playing. Watch its lineup before the next cut.',
    es: '{publisher} informa que {player} ahora es {role}. {team} terminó el periodo {period} a {distance} puntos del peor equipo que sigue en juego. Su alineación podría importar antes del próximo corte.',
  },
  rivalry_lead: {
    en: '{leaderTeam} leads the all-time series with {trailerTeam} {leaderWins}-{trailerWins}. Last time out, in week {lastWeek} of {lastSeason}, {lastWinnerTeam} won {lastWinnerScore}-{lastLoserScore}.',
    es: '{leaderTeam} domina la serie histórica ante {trailerTeam} {leaderWins}-{trailerWins}. La última vez, en la semana {lastWeek} de {lastSeason}, {lastWinnerTeam} ganó {lastWinnerScore}-{lastLoserScore}.',
  },
  rivalry_even: {
    en: '{teamA} and {teamB} are dead even all-time at {wins}-{wins}. Last time out, in week {lastWeek} of {lastSeason}, {lastWinnerTeam} won {lastWinnerScore}-{lastLoserScore}. Somebody breaks the tie.',
    es: '{teamA} y {teamB} están empatados en la historia {wins}-{wins}. La última vez, en la semana {lastWeek} de {lastSeason}, {lastWinnerTeam} ganó {lastWinnerScore}-{lastLoserScore}. Alguien rompe el empate.',
  },
  rivalry_streak: {
    en: '{streakTeam} has beaten {otherTeam} {streak} straight times. Does the streak live another week?',
    es: '{streakTeam} le ha ganado a {otherTeam} {streak} veces seguidas. ¿Sigue la racha una semana más?',
  },
  playoff_title: {
    en: 'This one has history: {winnerTeam} beat {loserTeam} in the {season} championship game. Rematch time.',
    es: 'Este partido tiene historia: {winnerTeam} venció a {loserTeam} en la final de {season}. Hora de la revancha.',
  },
  playoff_elimination: {
    en: 'Playoff memory: {winnerTeam} knocked {loserTeam} out of the {season} playoffs. {loserTeam} has not forgotten.',
    es: 'Recuerdo de playoffs: {winnerTeam} eliminó a {loserTeam} en los playoffs de {season}. {loserTeam} no lo ha olvidado.',
  },
  revenge_one: {
    en: 'Revenge game: {player} played a week for {formerTeam} in {formerSeason} and scored {points} points for them. Now he lines up for {nowTeam} — against {formerTeam}. Roles have changed. Will he have the same success?',
    es: 'Partido de venganza: {player} jugó una semana con {formerTeam} en {formerSeason} y les dio {points} puntos. Ahora juega para {nowTeam}, contra {formerTeam}. Los papeles cambiaron. ¿Tendrá el mismo éxito?',
  },
  revenge: {
    en: 'Revenge game: {player} played {weeks} weeks for {formerTeam} in {formerSeason} and scored {points} points for them. Now he lines up for {nowTeam} — against {formerTeam}. Roles have changed. Will he have the same success?',
    es: 'Partido de venganza: {player} jugó {weeks} semanas con {formerTeam} en {formerSeason} y les dio {points} puntos. Ahora juega para {nowTeam}, contra {formerTeam}. Los papeles cambiaron. ¿Tendrá el mismo éxito?',
  },
  draft_steal_round: {
    en: '{team} drafted a late-round sleeper: {player} went in round {round} of the {season} draft and has scored {points} points — number {rank} among everyone drafted in this league.',
    es: '{team} encontró una joya tardía: {player} salió en la ronda {round} del draft de {season} y lleva {points} puntos, el número {rank} entre todos los elegidos en esta liga.',
  },
  one_man_army: {
    en: 'Week {week} of {season}: {player} scored {points} for {team} — by himself more than the entire {victimTeam} starting lineup ({victimPoints}).',
    es: 'Semana {week} de {season}: {player} anotó {points} para {team}, él solo más que toda la alineación titular de {victimTeam} ({victimPoints}).',
  },
  streak_hot_cold: {
    en: '{hotTeam} has won {hotStreak} straight. {coldTeam} has lost {coldStreak} straight. Something has to give.',
    es: '{hotTeam} ganó {hotStreak} seguidos. {coldTeam} perdió {coldStreak} seguidos. Algo tiene que ceder.',
  },
  streak_single: {
    en: '{team} has {result} {streak} straight. {otherTeam} is next.',
    es: '{team} lleva {streak} {result} seguidas. {otherTeam} es el siguiente.',
  },
  leader_vs_cellar: {
    en: 'Top vs bottom: {leaderTeam} leads the league with {leaderPoints} points scored. {cellarTeam} has {cellarPoints} — the fewest in the league.',
    es: 'Primero contra último: {leaderTeam} lidera la liga con {leaderPoints} puntos anotados. {cellarTeam} tiene {cellarPoints}, los menos de la liga.',
  },
  title_rematch: {
    en: 'A rematch of the {season} title game: {winnerTeam} beat {loserTeam} {winnerScore}-{loserScore} for the crown. Can {loserTeam} get even?',
    es: 'Revancha de la final de {season}: {winnerTeam} venció a {loserTeam} {winnerScore}-{loserScore} por el título. ¿Podrá {loserTeam} cobrársela?',
  },
  blowout: {
    en: 'Biggest blowout in this series: {winnerTeam} beat {loserTeam} by {margin} in week {week} of {season} ({winnerScore}-{loserScore}).',
    es: 'La mayor paliza de esta serie: {winnerTeam} le ganó a {loserTeam} por {margin} en la semana {week} de {season} ({winnerScore}-{loserScore}).',
  },
}

const STREAK_WORDS: Record<HookLanguage, { won: string; lost: string }> = {
  en: { won: 'won', lost: 'lost' },
  es: { won: 'victorias', lost: 'derrotas' },
}

/* ─── Rendering and the fact guard ──────────────────────────────────────────────────────────── */

/**
 * Render a template from facts. Null when ANY placeholder has no fact (or an empty one): the hook
 * is dropped rather than filled in.
 */
export function renderTemplate(template: string, facts: readonly HookFact[]): string | null {
  const byKey = new Map(facts.map((f) => [f.key, f.value]))
  let missing = false
  const text = template.replace(/\{(\w+)\}/g, (_m, key: string) => {
    const v = byKey.get(key)
    if (v == null) {
      missing = true
      return ''
    }
    const s = typeof v === 'number' ? formatFactNumber(v) : v.trim()
    if (!s) missing = true
    return s
  })
  return missing ? null : text
}

/**
 * The fact guard. True only when every number in `text` is a fact's value — after removing the
 * fact strings themselves, because a team named "Gridiron 99" carries a number that is a name.
 */
export function textIsSupportedByFacts(text: string, facts: readonly HookFact[]): boolean {
  let rest = text
  const strings = facts
    .map((f) => (typeof f.value === 'string' ? f.value.trim() : ''))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
  for (const s of strings) rest = rest.split(s).join(' ')
  const allowed = new Set(
    facts.flatMap((f) => (typeof f.value === 'number' ? [formatFactNumber(f.value)] : extractNumbers(f.value))),
  )
  return extractNumbers(rest).every((n) => allowed.has(n))
}

function extractNumbers(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?/g) ?? []
}

/** Render + guard. Null drops the hook. */
export function guardHook(
  base: Omit<StoryHook, 'text'>,
  templateKey: keyof typeof HOOK_TEMPLATES,
  language: HookLanguage,
): StoryHook | null {
  const template = HOOK_TEMPLATES[templateKey]?.[language]
  if (!template) return null
  const text = renderTemplate(template, base.facts)
  if (!text) return null
  if (!textIsSupportedByFacts(text, base.facts)) return null
  return { ...base, text }
}

/* ─── Helpers over the data ─────────────────────────────────────────────────────────────────── */

function name(data: StoryData, key: TeamKey): string | null {
  return data.teams.get(key)?.name?.trim() || null
}

function pairKey(a: TeamKey, b: TeamKey): string {
  return [a, b].sort().join('|')
}

/** Completed games between two teams, oldest first, from a's point of view. */
function headToHead(fixtures: readonly StoryFixture[], a: TeamKey, b: TeamKey) {
  return fixtures
    .filter((f) => f.final && ((f.a === a && f.b === b) || (f.a === b && f.b === a)))
    .map((f) => {
      const mine = f.a === a ? f.scoreA : f.scoreB
      const theirs = f.a === a ? f.scoreB : f.scoreA
      return { season: f.season, week: f.week, mine, theirs }
    })
    .sort((x, y) => x.season - y.season || x.week - y.week)
}

/** A team's current streak this season: +n won n straight, -n lost n straight, 0 none. */
export function currentStreak(fixtures: readonly StoryFixture[], team: TeamKey, season: number): number {
  const games = fixtures
    .filter((f) => f.final && f.season === season && (f.a === team || f.b === team))
    .sort((x, y) => y.week - x.week)
  let streak = 0
  for (const g of games) {
    const mine = g.a === team ? g.scoreA : g.scoreB
    const theirs = g.a === team ? g.scoreB : g.scoreA
    if (mine === theirs) break
    const won = mine > theirs
    if (streak === 0) streak = won ? 1 : -1
    else if (won && streak > 0) streak += 1
    else if (!won && streak < 0) streak -= 1
    else break
  }
  return streak
}

type Builder = (data: StoryData, m: { a: TeamKey; b: TeamKey; matchupId?: string }, lang: HookLanguage) => StoryHook[]

function base(
  data: StoryData,
  kind: HookKind,
  m: { a: TeamKey; b: TeamKey; matchupId?: string } | null,
  idTail: string,
  score: number,
  facts: HookFact[],
  extra: { teams?: TeamKey[]; players?: string[] } = {},
): Omit<StoryHook, 'text'> {
  const teams = extra.teams ?? (m ? [m.a, m.b] : [])
  return {
    id: `${kind}:${m ? pairKey(m.a, m.b) : 'league'}:${idTail}`,
    kind,
    score,
    season: data.season,
    week: data.week,
    matchup: m,
    teams,
    players: extra.players ?? [],
    facts,
  }
}

/* ─── The kinds ─────────────────────────────────────────────────────────────────────────────── */

/** All-time head-to-head, the last meeting, and a winning streak in the series. */
export const rivalryRecord: Builder = (data, m, lang) => {
  const games = headToHead(data.fixtures, m.a, m.b).filter((g) => g.mine !== g.theirs)
  const nameA = name(data, m.a)
  const nameB = name(data, m.b)
  if (games.length === 0 || !nameA || !nameB) return []
  const src = data.sources.fixtures
  const winsA = games.filter((g) => g.mine > g.theirs).length
  const winsB = games.length - winsA
  const last = games[games.length - 1]
  const lastAWon = last.mine > last.theirs
  const lastFacts: HookFact[] = [
    { key: 'lastWeek', value: last.week, source: src },
    { key: 'lastSeason', value: last.season, source: src },
    { key: 'lastWinnerTeam', value: lastAWon ? nameA : nameB, source: src },
    { key: 'lastWinnerScore', value: round1(lastAWon ? last.mine : last.theirs), source: src },
    { key: 'lastLoserScore', value: round1(lastAWon ? last.theirs : last.mine), source: src },
  ]
  const out: StoryHook[] = []
  const record =
    winsA === winsB
      ? guardHook(
          base(data, 'rivalry_record', m, `${winsA}-${winsB}`, 40 + games.length * 4, [
            { key: 'teamA', value: nameA, source: src },
            { key: 'teamB', value: nameB, source: src },
            { key: 'wins', value: winsA, source: src },
            ...lastFacts,
          ]),
          'rivalry_even',
          lang,
        )
      : guardHook(
          base(data, 'rivalry_record', m, `${winsA}-${winsB}`, 35 + games.length * 4, [
            { key: 'leaderTeam', value: winsA > winsB ? nameA : nameB, source: src },
            { key: 'trailerTeam', value: winsA > winsB ? nameB : nameA, source: src },
            { key: 'leaderWins', value: Math.max(winsA, winsB), source: src },
            { key: 'trailerWins', value: Math.min(winsA, winsB), source: src },
            ...lastFacts,
          ]),
          'rivalry_lead',
          lang,
        )
  if (record) out.push(record)

  // A series streak of 3+ is its own hook.
  let streak = 0
  for (let i = games.length - 1; i >= 0; i -= 1) {
    if (games[i].mine > games[i].theirs === lastAWon) streak += 1
    else break
  }
  if (streak >= 3) {
    const h = guardHook(
      base(data, 'rivalry_record', m, `streak-${streak}`, 50 + streak * 5, [
        { key: 'streakTeam', value: lastAWon ? nameA : nameB, source: src },
        { key: 'otherTeam', value: lastAWon ? nameB : nameA, source: src },
        { key: 'streak', value: streak, source: src },
      ]),
      'rivalry_streak',
      lang,
    )
    if (h) out.push(h)
  }
  return out
}

/** Who eliminated whom, and title games, between these two. The most recent meeting only. */
export const playoffHistory: Builder = (data, m, lang) => {
  const games = data.playoffs
    .filter((g) => (g.winner === m.a && g.loser === m.b) || (g.winner === m.b && g.loser === m.a))
    .sort((x, y) => y.season - x.season || y.round - x.round)
  const g = games[0]
  if (!g) return []
  const winner = name(data, g.winner)
  const loser = name(data, g.loser)
  if (!winner || !loser) return []
  const src = data.sources.playoffs
  const h = guardHook(
    base(data, 'playoff_history', m, `${g.season}-${g.round}`, g.title ? 85 : 70, [
      { key: 'winnerTeam', value: winner, source: src },
      { key: 'loserTeam', value: loser, source: src },
      { key: 'season', value: g.season, source: src },
    ]),
    g.title ? 'playoff_title' : 'playoff_elimination',
    lang,
  )
  return h ? [h] : []
}

/**
 * A player now on one side who used to score for the other — last season, or earlier this season
 * (a trade or a drop). "Now" is the latest week this season he was on a roster.
 */
export const revengeGame: Builder = (data, m, lang) => {
  const out: StoryHook[] = []
  const src = data.sources.playerWeeks
  const thisSeason = data.playerWeeks.filter((w) => w.season === data.season)
  const latestWeek = new Map<string, { week: number; team: TeamKey }>()
  for (const w of thisSeason) {
    const cur = latestWeek.get(w.playerId)
    if (!cur || w.week > cur.week) latestWeek.set(w.playerId, { week: w.week, team: w.team })
  }
  for (const [playerId, now] of latestWeek) {
    const nowTeam = now.team
    if (nowTeam !== m.a && nowTeam !== m.b) continue
    const formerTeam = nowTeam === m.a ? m.b : m.a
    // His stints with the opponent: this season before now, else last season.
    const stints = data.playerWeeks.filter(
      (w) =>
        w.playerId === playerId &&
        w.team === formerTeam &&
        (w.season === data.season - 1 || (w.season === data.season && w.week < now.week)),
    )
    if (stints.length === 0) continue
    const formerSeason = Math.max(...stints.map((s) => s.season))
    const inSeason = stints.filter((s) => s.season === formerSeason)
    const points = round1(inSeason.reduce((n, s) => n + (s.starter ? s.points : 0), 0))
    const player = data.playerNames.get(playerId)
    const formerName = name(data, formerTeam)
    const nowName = name(data, nowTeam)
    if (!player || !formerName || !nowName || points <= 0) continue
    const h = guardHook(
      base(
        data,
        'revenge_game',
        m,
        `${playerId}-${formerSeason}`,
        60 + Math.min(30, points / 5),
        [
          { key: 'player', value: player, source: src },
          { key: 'weeks', value: inSeason.length, source: src },
          { key: 'formerTeam', value: formerName, source: src },
          { key: 'formerSeason', value: formerSeason, source: src },
          { key: 'points', value: points, source: src },
          { key: 'nowTeam', value: nowName, source: src },
        ],
        { players: [playerId] },
      ),
      inSeason.length === 1 ? 'revenge_one' : 'revenge',
      lang,
    )
    if (h) out.push(h)
  }
  // The strongest one per matchup is enough.
  return out.sort((x, y) => y.score - x.score).slice(0, 1)
}

/** Rounds past this share of the draft count as "late". */
const LATE_ROUND_SHARE = 0.5

/**
 * A late-round pick who has outscored nearly everyone drafted — this season, or last season when
 * this season's draft has no points yet. `team` restricts to one side of a matchup; null is the
 * league-wide version.
 */
export function draftSteals(data: StoryData, teams: readonly TeamKey[] | null, lang: HookLanguage, m: StoryHook['matchup']): StoryHook[] {
  const out: StoryHook[] = []
  const src = `${data.sources.draftPicks} + ${data.sources.playerWeeks}`
  for (const season of [data.season, data.season - 1]) {
    const picks = data.draftPicks.filter((p) => p.season === season)
    if (picks.length === 0) continue
    const rounds = Math.max(...picks.map((p) => p.round))
    if (rounds < 4) continue
    const totals = new Map<string, number>()
    for (const w of data.playerWeeks) {
      if (w.season !== season || !w.starter) continue
      totals.set(w.playerId, (totals.get(w.playerId) ?? 0) + w.points)
    }
    if (totals.size === 0) continue
    const ranked = picks
      .map((p) => ({ p, pts: round1(totals.get(p.playerId) ?? 0) }))
      .filter((x) => x.pts > 0)
      .sort((x, y) => y.pts - x.pts)
    const teamCount = new Set(picks.map((p) => p.team)).size
    ranked.forEach((x, i) => {
      const rank = i + 1
      if (x.p.round <= Math.ceil(rounds * LATE_ROUND_SHARE) || rank > Math.max(3, teamCount)) return
      if (teams && !teams.includes(x.p.team)) return
      const player = data.playerNames.get(x.p.playerId)
      const team = name(data, x.p.team)
      if (!player || !team) return
      const h = guardHook(
        base(
          data,
          'draft_steal',
          m,
          `${x.p.playerId}-${season}`,
          55 + (x.p.round - rank),
          [
            { key: 'team', value: team, source: src },
            { key: 'player', value: player, source: src },
            { key: 'round', value: x.p.round, source: src },
            { key: 'season', value: season, source: src },
            { key: 'points', value: x.pts, source: src },
            { key: 'rank', value: rank, source: src },
          ],
          { teams: [x.p.team], players: [x.p.playerId] },
        ),
        'draft_steal_round',
        lang,
      )
      if (h) out.push(h)
    })
    if (out.length > 0) break
  }
  return out.sort((x, y) => y.score - x.score).slice(0, teams ? 1 : 3)
}

/**
 * One player outscoring an opponent's ENTIRE starting lineup in a week — this season or last. Only
 * these two teams: the player is on one side, the lineup he beat is the other's.
 */
export const oneManArmy: Builder = (data, m, lang) => {
  const src = data.sources.playerWeeks
  const lineup = new Map<string, number>()
  for (const w of data.playerWeeks) {
    if (!w.starter) continue
    const k = `${w.season}:${w.week}:${w.team}`
    lineup.set(k, (lineup.get(k) ?? 0) + w.points)
  }
  let best: { w: (typeof data.playerWeeks)[number]; victim: TeamKey; victimPoints: number } | null = null
  for (const w of data.playerWeeks) {
    if (!w.starter || w.points <= 0) continue
    if (w.season !== data.season && w.season !== data.season - 1) continue
    if (w.team !== m.a && w.team !== m.b) continue
    const victim = w.team === m.a ? m.b : m.a
    const victimPoints = lineup.get(`${w.season}:${w.week}:${victim}`)
    // A week the victim did not play (or has no starter rows) is not a lineup he beat.
    if (victimPoints == null || victimPoints <= 0 || w.points <= victimPoints) continue
    if (!best || w.points - victimPoints > best.w.points - best.victimPoints) best = { w, victim, victimPoints }
  }
  if (!best) return []
  const player = data.playerNames.get(best.w.playerId)
  const team = name(data, best.w.team)
  const victimTeam = name(data, best.victim)
  if (!player || !team || !victimTeam) return []
  const h = guardHook(
    base(
      data,
      'one_man_army',
      m,
      `${best.w.playerId}-${best.w.season}-${best.w.week}`,
      75,
      [
        { key: 'week', value: best.w.week, source: src },
        { key: 'season', value: best.w.season, source: src },
        { key: 'player', value: player, source: src },
        { key: 'points', value: round1(best.w.points), source: src },
        { key: 'team', value: team, source: src },
        { key: 'victimTeam', value: victimTeam, source: src },
        { key: 'victimPoints', value: round1(best.victimPoints), source: src },
      ],
      { players: [best.w.playerId] },
    ),
    'one_man_army',
    lang,
  )
  return h ? [h] : []
}

/** Win or loss streaks of 3+ this season. */
export const streaks: Builder = (data, m, lang) => {
  const sA = currentStreak(data.fixtures, m.a, data.season)
  const sB = currentStreak(data.fixtures, m.b, data.season)
  const nameA = name(data, m.a)
  const nameB = name(data, m.b)
  if (!nameA || !nameB) return []
  const src = data.sources.fixtures
  if ((sA >= 3 && sB <= -3) || (sB >= 3 && sA <= -3)) {
    const hotIsA = sA > 0
    const h = guardHook(
      base(data, 'streak', m, `${sA}:${sB}`, 65 + Math.abs(sA) + Math.abs(sB), [
        { key: 'hotTeam', value: hotIsA ? nameA : nameB, source: src },
        { key: 'hotStreak', value: Math.abs(hotIsA ? sA : sB), source: src },
        { key: 'coldTeam', value: hotIsA ? nameB : nameA, source: src },
        { key: 'coldStreak', value: Math.abs(hotIsA ? sB : sA), source: src },
      ]),
      'streak_hot_cold',
      lang,
    )
    return h ? [h] : []
  }
  const pick = Math.abs(sA) >= Math.abs(sB) ? { s: sA, team: nameA, other: nameB } : { s: sB, team: nameB, other: nameA }
  if (Math.abs(pick.s) < 3) return []
  const words = STREAK_WORDS[lang]
  const h = guardHook(
    base(data, 'streak', m, `${sA}:${sB}`, 45 + Math.abs(pick.s) * 2, [
      { key: 'team', value: pick.team, source: src },
      { key: 'otherTeam', value: pick.other, source: src },
      { key: 'streak', value: Math.abs(pick.s), source: src },
      { key: 'result', value: pick.s > 0 ? words.won : words.lost, source: 'template' },
    ]),
    'streak_single',
    lang,
  )
  return h ? [h] : []
}

/** The league's points-for leader against the team with the fewest. */
export const leaderVsCellar: Builder = (data, m, lang) => {
  if (data.standings.length < 4) return []
  const sorted = [...data.standings].filter((s) => s.wins + s.losses + s.ties > 0).sort((x, y) => y.pointsFor - x.pointsFor)
  if (sorted.length < 4) return []
  const leader = sorted[0]
  const cellar = sorted[sorted.length - 1]
  const pair = new Set([m.a, m.b])
  if (!pair.has(leader.team) || !pair.has(cellar.team) || leader.team === cellar.team) return []
  const leaderName = name(data, leader.team)
  const cellarName = name(data, cellar.team)
  if (!leaderName || !cellarName) return []
  const src = data.sources.standings
  const h = guardHook(
    base(data, 'points_leader_vs_cellar', m, `${leader.team}-${cellar.team}`, 70, [
      { key: 'leaderTeam', value: leaderName, source: src },
      { key: 'leaderPoints', value: round1(leader.pointsFor), source: src },
      { key: 'cellarTeam', value: cellarName, source: src },
      { key: 'cellarPoints', value: round1(cellar.pointsFor), source: src },
    ]),
    'leader_vs_cellar',
    lang,
  )
  return h ? [h] : []
}

/** Last season's title game, replayed. Needs the score from the fixture of that game. */
export const titleRematch: Builder = (data, m, lang) => {
  const title = data.playoffs.find(
    (g) =>
      g.title &&
      g.season === data.season - 1 &&
      ((g.winner === m.a && g.loser === m.b) || (g.winner === m.b && g.loser === m.a)),
  )
  if (!title) return []
  const winner = name(data, title.winner)
  const loser = name(data, title.loser)
  if (!winner || !loser) return []
  // The title game's score is the pair's LAST meeting of that season.
  const lastOfSeason = headToHead(data.fixtures, title.winner, title.loser)
    .filter((g) => g.season === title.season)
    .pop()
  const src = `${data.sources.playoffs} + ${data.sources.fixtures}`
  const h = guardHook(
    base(data, 'title_rematch', m, `${title.season}`, 95, [
      { key: 'season', value: title.season, source: src },
      { key: 'winnerTeam', value: winner, source: src },
      { key: 'loserTeam', value: loser, source: src },
      // Missing when the final's fixture was never stored — and then the hook is dropped.
      ...(lastOfSeason && lastOfSeason.mine > lastOfSeason.theirs
        ? [
            { key: 'winnerScore', value: round1(lastOfSeason.mine), source: src },
            { key: 'loserScore', value: round1(lastOfSeason.theirs), source: src },
          ]
        : []),
    ]),
    'title_rematch',
    lang,
  )
  return h ? [h] : []
}

/** The biggest margin of victory in this pairing's history. Needs two meetings to be "the biggest". */
export const biggestBlowout: Builder = (data, m, lang) => {
  const games = headToHead(data.fixtures, m.a, m.b).filter((g) => g.mine !== g.theirs)
  if (games.length < 2) return []
  const top = games.reduce((best, g) => (Math.abs(g.mine - g.theirs) > Math.abs(best.mine - best.theirs) ? g : best))
  const aWon = top.mine > top.theirs
  const winner = name(data, aWon ? m.a : m.b)
  const loser = name(data, aWon ? m.b : m.a)
  if (!winner || !loser) return []
  const margin = round1(Math.abs(top.mine - top.theirs))
  if (margin < 20) return []
  const src = data.sources.fixtures
  const h = guardHook(
    base(data, 'biggest_blowout', m, `${top.season}-${top.week}`, 40 + Math.min(30, margin / 2), [
      { key: 'winnerTeam', value: winner, source: src },
      { key: 'loserTeam', value: loser, source: src },
      { key: 'margin', value: margin, source: src },
      { key: 'week', value: top.week, source: src },
      { key: 'season', value: top.season, source: src },
      { key: 'winnerScore', value: round1(aWon ? top.mine : top.theirs), source: src },
      { key: 'loserScore', value: round1(aWon ? top.theirs : top.mine), source: src },
    ]),
    'blowout',
    lang,
  )
  return h ? [h] : []
}


function buildEventHooks(data: StoryData, lang: HookLanguage, matchup: StoryHook['matchup'] = null): StoryHook[] {
  const window = data.window
  if (!window) return []
  const hooks: StoryHook[] = []
  const recent = (event: StoryEvent) => {
    if (event.season > data.season || event.season < data.season - (window.phase === 'offseason' ? 1 : 0)) return false
    if (event.at != null) return event.at >= window.since && event.at <= window.now
    return window.phase === 'weekly' && data.week != null && event.week != null
      && event.week <= data.week && event.week >= data.week - 1
  }
  for (const event of data.events ?? []) {
    const team = name(data, event.team)
    if (!team || (event.at != null && event.at > window.now) || (matchup && event.kind !== 'trade')) continue
    const player = 'playerId' in event ? data.playerNames.get(event.playerId) : undefined
    if ('playerId' in event && !player) continue
    const fact = (key: string, value: string | number, source = event.source): HookFact => ({ key, value, source })
    const facts = [fact('team', team)]
    if (player) facts.push(fact('player', player, 'stored player identity'))
    const push = (kind: HookKind, template: string, score: number, teams = [event.team]) => {
      const hook = guardHook(base(data, kind, matchup, event.id, score, facts, {
        teams, players: 'playerId' in event ? [event.playerId] : [],
      }), template, lang)
      if (!hook) return
      if (event.at != null) {
        const significant = event.kind === 'trade' ? event.assetCount >= 2
          : event.kind === 'picks' ? event.round === 1
          : event.kind === 'waiver' ? (event.faab ?? 0) >= 15
          : ['world_role', 'news', 'exile_move', 'zombie_infection', 'zombie_tier', 'tournament_advance', 'prospect_move'].includes(event.kind)
        hook.event = { key: (event.source === 'af_league_trade_items' ? 'af_league_trades and af_league_trade_items'
          : event.source === 'redraft_trade_assets' ? 'redraft_trade_proposals and redraft_trade_assets' : event.source) + ':' + event.id, at: event.at, significant, ...(event.sourceUrl ? { sourceUrl: event.sourceUrl } : {}) }
      }
      hooks.push(hook)
    }
    if (event.kind === 'trade') {
      const from = name(data, event.from)
      if (!from || event.team === event.from || event.season < data.season - 3 || event.season > data.season) continue
      facts.push(fact('fromTeam', from), fact('tradeSeason', event.season))
      const teams = [event.from, event.team]
      const pastUsage = data.playerWeeks.filter((row) => row.playerId === event.playerId && row.starter
        && (row.team === event.team || row.team === event.from)).length
      const significance = Math.min(12, event.assetCount * 2 + pastUsage)
      if (matchup) {
        const earlier = event.season < data.season || (event.week != null && data.week != null && event.week < data.week)
          || (event.at != null && event.at < window.since)
        if (!earlier || pairKey(event.from, event.team) !== pairKey(matchup.a, matchup.b)) continue
        const newStanding = data.standings.find((row) => row.team === event.team)
        const oldStanding = data.standings.find((row) => row.team === event.from)
        const hasGames = (row: StoryStanding | undefined): row is StoryStanding => Boolean(row && row.wins + row.losses + row.ties > 0)
        const record = (row: StoryStanding) => [row.wins, row.losses, ...(row.ties ? [row.ties] : [])].join('-')
        if (hasGames(newStanding) && hasGames(oldStanding)) {
          facts.push(fact('newRecord', record(newStanding), data.sources.standings), fact('oldRecord', record(oldStanding), data.sources.standings))
          const scorer = window.format === 'head-to-head' && data.playerWeeks.filter((row) =>
            row.season === data.season && row.team === event.team && row.playerId === event.playerId && row.starter
            && Number.isFinite(row.points))
          if (scorer && scorer.length > 0) {
            facts.push(fact('playerPoints', scorer.reduce((sum, row) => sum + row.points, 0), data.sources.playerWeeks))
            push('trade_rematch', 'trade_rematch_contribution', 88 + significance, teams)
          } else {
            push('trade_rematch', 'trade_rematch_records', 84 + significance, teams)
          }
        } else {
          push('trade_rematch', 'trade_rematch', 80 + significance, teams)
        }
      } else if (recent(event)) {
        facts.push(fact('assetCount', event.assetCount))
        push('completed_trade', event.assetCount > 1 ? 'completed_trade_package' : 'completed_trade', 68 + significance, teams)
      }
    } else if (!recent(event)) {
      continue
    } else if (event.kind === 'picks') {
      const from = name(data, event.from)
      if (!from || event.from === event.team) continue
      facts.push(fact('fromTeam', from), fact('pickYear', event.pickYear), fact('round', event.round))
      push('draft_pick_trade', 'draft_pick_trade', event.round === 1 ? 78 : 65, [event.from, event.team])
    } else if (event.kind === 'waiver') {
      const faab = event.faab ?? 0
      const paid = Number.isFinite(faab) && faab > 0
      if (paid) facts.push(fact('faab', faab))
      push('waiver_pickup', paid ? 'waiver_spend' : 'waiver_pickup', 52 + (paid ? Math.min(23, faab) : 0))
    } else if (event.kind === 'lineup') {
      if (window.bestBall || window.phase !== 'weekly' || event.week == null || (data.week != null && event.week > data.week)) continue
      facts.push(fact('week', event.week))
      if (event.comparedWeek != null) facts.push(fact('priorWeek', event.comparedWeek))
      push('lineup_change', 'lineup_' + (event.started ? 'start' : 'bench') + (event.comparedWeek != null ? '_comparison' : ''), 60)
    } else if (event.kind === 'news') {
      facts.push(fact('headline', event.headline), fact('publisher', event.publisher))
      push('player_news', 'player_news', 66)
    } else if (event.kind === 'world_role') {
      const title: Record<string, [string, string]> = {
        starter: ['a starter', 'titular'], benched: ['benched', 'suplente'], out: ['out', 'fuera'],
        active: ['active', 'activo'], traded: ['traded', 'intercambiado'], transferred: ['transferred', 'transferido'],
        signed: ['signed', 'fichado'], released: ['released', 'dado de baja'],
      }
      const role = title[event.role]?.[lang === 'es' ? 1 : 0]
      if (!role) continue
      facts.push(fact('role', role), fact('publisher', event.publisher))
      const pressure = storyPressure(data, event.team)
      if (pressure) {
        facts.push(fact('distance', pressure.distance, pressure.source))
        if (pressure.kind === 'playoff') facts.push(fact('slots', pressure.slots, pressure.source))
        if (pressure.kind === 'elimination') facts.push(fact('period', pressure.period, pressure.source))
        const template = { playoff: 'role_playoff_close', roto: 'role_roto_close', total: 'role_points_close', elimination: 'role_elimination_close' } as const
        push('world_role', template[pressure.kind], 88)
        continue
      }
      const row = data.standings.find((entry) => entry.team === event.team)
      const place = data.table?.find((entry) => entry.team === event.team)
      if (window.phase === 'weekly' && place && (window.format === 'roto' || window.format === 'season-points')) {
        facts.push(fact('rank', place.rank, place.source))
        push('world_role', 'world_role_rank', 73)
      } else if (window.phase === 'weekly' && window.format === 'head-to-head' && row && row.wins + row.losses + row.ties > 0) {
        facts.push(fact('record', [row.wins, row.losses, ...(row.ties ? [row.ties] : [])].join('-'), data.sources.standings))
        push('world_role', 'world_role_record', 73)
      } else {
        push('world_role', 'world_role_en', 70)
      }
    } else if (event.kind === 'exile_move') {
      push('exile_move', event.returning ? 'exile_return' : 'exile_sent', 97)
    } else if (event.kind === 'zombie_infection' && event.week != null) {
      const infector = name(data, event.infector)
      if (!infector) continue
      facts.push(fact('infector', infector), fact('week', event.week))
      push('zombie_infection', 'zombie_infection', 95, [event.infector, event.team])
    } else if (event.kind === 'zombie_tier') {
      facts.push(fact('fromTier', event.fromTier), fact('toTier', event.toTier))
      push('zombie_tier', 'zombie_tier', 92)
    } else if (event.kind === 'tournament_advance') {
      if (event.place != null && event.place > 0) facts.push(fact('place', event.place))
      push('tournament_advance', event.place != null && event.place > 0 ? 'tournament_advance_rank' : 'tournament_advance', 89)
    } else if (event.kind === 'prospect_move') {
      facts.push(fact('bucket', event.bucket))
      push('prospect_move', 'prospect_move', 81)
    } else if (event.kind === 'elimination' && window.format === 'elimination' && window.phase === 'weekly' && event.week != null) {
      facts.push(fact('week', event.week))
      push('elimination', 'elimination', 100)
    }
  }
  if (!matchup && window.phase === 'weekly' && (window.format === 'roto' || window.format === 'season-points')) {
    const leaders = data.table?.filter((entry) => entry.rank === 1) ?? []
    const leader = leaders.length === 1 ? leaders[0] : null
    const team = leader && name(data, leader.team)
    if (leader && team) {
      const table = window.format === 'roto' ? 'rotisserie' : lang === 'es' ? 'puntos totales' : 'total points'
      const hook = guardHook(base(data, 'table_leader', null, leader.team, 76, [
        { key: 'team', value: team, source: leader.source },
        { key: 'table', value: table, source: 'league scoring format' },
      ], { teams: [leader.team] }), 'table_leader', lang)
      if (hook) hooks.push(hook)
    }
  }
  const best = new Map<string, StoryHook>()
  for (const hook of hooks.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id) || a.text.localeCompare(b.text))) {
    if (!best.has(hook.id)) best.set(hook.id, hook)
  }
  return [...best.values()]
}


function latestResult(data: StoryData, lang: HookLanguage): StoryHook | null {
  if (data.window?.phase !== 'weekly' || data.week == null || !['head-to-head', 'categories'].includes(data.window.format)) return null
  const games = data.fixtures.filter((game) => game.season === data.season && game.final
    && game.week >= data.week! - 1 && game.week <= data.week! && game.a !== game.b
    && data.teams.has(game.a) && data.teams.has(game.b) && Number.isFinite(game.scoreA) && Number.isFinite(game.scoreB))
  games.sort((a, b) => b.week - a.week || Math.abs(a.scoreA - a.scoreB) - Math.abs(b.scoreA - b.scoreB)
    || pairKey(a.a, a.b).localeCompare(pairKey(b.a, b.b)))
  const game = games[0]
  if (!game) return null
  const [winner, loser] = game.scoreA >= game.scoreB ? [game.a, game.b] : [game.b, game.a]
  const fact = (key: string, value: string | number): HookFact => ({ key, value, source: data.sources.fixtures })
  return guardHook(base(data, 'weekly_result', null, [game.week, pairKey(game.a, game.b)].join(':'), 64, [
    fact('winner', name(data, winner) ?? ''), fact('loser', name(data, loser) ?? ''),
    fact('winnerScore', Math.max(game.scoreA, game.scoreB)), fact('loserScore', Math.min(game.scoreA, game.scoreB)),
    fact('week', game.week),
  ], { teams: [winner, loser] }), game.scoreA === game.scoreB ? 'weekly_tie' : 'weekly_result', lang)
}

const MATCHUP_BUILDERS: Builder[] = [
  titleRematch,
  playoffHistory,
  rivalryRecord,
  revengeGame,
  oneManArmy,
  streaks,
  leaderVsCellar,
  biggestBlowout,
  (data, m, lang) => draftSteals(data, [m.a, m.b], lang, m),
]

export type WeeklyHooks = {
  season: number
  week: number | null
  /** Hooks per matchup, each list ranked best first. */
  byMatchup: Array<{ matchup: { a: TeamKey; b: TeamKey; matchupId?: string }; hooks: StoryHook[] }>
  /** League-wide hooks for a league with no head-to-head games this week (guillotine, best ball). */
  league: StoryHook[]
}

/**
 * Every hook for this week, ranked. A builder that throws loses its own hooks, never the week.
 */
export function buildWeeklyHooks(data: StoryData, lang: HookLanguage = 'en'): WeeklyHooks {
  const window = data.window
  const matchupFormat = !window || (window.phase === 'weekly' && ['head-to-head', 'categories'].includes(window.format))
  const byMatchup = (matchupFormat ? data.matchups : []).map((m) => {
    const hooks = buildEventHooks(data, lang, m)
    for (const h of data.highlights ?? []) {
      if (h.matchup?.a === m.a && h.matchup?.b === m.b) hooks.push({ ...h, text: lang === 'es' ? h.spanish : h.text })
    }
    // Category wins are not fantasy points. Keep result-based hooks and skip point-volume claims.
    const builders = window?.format === 'categories' ? [titleRematch, playoffHistory, rivalryRecord, streaks] : MATCHUP_BUILDERS
    for (const build of builders) {
      try {
        hooks.push(...build(data, m, lang))
      } catch {
        // One bad builder must not cost the matchup its other hooks.
      }
    }
    const story = feature(data, m, hooks, lang)
    if (story && textIsSupportedByFacts(story.text, story.facts)) hooks.push(story)
    const seen = new Set<string>()
    return {
      matchup: m,
      hooks: hooks.filter((h) => (seen.has(h.id) ? false : (seen.add(h.id), true))).sort((x, y) => y.score - x.score),
    }
  })
  const league = buildEventHooks(data, lang)
  for (const h of data.highlights ?? []) {
    if (!h.matchup) league.push({ ...h, text: lang === 'es' ? h.spanish : h.text })
  }
  league.push(...leagueFeatures(data, lang))
  for (const h of league) {
    if (h.kind === 'completed_trade' || h.kind === 'draft_pick_trade') {
      h.text += lang === 'es' ? ' ¿Quién ganó el intercambio y por qué?' : ' Who won the deal and why? Make your case in chat.'
    }
  }
  const finished = latestResult(data, lang)
  if (finished) league.push(finished)
  if (byMatchup.length === 0 && (!window || (window.phase === 'weekly' && window.format === 'head-to-head'))) {
    league.push(...draftSteals(data, null, lang, null))
  }
  league.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return { season: data.season, week: data.week, byMatchup, league: [...new Map(league.map(h => [h.id, h])).values()] }
}

/** The single best hook of the week — what auto-post sends. */
export function topHook(hooks: WeeklyHooks): StoryHook | null {
  const all = [...hooks.byMatchup.flatMap((m) => m.hooks), ...hooks.league]
  return all.sort((x, y) => y.score - x.score || x.id.localeCompare(y.id))[0] ?? null
}
