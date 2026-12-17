import { defineMessages } from '@/lib/i18n/messages'

/**
 * A league's Schedule tab (components/core-app/screens/LeagueSchedule.tsx, lib/core-app/scheduleGuide.ts).
 *
 * ⚠ SPANISH FOLLOWS THE APP'S WORDING RULINGS (__tests__/spanish-wording-rulings.test.tsx): no Spanish
 * value says «waiver»; a claim is «reclamo». The season phases come from seasonTimeline.ts in English
 * only, so `phase` and `phaseDetail` carry their Spanish here, keyed by the exact English string —
 * anything unknown falls through unchanged rather than being guessed.
 */
const pts = (n: number) => n.toFixed(1)
const rec = (r: { wins: number; losses: number; ties: number } | null) => (r ? (r.ties > 0 ? `${r.wins}-${r.losses}-${r.ties}` : `${r.wins}-${r.losses}`) : null)

const PHASE_ES: Record<string, string> = {
  'Regular season': 'Temporada regular',
  Survive: 'Sobrevivir',
  'Trade deadline': 'Fecha límite de intercambios',
  'Run-in': 'Recta final',
  'Last one with a head': 'El último que conserve la cabeza',
  'Last team standing': 'El último equipo en pie',
  Playoffs: 'Playoffs',
  Championship: 'Final',
  Offseason: 'Fuera de temporada',
  Draft: 'Draft',
  'Draft — on the clock': 'Draft: en el reloj',
  Preseason: 'Pretemporada',
  'Next waiver processing': 'Próximo proceso de reclamos',
  'Keeper deadline': 'Fecha límite de keepers',
  'Playoffs start': 'Empiezan los playoffs',
}
const DETAIL_ES: Record<string, string> = {
  'No trades accepted after it': 'No se aceptan intercambios después',
  'No bracket — the league runs until one team is left': 'Sin cuadro: la liga sigue hasta que quede un equipo',
  'Rookie draft order, keepers and taxi decisions': 'Orden del draft de novatos, keepers y decisiones del taxi',
  'Season finished — rosters carry over': 'Temporada terminada: las plantillas continúan',
  'Not started': 'Sin empezar',
  'Exhibition games — projections do not describe a fantasy week': 'Partidos de exhibición: las proyecciones no describen una semana de fantasy',
}

