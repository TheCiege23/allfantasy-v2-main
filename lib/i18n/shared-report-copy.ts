import type { Finding } from '@/lib/league-report/analyze'
import { defineMessages } from './messages'

/**
 * The words on a SHARED League Health report: the one a commissioner sends to the whole league, and the
 * button that sends it.
 *
 * 🛑 EVERY COUNT IS OF WHO DID, NEVER OF WHO DID NOT. The commissioner's own report says "1 of 12 teams has
 * gone quiet" because they can act on it. Read by the league, that line points at one person everybody can
 * name. Here the same number reads "11 of 12 teams are still making moves".
 *
 * The "Needs attention" verdict and the advice are left out too: both are for the commissioner.
 */
export const sharedReportMessages = defineMessages({
  en: {
    kicker: 'League Health report',
    loading: 'Reading the league…',
    loadingNote: 'Counting the season on Sleeper. This can take a few seconds.',
    metaTitle: (league: string) => `${league}: League Health report | AllFantasy`,
    shareTitle: (league: string, season: string) => `How ${league} did in ${season}`,
    fallbackTitle: 'League Health report | AllFantasy',
    fallbackDescription: 'See how a fantasy football league did this season, and claim your team.',
    lead: 'How the league did this season, counted from Sleeper. No manager is named.',
    asOf: (date: string) => `Read on ${date}.`,
    nothing: 'Sleeper doesn’t have enough on this league yet to count anything.',

    claimTitle: 'Is this your league?',
    claimBody: 'Claim your team to get your matchups and lineup alerts on AllFantasy. It’s free, and nothing changes on Sleeper.',
    claimLabel: 'Your Sleeper username',
    claimCta: 'Claim my team',
    claimChecking: 'Checking…',
    notInLeague: (username: string) =>
      `@${username} isn’t in this league on Sleeper. Check the spelling, or use the account you play with here.`,
    ownLeague: 'Run a league? Check yours',

    goneTitle: 'We can’t find that league',
    gone: 'The link may be cut short, or the league is no longer on Sleeper. Ask for the link again.',
    waitTitle: 'This report isn’t ready yet',
    wait: 'Sleeper is slow to answer right now. Try again in a minute.',
    retry: 'Try again',

    shareCta: 'Share with your league',
    shareNote: 'Your league sees counts only. No names, no emails, and none of the advice above.',
    shareText: (league: string) => `Our League Health report: how ${league} did this season.`,
    shareLinkLabel: 'Link to send',
    copy: 'Copy link',
    copied: 'Copied',
    textIt: 'Text it',
    copyFailed: 'Copying didn’t work. Select the link and copy it.',
    preview: 'See what they’ll see',
  },
  es: {
    kicker: 'Informe de Salud de la Liga',
    loading: 'Leyendo la liga…',
    loadingNote: 'Estamos contando la temporada en Sleeper. Puede tardar unos segundos.',
    metaTitle: (league) => `${league}: informe de Salud de la Liga | AllFantasy`,
    shareTitle: (league, season) => `Así le fue a ${league} en ${season}`,
    fallbackTitle: 'Informe de Salud de la Liga | AllFantasy',
    fallbackDescription: 'Mira cómo le fue a una liga de fantasy football esta temporada y reclama tu equipo.',
    lead: 'Cómo le fue a la liga esta temporada, según Sleeper. No nombramos a ningún mánager.',
    asOf: (date) => `Leído el ${date}.`,
    nothing: 'Sleeper todavía no tiene suficientes datos de esta liga para contar nada.',

    claimTitle: '¿Es tu liga?',
    claimBody: 'Reclama tu equipo para recibir tus partidos y alertas de alineación en AllFantasy. Es gratis y nada cambia en Sleeper.',
    claimLabel: 'Tu usuario de Sleeper',
    claimCta: 'Reclamar mi equipo',
    claimChecking: 'Revisando…',
    notInLeague: (username) =>
      `@${username} no está en esta liga en Sleeper. Revisa cómo está escrito o usa la cuenta con la que juegas aquí.`,
    ownLeague: '¿Administras una liga? Revisa la tuya',

    goneTitle: 'No encontramos esa liga',
    gone: 'Puede que el enlace esté incompleto o que la liga ya no esté en Sleeper. Pide el enlace otra vez.',
    waitTitle: 'Este informe todavía no está listo',
    wait: 'Sleeper tarda en responder en este momento. Inténtalo de nuevo en un minuto.',
    retry: 'Intentar de nuevo',

    shareCta: 'Compartir con tu liga',
    shareNote: 'Tu liga solo ve cantidades. Sin nombres, sin correos y sin los consejos de arriba.',
    shareText: (league) => `Nuestro informe de Salud de la Liga: así le fue a ${league} esta temporada.`,
    shareLinkLabel: 'Enlace para enviar',
    copy: 'Copiar enlace',
    copied: 'Copiado',
    textIt: 'Mensaje',
    copyFailed: 'No se pudo copiar. Selecciona el enlace y cópialo.',
    preview: 'Ver lo que ellos verán',
  },
})

