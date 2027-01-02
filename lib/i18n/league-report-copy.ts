import type { Finding, HealthLevel, MissingCheck, ReportLevel } from '@/lib/league-report/analyze'
import { defineMessages, messagesFor } from './messages'

/**
 * Every word on `/league-health`, in English and Spanish, plus the example on the homepage.
 *
 * ⚠ SAY ONLY WHAT WAS COUNTED. A finding is a count of activity on Sleeper ("3 of 12 teams made no
 * move in weeks 10–14"), never a guess about why, and never a manager's name: this report is public.
 */
export const leagueReportMessages = defineMessages({
  en: {
    metaTitle: 'Will your league survive the offseason? | AllFantasy',
    metaDescription:
      'Type your Sleeper username, pick a league and see its League Health report: quiet teams, missed lineups, trades and who came back. Free, no account.',
    signIn: 'Sign in',
    home: 'AllFantasy home',

    kicker: 'Free. No account needed.',
    title: 'Will your league survive the offseason?',
    lead: 'Type your Sleeper username and pick a league. We read this season’s moves and lineups and show you what to fix.',
    usernameLabel: 'Sleeper username',
    usernamePlaceholder: 'your Sleeper username',
    submit: 'Check my league',
    submitting: 'Checking…',
    scope: 'Fantasy football leagues on Sleeper. We only read; we never change anything there.',
    elsewhere: 'League on another site? Import it free',
    badUsername: 'Type your Sleeper username, the one you sign in with. Your team name won’t work.',

    loadingLeagues: (username: string) => `Finding @${username}’s leagues…`,
    notFound: (username: string) => `We can’t find “${username}” on Sleeper. Check the spelling. It’s your username, not your team name.`,
    noLeaguesTitle: 'No football leagues found',
    noLeagues: (username: string, season: string) =>
      `@${username} has no fantasy football leagues on Sleeper for ${season} or the season before. If you use another account, try that username.`,
    tryAnother: 'Try another username',
    unavailable: 'Sleeper is not answering right now. Try again in a minute.',
    offline: 'We couldn’t reach AllFantasy. Check your connection and try again.',
    failed: 'Something went wrong on our side. Try again in a minute.',
    limited: 'That’s a lot of checks from this connection. Wait a few minutes, then try again.',
    retry: 'Try again',

    pickTitle: 'Pick a league',
    pickLead: (username: string) => `@${username}’s football leagues on Sleeper.`,
    youRun: 'Leagues you run',
    otherLeagues: 'Other leagues',
    allLeagues: 'Your leagues',
    moreLeagues: (n: number) => `${n} more ${n === 1 ? 'league is' : 'leagues are'} not listed here. Import them after you sign up.`,
    teams: (n: number) => `${n} teams`,
    dynasty: 'Dynasty',
    keeper: 'Keeper',
    redraft: 'Redraft',

    loadingReport: (league: string) => `Reading ${league}…`,
    loadingReportNote: 'We go through every week of the season. This can take a few seconds.',
    yourLeague: 'your league',
    backToLeagues: 'All leagues',
    reportFor: 'League Health report',
    readSeason: (season: string, from: number, to: number) => `${season} season, weeks ${from}–${to}`,
    lastSeasonNote: (season: string) => `This league hasn’t started its new season, so this reads ${season}.`,
    levelGood: 'Healthy',
    levelWatch: 'Worth watching',
    levelBad: 'Needs attention',
    levelUnknown: 'Not enough to say',
    verdictGood: 'This league looks steady going into the offseason.',
    verdictWatch: 'Mostly fine, with something to fix before next season.',
    verdictBad: 'This league could lose people in the offseason. Start with these.',
    verdictUnknown: 'Sleeper doesn’t have enough on this league yet to judge it.',
    findingsTitle: 'What we found',
    notChecked: 'What we couldn’t check',
    basis: 'This counts activity on Sleeper. It is not a prediction, and it never names a manager.',
    reportGone: 'That league isn’t on Sleeper any more. Pick another one.',
    noSeasonTitle: 'Nothing to read yet',
    noSeason: (league: string) => `${league} hasn’t finished a week yet, and there is no earlier season to read. Come back after week 1.`,
    notNfl: (league: string) => `${league} isn’t a football league. This report reads football leagues only for now.`,

    saveTitle: 'Keep this report',
    saveBody: (username: string) =>
      `Create a free account and this league comes with you. @${username} is linked to your account, so there’s nothing to type again.`,
    saveCta: 'Save this report',
    saveCtaSignedIn: 'Add this league to AllFantasy',
    saveBodySignedIn: (username: string) => `We’ll bring this league in and link @${username} to your account.`,
    alertsCta: 'Turn on lineup alerts',

    exampleTag: 'Example',

    savingTitle: 'Saving your report',
    savingBody: 'We’re bringing your league in from Sleeper. This usually takes less than a minute.',
    confirmTitle: 'Add this league to AllFantasy?',
    confirmBody: (username: string) => `We’ll bring the league in from Sleeper and link @${username} to your account.`,
    confirmCta: 'Add this league',
    savedTitle: 'Your league is in',
    savedBody: 'Opening it now…',
    openLeague: 'Open my league',
    handleTakenTitle: 'That Sleeper username is on another account',
    handleTaken: (username: string) =>
      `@${username} is already linked to a different AllFantasy account. Sign in with that account, or check a username that’s yours.`,
    ageTitle: 'One quick step first',
    ageBody: 'Confirm your date of birth, then we’ll bring your league in.',
    ageCta: 'Confirm my date of birth',
    deletedTitle: 'You deleted this league before',
    deletedBody: 'Bring it back from Sleeper?',
    deletedCta: 'Bring it back',
    busyImport: 'This league is already being brought in. Give it a minute, then try again.',
    saveFailedTitle: 'We couldn’t bring your league in',
    backToReport: 'Back to the report',
    useImport: 'Open the import screen',
    verifyTitle: 'Confirm your email to save this report',
    verifyResume: 'your league comes in right after',
  },
  es: {
    metaTitle: '¿Sobrevivirá tu liga a la pretemporada? | AllFantasy',
    metaDescription:
      'Escribe tu usuario de Sleeper, elige una liga y mira su informe de Salud de la Liga: equipos inactivos, alineaciones incompletas, intercambios y quién volvió. Gratis, sin cuenta.',
    signIn: 'Iniciar sesión',
    home: 'Inicio de AllFantasy',

    kicker: 'Gratis. Sin crear cuenta.',
    title: '¿Sobrevivirá tu liga a la pretemporada?',
    lead: 'Escribe tu usuario de Sleeper y elige una liga. Leemos los movimientos y las alineaciones de esta temporada y te mostramos qué arreglar.',
    usernameLabel: 'Usuario de Sleeper',
    usernamePlaceholder: 'tu usuario de Sleeper',
    submit: 'Revisar mi liga',
    submitting: 'Revisando…',
    scope: 'Ligas de fantasy football en Sleeper. Solo leemos; nunca cambiamos nada allí.',
    elsewhere: '¿Tu liga está en otro sitio? Impórtala gratis',
    badUsername: 'Escribe tu usuario de Sleeper, el que usas para entrar. El nombre de tu equipo no sirve.',

    loadingLeagues: (username) => `Buscando las ligas de @${username}…`,
    notFound: (username) => `No encontramos “${username}” en Sleeper. Revisa cómo está escrito. Es tu usuario, no el nombre de tu equipo.`,
    noLeaguesTitle: 'No encontramos ligas de fútbol americano',
    noLeagues: (username, season) =>
      `@${username} no tiene ligas de fantasy football en Sleeper en ${season} ni en la temporada anterior. Si usas otra cuenta, prueba con ese usuario.`,
    tryAnother: 'Probar otro usuario',
    unavailable: 'Sleeper no responde en este momento. Inténtalo de nuevo en un minuto.',
    offline: 'No pudimos conectar con AllFantasy. Revisa tu conexión e inténtalo de nuevo.',
    failed: 'Algo falló de nuestro lado. Inténtalo de nuevo en un minuto.',
    limited: 'Son muchas revisiones desde esta conexión. Espera unos minutos e inténtalo de nuevo.',
    retry: 'Intentar de nuevo',

    pickTitle: 'Elige una liga',
    pickLead: (username) => `Las ligas de fútbol americano de @${username} en Sleeper.`,
    youRun: 'Ligas que administras',
    otherLeagues: 'Otras ligas',
    allLeagues: 'Tus ligas',
    moreLeagues: (n) => `${n === 1 ? 'Falta 1 liga' : `Faltan ${n} ligas`} en esta lista. Puedes importarlas al registrarte.`,
    teams: (n) => `${n} equipos`,
    dynasty: 'Dinastía',
    keeper: 'Keeper',
    redraft: 'Redraft',

    loadingReport: (league) => `Leyendo ${league}…`,
    loadingReportNote: 'Revisamos todas las semanas de la temporada. Puede tardar unos segundos.',
    yourLeague: 'tu liga',
    backToLeagues: 'Todas las ligas',
    reportFor: 'Informe de Salud de la Liga',
    readSeason: (season, from, to) => `Temporada ${season}, semanas ${from}–${to}`,
    lastSeasonNote: (season) => `Esta liga aún no empieza su nueva temporada, así que leemos la de ${season}.`,
    levelGood: 'Saludable',
    levelWatch: 'Para vigilar',
    levelBad: 'Necesita atención',
    levelUnknown: 'Faltan datos',
    verdictGood: 'Esta liga llega firme a la pretemporada.',
    verdictWatch: 'Va bien en general, con algo que arreglar antes de la próxima temporada.',
    verdictBad: 'Esta liga podría perder gente en la pretemporada. Empieza por esto.',
    verdictUnknown: 'Sleeper todavía no tiene suficientes datos de esta liga.',
    findingsTitle: 'Lo que encontramos',
    notChecked: 'Lo que no pudimos revisar',
    basis: 'Contamos la actividad en Sleeper. No es una predicción y nunca nombra a un mánager.',
    reportGone: 'Esa liga ya no está en Sleeper. Elige otra.',
    noSeasonTitle: 'Todavía no hay nada que leer',
    noSeason: (league) => `${league} aún no termina ninguna semana y no hay una temporada anterior. Vuelve después de la semana 1.`,
    notNfl: (league) => `${league} no es una liga de fútbol americano. Por ahora este informe solo lee ligas de fútbol americano.`,

    saveTitle: 'Guarda este informe',
    saveBody: (username) =>
      `Crea una cuenta gratis y esta liga viene contigo. @${username} queda vinculado a tu cuenta, así que no tienes que escribir nada otra vez.`,
    saveCta: 'Guardar este informe',
    saveCtaSignedIn: 'Agregar esta liga a AllFantasy',
    saveBodySignedIn: (username) => `Importaremos esta liga y vincularemos @${username} a tu cuenta.`,
    alertsCta: 'Activar alertas de alineación',

    exampleTag: 'Ejemplo',

    savingTitle: 'Guardando tu informe',
    savingBody: 'Estamos importando tu liga desde Sleeper. Suele tardar menos de un minuto.',
    confirmTitle: '¿Agregar esta liga a AllFantasy?',
    confirmBody: (username) => `Importaremos la liga desde Sleeper y vincularemos @${username} a tu cuenta.`,
    confirmCta: 'Agregar esta liga',
    savedTitle: 'Tu liga ya está aquí',
    savedBody: 'Abriéndola…',
    openLeague: 'Abrir mi liga',
    handleTakenTitle: 'Ese usuario de Sleeper está en otra cuenta',
    handleTaken: (username) =>
      `@${username} ya está vinculado a otra cuenta de AllFantasy. Entra con esa cuenta o revisa un usuario que sea tuyo.`,
    ageTitle: 'Un paso rápido primero',
    ageBody: 'Confirma tu fecha de nacimiento y luego importamos tu liga.',
    ageCta: 'Confirmar mi fecha de nacimiento',
    deletedTitle: 'Ya habías eliminado esta liga',
    deletedBody: '¿La traemos de vuelta desde Sleeper?',
    deletedCta: 'Traerla de vuelta',
    busyImport: 'Esta liga ya se está importando. Espera un minuto e inténtalo de nuevo.',
    saveFailedTitle: 'No pudimos importar tu liga',
    backToReport: 'Volver al informe',
    useImport: 'Abrir la pantalla de importación',
    verifyTitle: 'Confirma tu correo para guardar este informe',
    verifyResume: 'tu liga se importa enseguida',
  },
})