export const scheduleGuideMessages = defineMessages({
  en: {
    eyebrow: (league: string) => `Schedule · ${league}`,
    headNone: 'Schedule and deadlines',
    planRoster: 'Set your lineup',
    headGame: (week: number, opp: string, you: number, them: number, started: boolean) =>
      `Week ${week} · you vs ${opp}${
        !started ? '' : you > them ? ` — you lead ${pts(you)} to ${pts(them)}` : you < them ? ` — you trail ${pts(you)} to ${pts(them)}` : ` — tied at ${pts(you)}`
      }`,
    headPhase: (week: number | null, label: string, next: string | null) =>
      `${week != null ? `Week ${week} · ` : ''}${label}${next ? ` — ${next}` : ''}`,
    /** "trade deadline next week" — the next item in a headline, lower-cased as part of a sentence. */
    nextInline: (label: string, when: string) => `${label.charAt(0).toLowerCase()}${label.slice(1)} ${when}`,
    /**
     * The forward headline. 2026-11-14: it says "after this week" — "4 games left" in week 10 read as if
     * this week's game were one of them — and names the opponent before the week.
     */
    headAhead: (n: number, beforePlayoffs: boolean, week: number, opp: string, r: { wins: number; losses: number; ties: number } | null) =>
      `After this week: ${n} ${n === 1 ? 'game' : 'games'}${beforePlayoffs ? ' before the playoffs' : ' left'}. Next: ${opp}${rec(r) ? ` (${rec(r)})` : ''} in week ${week}.`,
    intro: 'Who you play the rest of the way, the deadlines, and when the playoffs start.',
    gamesLeftTitle: 'Your games left',
    /** How many of the games left are against top teams; the screen shows nothing when none are. */
    toughSummary: (tough: number, of: number): string =>
      tough === of
        ? of === 1
          ? 'It’s against a top team.'
          : `All ${of} are against top teams.`
        : tough === 1
          ? `1 of your ${of} is against a top team.`
          : `${tough} of your ${of} are against top teams.`,
    gameLeftWeek: (week: number) => `Week ${week}`,
    gameLeftRecord: (r: { wins: number; losses: number; ties: number } | null) => rec(r) ?? '',
    tough: 'Tough',
    toughTitle: 'In the top third of the league by record',
    /** This week's game in words (2026-11-14), the same verbs as the headline: lead, trail, tied. */
    thisWeekScore: (week: number, opp: string, you: number, them: number, started: boolean) =>
      !started
        ? `This week: you vs ${opp}.`
        : you > them
          ? `This week you lead ${opp} ${pts(you)} to ${pts(them)}.`
          : you < them
            ? `This week you trail ${opp} ${pts(you)} to ${pts(them)}.`
            : `This week you’re tied with ${opp} at ${pts(you)}.`,
    whatsNext: 'What’s next',
    now: 'Now',
    thisWeek: 'this week',
    nextWeek: 'next week',
    inWeeks: (n: number) => `in ${n} weeks`,
    weeks: (start: number, end: number | null) =>
      end == null ? `week ${start} onward` : start === end ? `week ${start}` : `weeks ${start}–${end}`,
    teamsIn: (n: number) => `${n} teams make it`,
    phase: (label: string) => label,
    phaseDetail: (detail: string) => detail,
    rulesWaivers: 'Waiver rules and claims',
    rulesTrades: 'Trade rules and offers',
    /** The games list's heading; the week is already in the switcher and the panel's own label. */
    games: 'All games',
    startsWeek: (n: number) => `starts week ${n}`,
    prevWeek: 'Previous week',
    nextWeekBtn: 'Next week',
    weekLabel: 'Week',
    current: 'current',
    futureWeek: (week: number) => `Week ${week} hasn’t been played — these are the scheduled games.`,
  },
  es: {
    eyebrow: (league) => `Calendario · ${league}`,
    headNone: 'Calendario y fechas límite',
    planRoster: 'Arma tu alineación',
    headGame: (week, opp, you, them, started) =>
      `Semana ${week} · tú contra ${opp}${
        !started ? '' : you > them ? ` — ganas ${pts(you)} a ${pts(them)}` : you < them ? ` — pierdes ${pts(you)} a ${pts(them)}` : ` — empate a ${pts(you)}`
      }`,
    headPhase: (week, label, next) => `${week != null ? `Semana ${week} · ` : ''}${label}${next ? ` — ${next}` : ''}`,
    nextInline: (label, when) => `${label.charAt(0).toLowerCase()}${label.slice(1)} ${when}`,
    intro: 'A quién te enfrentas hasta el final, las fechas límite y cuándo empiezan los playoffs.',
    headAhead: (n, beforePlayoffs, week, opp, r) =>
      `Después de esta semana: ${n === 1 ? 'queda 1 partido' : `quedan ${n} partidos`}${beforePlayoffs ? ' antes de los playoffs' : ''}. Próximo: ${opp}${rec(r) ? ` (${rec(r)})` : ''} en la semana ${week}.`,
    gamesLeftTitle: 'Tus partidos restantes',
    toughSummary: (tough, of) =>
      tough === of
        ? of === 1
          ? 'Es contra un equipo de arriba.'
          : `Los ${of} son contra equipos de arriba.`
        : tough === 1
          ? `1 de tus ${of} es contra un equipo de arriba.`
          : `${tough} de tus ${of} son contra equipos de arriba.`,
    gameLeftWeek: (week) => `Semana ${week}`,
    gameLeftRecord: (r) => rec(r) ?? '',
    tough: 'Difícil',
    toughTitle: 'En el tercio de arriba de la liga por récord',
    thisWeekScore: (week, opp, you, them, started) =>
      !started
        ? `Esta semana: tú contra ${opp}.`
        : you > them
          ? `Esta semana le ganas a ${opp} ${pts(you)} a ${pts(them)}.`
          : you < them
            ? `Esta semana pierdes contra ${opp} ${pts(you)} a ${pts(them)}.`
            : `Esta semana empatas con ${opp} a ${pts(you)}.`,
    whatsNext: 'Lo que viene',
    now: 'Ahora',
    thisWeek: 'esta semana',
    nextWeek: 'la próxima semana',
    inWeeks: (n) => `en ${n} semanas`,
    weeks: (start, end) => (end == null ? `semana ${start} en adelante` : start === end ? `semana ${start}` : `semanas ${start}–${end}`),
    teamsIn: (n) => `${n} equipos clasifican`,
    phase: (label) => PHASE_ES[label] ?? label,
    phaseDetail: (detail) => DETAIL_ES[detail] ?? detail,
    rulesWaivers: 'Reglas de reclamos',
    rulesTrades: 'Reglas de intercambios y ofertas',
    games: 'Todos los partidos',
    startsWeek: (n) => `empieza en la semana ${n}`,
    prevWeek: 'Semana anterior',
    nextWeekBtn: 'Semana siguiente',
    weekLabel: 'Semana',
    current: 'actual',
    futureWeek: (week) => `La semana ${week} aún no se ha jugado: estos son los partidos programados.`,
  },
})
