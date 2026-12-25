/**
 * King of the Hill: what league chat is told each week, and when the season's King is crowned.
 *
 * One post per decided week, written from the week's ledger entry, so a retry posts the same words (and
 * the chat's idempotency key means it posts them once).
 *
 * A league chat row is stored once, in English, for the whole league. `kothPostInSpanish` turns one into
 * Spanish for each reader who uses Spanish (lib/league-chat/leaguePostText.ts), which covers the posts already
 * in chat too. It reads back the sentences written here, so a sentence changed above is changed there.
 *
 * Pure, and safe for the browser.
 */
import { kothRoundName } from './homeMessages'
import type { KothLedgerEntry } from './state'
import type { KingOfTheHillRules } from './rules'

export type KothNames = (rosterId: string | null | undefined) => string

/**
 * How the league hands out a released player, which decides the words used for a dethroned King's
 * players: FAAB bids (the format's default), another kind of waiver claim, or no waiver period at all.
 */
export type KothReleaseKind = 'faab' | 'waivers' | 'free_agents'

const pts = (n: number | null | undefined) => (n == null ? '' : (Math.round(n * 100) / 100).toFixed(2).replace(/\.?0+$/, ''))

function label(entry: Pick<KothLedgerEntry, 'phase' | 'week' | 'round' | 'weeks'>, roundName?: string | null): string {
  if (entry.phase === 'playoffs') return roundName?.trim() || (entry.round ? `Playoff round ${entry.round}` : `Week ${entry.week}`)
  return `Week ${entry.week}`
}

function bonusLine(entry: KothLedgerEntry, name: KothNames): string {
  const bonus = entry.bonus
  if (!bonus || bonus.points <= 0) return ''
  // The regular season's last King may not have made the playoffs, and the bracket is not drawn yet when
  // this is written. So the playoff line promises only what is true either way.
  if (bonus.round != null && entry.phase !== 'playoffs') {
    return ` ${name(bonus.rosterId)} takes the crown into the playoffs, with +${pts(bonus.points)} in the first round if it is in the title bracket.`
  }
  const when = bonus.round != null ? 'in the next playoff round' : bonus.weeks.length > 0 ? `in Week ${bonus.weeks[0]}` : ''
  return when ? ` ${name(bonus.rosterId)} scores +${pts(bonus.points)} ${when}.` : ''
}

function dropsLine(entry: KothLedgerEntry, name: KothNames, release: KothReleaseKind): string {
  const drops = entry.drops.filter((d) => d.status !== 'skipped')
  if (drops.length === 0) return ''
  const list = drops.map((d) => `${d.playerName} (${d.position})`).join(', ')
  const old = name(entry.kingBefore)
  if (release === 'free_agents') return ` ${old} loses ${list}. They are free agents now, and anyone can add them, ${old} included.`
  if (release === 'waivers') return ` ${old} loses ${list} to waivers. Anyone can put in a claim, ${old} included.`
  return ` ${old} loses ${list} to waivers. Anyone can bid on them with FAAB, ${old} included.`
}