export type LeagueReportMessages = typeof leagueReportMessages.en
type Lang = 'en' | 'es'

/** The save step's words for a leaguemate who came from a shared report: they want their team, not a report. */
const claimTeamMessages = defineMessages({
  en: {
    savingTitle: 'Claiming your team',
    savingBody: 'We’re finding your team on Sleeper. This usually takes less than a minute.',
    confirmTitle: 'Claim your team?',
    confirmBody: (username: string) => `We’ll link @${username} to your account and connect you to your team in this league.`,
    confirmCta: 'Claim my team',
    savedTitle: 'You’re in',
    openLeague: 'Open my team',
    ageBody: 'Confirm your date of birth, then we’ll claim your team.',
    saveFailedTitle: 'We couldn’t claim your team',
    verifyTitle: 'Confirm your email to claim your team',
    verifyResume: 'your team is claimed right after',
  },
  es: {
    savingTitle: 'Reclamando tu equipo',
    savingBody: 'Estamos buscando tu equipo en Sleeper. Suele tardar menos de un minuto.',
    confirmTitle: '¿Reclamar tu equipo?',
    confirmBody: (username) => `Vincularemos @${username} a tu cuenta y te conectaremos con tu equipo en esta liga.`,
    confirmCta: 'Reclamar mi equipo',
    savedTitle: 'Ya estás dentro',
    openLeague: 'Abrir mi equipo',
    ageBody: 'Confirma tu fecha de nacimiento y luego reclamamos tu equipo.',
    saveFailedTitle: 'No pudimos reclamar tu equipo',
    verifyTitle: 'Confirma tu correo para reclamar tu equipo',
    verifyResume: 'tu equipo se reclama enseguida',
  },
})