export type SharedReportMessages = typeof sharedReportMessages.en
type Lang = 'en' | 'es'

/** One count, said about the teams it is true of. `bar` is how full to draw it, null when there is no share to draw. */
export type SharedCount = { key: Finding['key']; title: string; detail: string | null; bar: number | null }

const inWeeks = (from: number, to: number, lang: Lang) =>
  lang === 'es'
    ? from === to ? `la semana ${from}` : `las semanas ${from}–${to}`
    : from === to ? `week ${from}` : `weeks ${from}–${to}`

const share = (n: number, of: number) => (of > 0 ? n / of : null)

function countFor(f: Finding, lang: Lang, leagueTeams: number): SharedCount {
  const es = lang === 'es'
  // An elimination league counts only the teams it has left, and the others would read "every team" too.
  const partOf = 'teams' in f && f.teams < leagueTeams
  switch (f.key) {
    case 'quiet': {
      const n = f.teams - f.quiet
      const when = inWeeks(f.fromWeek, f.toWeek, lang)
      return {
        key: f.key,
        bar: share(n, f.teams),
        title:
          n === f.teams
            ? partOf
              ? es ? `Los ${n} equipos que siguen en juego están activos` : `All ${n} teams still playing are making moves`
              : es ? 'Todos los equipos siguen activos' : 'Every team is still making moves'
            : partOf
              ? es
                ? `${n} de los ${f.teams} equipos que siguen en juego ${n === 1 ? 'está activo' : 'están activos'}`
                : `${n} of the ${f.teams} teams still playing ${n === 1 ? 'is' : 'are'} making moves`
            : es
              ? `${n} de ${f.teams} equipos ${n === 1 ? 'sigue activo' : 'siguen activos'}`
              : `${n} of ${f.teams} teams ${n === 1 ? 'is' : 'are'} still making moves`,
        detail: es ? `Un reclamo, un alta o un intercambio en ${when}.` : `A claim, pickup or trade in ${when}.`,
      }
    }
    case 'lineups': {
      const n = f.teams - f.shortTeams
      const when = inWeeks(f.fromWeek, f.toWeek, lang)
      return {
        key: f.key,
        bar: share(n, f.teams),
        title:
          n === f.teams
            ? partOf
              ? es ? `Los ${n} equipos que jugaron alinearon completo` : `All ${n} teams that played set a full lineup`
              : es ? 'Todos alinearon su equipo completo' : 'Every team set a full lineup'
            : partOf
              ? es
                ? `${n} de los ${f.teams} equipos que jugaron ${n === 1 ? 'alineó' : 'alinearon'} completo cada semana`
                : `${n} of the ${f.teams} teams that played set a full lineup every week`
            : es
              ? `${n} de ${f.teams} equipos ${n === 1 ? 'alineó' : 'alinearon'} completo cada semana`
              : `${n} of ${f.teams} teams set a full lineup every week`,
        detail: es ? `En ${when}.` : `In ${when}.`,
      }
    }
    case 'trades':
      return {
        key: f.key,
        bar: f.trades === 0 ? null : share(f.tradingTeams, f.teams),
        title:
          f.trades === 0
            ? es ? 'Ningún intercambio esta temporada' : 'No trades this season'
            : es
              ? `${f.tradingTeams} de ${f.teams} equipos ${f.tradingTeams === 1 ? 'hizo' : 'hicieron'} un intercambio`
              : `${f.tradingTeams} of ${f.teams} teams made a trade`,
        detail:
          f.trades === 0
            ? es ? '¿Quién hace el primero?' : 'Who makes the first one?'
            : es
              ? `${f.trades} ${f.trades === 1 ? 'intercambio' : 'intercambios'} esta temporada.`
              : `${f.trades} ${f.trades === 1 ? 'trade' : 'trades'} this season.`,
      }
    case 'returning':
      return {
        key: f.key,
        bar: share(f.returned, f.previous),
        title:
          f.returned === f.previous
            ? es ? `Todos volvieron de ${f.previousSeason}` : `Everyone came back from ${f.previousSeason}`
            : es
              ? `${f.returned} de ${f.previous} mánagers ${f.returned === 1 ? 'volvió' : 'volvieron'} de ${f.previousSeason}`
              : `${f.returned} of ${f.previous} managers came back from ${f.previousSeason}`,
        detail: null,
      }
    case 'open_teams':
      return {
        key: f.key,
        bar: null,
        title: es
          ? f.open === 1 ? 'Hay 1 lugar libre' : `Hay ${f.open} lugares libres`
          : f.open === 1 ? '1 spot is open' : `${f.open} spots are open`,
        detail: es ? '¿Conoces a alguien que quiera entrar? Avísale a tu comisionado.' : 'Know somebody who’d want in? Tell your commissioner.',
      }
  }
}

/** The report's findings as the league reads them: the fullest bar first, an open spot last. */
export function sharedCounts(report: { findings: readonly Finding[]; teams: number }, lang: Lang): SharedCount[] {
  return report.findings.map((f) => countFor(f, lang, report.teams)).sort((a, b) => (b.bar ?? -1) - (a.bar ?? -1))
}