/** The week's crown post. */
export function kothWeekAnnouncement(
  entry: KothLedgerEntry,
  name: KothNames,
  options: { roundName?: string | null; release?: KothReleaseKind } = {},
): string {
  const release = options.release ?? 'faab'
  const when = label(entry, options.roundName)
  const king = name(entry.kingAfter)
  const old = name(entry.kingBefore)
  switch (entry.outcome) {
    case 'first_crown':
      return `👑 ${when}: ${king} is the first King of the Hill, the week’s highest scorer with ${pts(entry.topScore)}.${entry.tiebreak ? ' A tie for the top score was settled by the season so far.' : ''}${bonusLine(entry, name)}`
    case 'defended': {
      const how =
        entry.reason === 'won_matchup' ? 'won the matchup' :
        entry.reason === 'tied_matchup' ? 'tied the matchup, and a tie keeps the crown' :
        entry.reason === 'top_score' ? `was the highest scorer again with ${pts(entry.kingScore)}` :
        entry.reason === 'tied_top_score' ? 'tied for the top score, and a tie keeps the crown' :
        'had no game to lose'
      return `👑 ${when}: ${king} is still King of the Hill. ${king} ${how}.${bonusLine(entry, name)}`
    }
    case 'dethroned': {
      const how = entry.reason === 'outscored'
        ? `${name(entry.beatenBy)} outscored the King`
        : `${old} lost to ${name(entry.beatenBy)}`
      return `👑 ${when}: the crown changes hands. ${how}, and ${king} is the new King of the Hill as the highest scorer with ${pts(entry.topScore)}.${entry.tiebreak ? ' A tie for the top score was settled by the season so far.' : ''}${dropsLine(entry, name, release)}${bonusLine(entry, name)}`
    }
    case 'vacated':
      return `👑 ${when}: ${old} is out of the title race, so the crown was up for grabs. ${king} is the new King of the Hill, the highest scorer still in it with ${pts(entry.topScore)}.${bonusLine(entry, name)}`
    default:
      return `👑 ${when}: no crown decision this week.`
  }
}

/** The season's last post: the champion is the King of the Hill. */
export function kothChampionAnnouncement(args: { season: number; championName: string; reigns: number; rules: Pick<KingOfTheHillRules, 'baseFormat'> }): string {
  const next = args.rules.baseFormat === 'keeper'
    ? 'Next season starts with keepers, and the crown is up for grabs again in Week 1.'
    : 'Next season starts with a new draft, and the crown is up for grabs again in Week 1.'
  const reigns = args.reigns > 0 ? ` ${args.championName} wore the crown for ${args.reigns} ${args.reigns === 1 ? 'week' : 'weeks'} along the way.` : ''
  return `👑🏆 ${args.championName} wins the ${args.season} championship and is crowned King of the Hill for the season.${reigns} ${next}`
}

const NUM = String.raw`(-?\d+(?:\.\d+)?)`
const TIE = String.raw`( A tie for the top score was settled by the season so far\.)?`
const FIRST = new RegExp(String.raw`^(.+?) is the first King of the Hill, the week’s highest scorer with ${NUM}\.${TIE}(.*)$`)
const DEFENDED = new RegExp(String.raw`^(.+) is still King of the Hill\. \1 (?:(won the matchup)|(tied the matchup, and a tie keeps the crown)|was the highest scorer again with ${NUM}|(tied for the top score, and a tie keeps the crown)|had no game to lose)\.(.*)$`)
const DETHRONED = new RegExp(String.raw`^the crown changes hands\. (?:(.+?) outscored the King|(.+?) lost to (.+?)), and (.+?) is the new King of the Hill as the highest scorer with ${NUM}\.${TIE}(.*)$`)
const VACATED = new RegExp(String.raw`^(.+?) is out of the title race, so the crown was up for grabs\. (.+?) is the new King of the Hill, the highest scorer still in it with ${NUM}\.(.*)$`)
const DROPS = /^ (.+?) loses (.+?)(?: to waivers\. Anyone can (?:(bid on them with FAAB)|put in a claim), \1 included\.|\. They are free agents now, and anyone can add them, \1 included\.)/
const BONUS = new RegExp(String.raw`^ (.+?) (?:takes the crown into the playoffs, with \+${NUM} in the first round if it is in the title bracket|scores \+${NUM} in (?:(the next playoff round)|Week (\d+)))\.$`)
const CHAMPION = /^👑🏆 (.+) wins the (\d+) championship and is crowned King of the Hill for the season\.(?: \1 wore the crown for (\d+) weeks? along the way\.)? Next season starts with (?:(keepers)|a new draft), and the crown is up for grabs again in Week 1\.$/