export function saveMessages(then: 'league' | 'alerts' | 'team', lang: Lang): LeagueReportMessages {
  const base = messagesFor(leagueReportMessages, lang)
  return then === 'team' ? { ...base, ...messagesFor(claimTeamMessages, lang) } : base
}

export const levelLabel = (m: LeagueReportMessages, level: ReportLevel): string =>
  level === 'good' ? m.levelGood : level === 'watch' ? m.levelWatch : level === 'bad' ? m.levelBad : m.levelUnknown

export const verdictLine = (m: LeagueReportMessages, level: ReportLevel): string =>
  level === 'good' ? m.verdictGood : level === 'watch' ? m.verdictWatch : level === 'bad' ? m.verdictBad : m.verdictUnknown

/** `next` is what to do about it; a good finding needs nothing done. */
export type FindingCopy = { title: string; detail: string; next: string | null }

type FindingWords = {
  [K in Finding['key']]: (f: Extract<Finding, { key: K }>) => { title: string; detail: string; next: string }
}

const weekRange = (from: number, to: number, one: string, many: string) =>
  from === to ? `${one} ${from}` : `${many} ${from}–${to}`

const FINDINGS: Record<Lang, FindingWords> = {
  en: {
    quiet: (f) => {
      const when = weekRange(f.fromWeek, f.toWeek, 'week', 'weeks')
      return f.quiet === 0
        ? { title: 'Every team still playing is making moves', detail: `All ${f.teams} teams put in a claim, pickup or trade in ${when}.`, next: '' }
        : {
            title: `${f.quiet} of ${f.teams} teams ${f.quiet === 1 ? 'has' : 'have'} gone quiet`,
            detail: `No waiver claim, pickup or trade in ${when}.`,
            next: 'Ask now if they’re in for next season.',
          }
    },
    open_teams: (f) => ({
      title: f.open === 1 ? '1 team has no manager' : `${f.open} teams have no manager`,
      detail: `Out of ${f.teams} teams in the league.`,
      next: 'Find replacements before you set a draft date.',
    }),
    lineups: (f) => {
      const when = weekRange(f.fromWeek, f.toWeek, 'week', 'weeks')
      return f.shortTeams === 0
        ? { title: 'Nobody left a starting spot empty', detail: `All ${f.lineups} lineups were full in ${when}.`, next: '' }
        : {
            title: `${f.shortTeams} of ${f.teams} teams left a starting spot empty`,
            detail: `${f.shortLineups} ${f.shortLineups === 1 ? 'lineup' : 'lineups'} short in ${when}.`,
            next: 'Send a reminder before kickoff.',
          }
    },
    trades: (f) => ({
      title:
        f.trades === 0
          ? 'No trades all season'
          : `${f.tradingTeams} of ${f.teams} teams made a trade`,
      detail: f.trades === 0 ? `None of the ${f.teams} teams made a deal.` : `${f.trades} ${f.trades === 1 ? 'trade' : 'trades'} this season.`,
      next: 'Ask the league what would get them trading.',
    }),
    returning: (f) =>
      f.returned === f.previous
        ? { title: `Everyone came back from ${f.previousSeason}`, detail: `All ${f.previous} teams kept their manager.`, next: '' }
        : {
            title: `${f.returned} of ${f.previous} teams kept their manager from ${f.previousSeason}`,
            detail: `${f.previous - f.returned} ${f.previous - f.returned === 1 ? 'manager is' : 'managers are'} no longer in the league.`,
            next: 'Get a yes from everyone before next season.',
          },
  },
  es: {
    quiet: (f) => {
      const when = weekRange(f.fromWeek, f.toWeek, 'la semana', 'las semanas')
      return f.quiet === 0
        ? { title: 'Todos los equipos en juego siguen activos', detail: `Los ${f.teams} equipos hicieron un reclamo, un alta o un intercambio en ${when}.`, next: '' }
        : {
            title: f.quiet === 1 ? `1 de ${f.teams} equipos dejó de moverse` : `${f.quiet} de ${f.teams} equipos dejaron de moverse`,
            detail: `Sin reclamos, altas ni intercambios en ${when}.`,
            next: 'Pregúntales ya si siguen la próxima temporada.',
          }
    },
    open_teams: (f) => ({
      title: f.open === 1 ? '1 equipo no tiene mánager' : `${f.open} equipos no tienen mánager`,
      detail: `De ${f.teams} equipos en la liga.`,
      next: 'Busca reemplazos antes de fijar la fecha del draft.',
    }),
    lineups: (f) => {
      const when = weekRange(f.fromWeek, f.toWeek, 'la semana', 'las semanas')
      return f.shortTeams === 0
        ? { title: 'Nadie dejó un puesto de titular vacío', detail: `Las ${f.lineups} alineaciones estuvieron completas en ${when}.`, next: '' }
        : {
            title:
              f.shortTeams === 1
                ? `1 de ${f.teams} equipos dejó un puesto de titular vacío`
                : `${f.shortTeams} de ${f.teams} equipos dejaron un puesto de titular vacío`,
            detail: f.shortLineups === 1 ? `1 alineación incompleta en ${when}.` : `${f.shortLineups} alineaciones incompletas en ${when}.`,
            next: 'Manda un recordatorio antes del partido.',
          }
    },
    trades: (f) => ({
      title:
        f.trades === 0
          ? 'Ningún intercambio en toda la temporada'
          : f.tradingTeams === 1
            ? `1 de ${f.teams} equipos hizo un intercambio`
            : `${f.tradingTeams} de ${f.teams} equipos hicieron un intercambio`,
      detail: f.trades === 0 ? `Ninguno de los ${f.teams} equipos cerró un trato.` : `${f.trades} ${f.trades === 1 ? 'intercambio' : 'intercambios'} esta temporada.`,
      next: 'Pregunta a la liga qué los animaría a negociar.',
    }),
    returning: (f) => {
      const lost = f.previous - f.returned
      return lost === 0
        ? { title: `Todos volvieron de ${f.previousSeason}`, detail: `Los ${f.previous} equipos conservan a su mánager.`, next: '' }
        : {
            title: `${f.returned} de ${f.previous} equipos conservan a su mánager de ${f.previousSeason}`,
            detail: lost === 1 ? '1 mánager ya no está en la liga.' : `${lost} mánagers ya no están en la liga.`,
            next: 'Consigue el sí de todos antes de la próxima temporada.',
          }
    },
  },
}

export function findingCopy(finding: Finding, lang: Lang): FindingCopy {
  // One cast: the map is keyed by the same `key` it is read with.
  const words = (FINDINGS[lang][finding.key] as (f: Finding) => { title: string; detail: string; next: string })(finding)
  return { title: words.title, detail: words.detail, next: finding.level === 'good' ? null : words.next || null }
}

const CHECK_NAMES: Record<Lang, Record<MissingCheck['key'], string>> = {
  en: { quiet: 'Quiet teams', lineups: 'Missed lineups', trades: 'Trades', returning: 'Returning managers' },
  es: { quiet: 'Equipos inactivos', lineups: 'Alineaciones incompletas', trades: 'Intercambios', returning: 'Mánagers que vuelven' },
}

const MISSING_REASONS: Record<Lang, Record<MissingCheck['reason'], string>> = {
  en: {
    not_loaded: 'Sleeper didn’t send everything we need. Try again in a few minutes.',
    best_ball: 'This is a best ball league, so there is nothing to set or claim.',
    few_teams: 'Fewer than three teams are still playing.',
    no_lineups: 'Sleeper has no lineups for these weeks.',
    first_season: 'This is the league’s first season on Sleeper.',
    cut_teams: 'Teams cut from this league no longer show a manager, so we can’t tell who came back.',
    trades_off: 'Trading is turned off in this league.',
  },
  es: {
    not_loaded: 'Sleeper no envió todo lo que necesitamos. Inténtalo de nuevo en unos minutos.',
    best_ball: 'Es una liga best ball, así que no hay nada que alinear ni reclamar.',
    few_teams: 'Quedan menos de tres equipos en juego.',
    no_lineups: 'Sleeper no tiene alineaciones de estas semanas.',
    first_season: 'Es la primera temporada de la liga en Sleeper.',
    cut_teams: 'Los equipos eliminados ya no muestran a su mánager, así que no sabemos quién volvió.',
    trades_off: 'Los intercambios están desactivados en esta liga.',
  },
}

export function missingCopy(missing: MissingCheck, lang: Lang): { check: string; reason: string } {
  return { check: CHECK_NAMES[lang][missing.key], reason: MISSING_REASONS[lang][missing.reason] }
}

/** The homepage's sample report, made of the same parts a real one is. Shown under an "Example" tag. */
export const EXAMPLE_REPORT: { level: HealthLevel; findings: Finding[] } = {
  level: 'bad',
  findings: [
    { key: 'quiet', level: 'bad', teams: 12, quiet: 3, fromWeek: 10, toWeek: 14 },
    { key: 'lineups', level: 'watch', teams: 12, shortTeams: 2, shortLineups: 3, lineups: 60, fromWeek: 10, toWeek: 14 },
    { key: 'trades', level: 'good', teams: 12, trades: 9, tradingTeams: 7 },
  ],
}