/** What follows the crown sentence: the players a dethroned King lost, and the King's next bonus. Null when it is anything else. */
function tailInSpanish(tail: string): string | null {
  let rest = tail
  let out = ''
  const drops = DROPS.exec(rest)
  if (drops) {
    const [all, old, list, faab] = drops
    const many = list!.split('), ').length > 1
    const where = all!.includes(' to waivers. ')
      ? `que ${many ? 'pasan' : 'pasa'} a reclamos. Cualquiera puede ${faab ? 'pujar con FAAB' : 'hacer un reclamo'}`
      : `que ${many ? 'quedan' : 'queda'} libre${many ? 's' : ''}. Cualquiera puede agregar${many ? ' a esos jugadores' : ' a ese jugador'}`
    out += ` ${old} pierde a ${list}, ${where}, incluido ${old}.`
    rest = rest.slice(all!.length)
  }
  if (!rest) return out
  const bonus = BONUS.exec(rest)
  if (!bonus) return null
  const [, king, first, points, playoffs, week] = bonus
  if (first) return `${out} ${king} lleva la corona a los playoffs, con +${first} en la primera ronda si está en el cuadro por el título.`
  return `${out} ${king} suma +${points} en ${playoffs ? 'la próxima ronda de playoffs' : `la semana ${week}`}.`
}

function weekInSpanish(text: string): string | null {
  if (text === 'no crown decision this week.') return 'esta semana no se decidió la corona.'
  const tie = (tied: string | undefined) => (tied ? ' Un empate en el mejor puntaje se resolvió con lo que va de temporada.' : '')
  const ends = (head: string, tail: string) => {
    const rest = tailInSpanish(tail)
    return rest == null ? null : `${head}${rest}`
  }
  let m = FIRST.exec(text)
  if (m) return ends(`${m[1]} es el primer Rey de la colina, con el mejor puntaje de la semana: ${m[2]}.${tie(m[3])}`, m[4]!)
  m = DEFENDED.exec(text)
  if (m) {
    const how = m[2] ? 'Ganó su enfrentamiento'
      : m[3] ? 'Empató su enfrentamiento, y un empate conserva la corona'
      : m[4] ? `Volvió a lograr el mejor puntaje, con ${m[4]}`
      : m[5] ? 'Empató en el mejor puntaje, y un empate conserva la corona'
      : 'No tenía partido que perder'
    return ends(`${m[1]} sigue siendo el Rey de la colina. ${how}.`, m[6]!)
  }
  m = DETHRONED.exec(text)
  if (m) {
    const how = m[1] ? `${m[1]} superó al Rey` : `${m[2]} perdió contra ${m[3]}`
    return ends(`la corona cambia de manos. ${how}, y ${m[4]} es el nuevo Rey de la colina, con el mejor puntaje: ${m[5]}.${tie(m[6])}`, m[7]!)
  }
  m = VACATED.exec(text)
  if (m) return ends(`${m[1]} ya no lucha por el título, así que la corona quedó libre. ${m[2]} es el nuevo Rey de la colina, con el mejor puntaje de los que siguen en la lucha: ${m[3]}.`, m[4]!)
  return null
}

/** A crown or champion post in Spanish, or null when it no longer reads the way the app wrote it. */
export function kothPostInSpanish(body: string): string | null {
  const champion = CHAMPION.exec(body)
  if (champion) {
    const [, name, season, weeks, keepers] = champion
    const reigns = weeks ? ` Llevó la corona ${weeks} ${weeks === '1' ? 'semana' : 'semanas'} en el camino.` : ''
    return `👑🏆 ${name} gana el campeonato de ${season} y es el Rey de la colina de la temporada.${reigns} La próxima temporada empieza con ${keepers ? 'keepers' : 'un draft nuevo'}, y la corona vuelve a estar libre en la semana 1.`
  }
  const post = /^👑 (.+?): (.+)$/.exec(body)
  const text = post && weekInSpanish(post[2]!)
  if (!text) return null
  const week = /^Week (\d+)$/.exec(post[1]!)
  return `👑 ${week ? `Semana ${week[1]}` : kothRoundName(post[1]!, 'es')}: ${text}`
}

export const kothWeekChatKey = (leagueId: string, season: number, week: number) => `koth-crown:${leagueId}:${season}:w${week}`
export const kothChampionChatKey = (leagueId: string, season: number) => `koth-champion:${leagueId}:${season}`
