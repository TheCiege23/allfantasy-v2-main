/**
 * Chimmy's trade posts in Spanish. PURE and client-safe.
 *
 * A league chat row is stored once, in English, for the whole league, so each Spanish reader's copy is
 * made from the stored sentence (`leaguePostText`). Every sentence matched here is one the app wrote:
 * `gradedTradeTakeText` (tradeCardGradeView.ts), `buildChimmyTradeTake` (chimmyTradeTake.ts) and the
 * plain "A traded X to B for Y" of chimmyTradeMoment.ts / tradeChatCards.ts. The two managers come from
 * the card on the same row, never guessed from the sentence. Anything that no longer reads the way the
 * app wrote it is null, and the reader sees the English.
 */
import { tradeCardMessages } from '@/lib/core-app/messages/chatActivity'
import { gradeMomentToSpanish } from '@/lib/decision-os/trade/gradeMoment'

const ES = { ...tradeCardMessages.en, ...tradeCardMessages.es }

/** What the writer puts where a name is unknown. A person's own name is never touched. */
const STAND_INS: Record<string, string> = {
  'their trade partner': ES.theirPartner,
  'A league mate': 'Un compañero de liga',
  'A manager': 'Un mánager',
}

export function tradePartyName(name: string, language: string | null | undefined): string {
  return language === 'es' ? (STAND_INS[name] ?? name) : name
}

/** The same, at the start of a sentence. Only a stand-in is capitalised: "jordan" is how jordan writes it. */
function openingName(name: string): string {
  const word = STAND_INS[name]
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : name
}

type Names = { a: string; b: string }

/** The closing line. `loser` is the side it talks to; null for an even trade. */
function closerInSpanish(closer: string, loser: string | null): string | null {
  if (closer === 'Fair deal. Now go win with it.') return 'Trato justo. Ahora a ganar con él.'
  if (closer === 'Nobody got fleeced. Rare, and respected.') return 'Nadie salió desplumado. Raro, y se respeta.'
  if (closer === 'Clean trade. Let the games settle it.') return 'Intercambio limpio. Que lo decidan los partidos.'
  if (!loser || !closer.startsWith(loser)) return null
  const who = openingName(loser)
  switch (closer.slice(loser.length)) {
    case ', the market says you paid up. Make it count.':
      return `${who}, el mercado dice que pagaste de más. Haz que valga la pena.`
    case " is betting on fit over math. We'll see.":
      return `${who} apuesta por el encaje antes que por los números. Ya veremos.`
    case " is betting on fit over the grade. We'll see.":
      return `${who} apuesta por el encaje antes que por la calificación. Ya veremos.`
    case ', this one had better win you a week.':
      return `${who}, más vale que este te gane una semana.`
    case ', make it count.':
      return `${who}, haz que valga la pena.`
    default:
      return null
  }
}

function basisInSpanish(basis: string): string | null {
  if (basis === tradeCardMessages.en.basisProposed) return ES.basisProposed
  const values = "on this league's values "
  const moment = basis.startsWith(values) ? gradeMomentToSpanish(basis.slice(values.length)) : null
  return moment && ES.basisValues(moment)
}

/** The text after `head`, or null when it does not start with it. */
const after = (text: string, head: string) => (text.startsWith(head) ? text.slice(head.length) : null)

function gradedInSpanish(body: string, { a, b }: Names): string | null {
  const rest = after(body, `League grade: ${a} `)
  const letters = rest && /^([A-F]), /.exec(rest)
  const partner = letters && after(rest.slice(letters[0].length), `${b} `)
  const theirs = partner && /^([A-F]) — /.exec(partner)
  if (!letters || !theirs) return null
  const verdict = partner.slice(theirs[0].length)
  const head = `Calificación de la liga: ${tradePartyName(a, 'es')} ${letters[1]}, ${tradePartyName(b, 'es')} ${theirs[1]}.`

  const finish = (said: string, tail: string, loser: string | null): string | null => {
    // The basis can hold no ". ": it is a fixed phrase, a date or a date in brackets.
    const cut = tail.indexOf('. ')
    if (cut < 0) return null
    const basis = basisInSpanish(tail.slice(0, cut))
    const closer = closerInSpanish(tail.slice(cut + 2), loser)
    return basis && closer && `${head} ${said}, ${basis}. ${closer}`
  }
  const even = after(verdict, 'even, ')
  if (even) return finish('Quedó parejo', even, null)
  for (const [ahead, behind] of [[a, b], [b, a]] as const) {
    const tail = after(verdict, `${ahead} comes out ahead, `)
    if (tail) return finish(`${openingName(ahead)} sale ganando`, tail, behind)
  }
  return null
}

const NUM = String.raw`([\d,]+)`
const EVEN = new RegExp(String.raw`^ takes in ${NUM} of market value, $`)
const EVEN_B = new RegExp(String.raw`^ takes in ${NUM} \((\d+)% apart\)\. (.+)$`)
const WIN = new RegExp(String.raw`^ (wins this one, and it isn't close|wins this one|gets the edge): ${NUM} of market value coming in, ${NUM} going out \(\+${NUM}\)\. (.+)$`)
const VERBS: Record<string, string> = {
  "wins this one, and it isn't close": 'gana este intercambio, y por mucho',
  'wins this one': 'gana este intercambio',
  'gets the edge': 'saca ventaja',
}

function marketInSpanish(body: string, { a, b }: Names): string | null {
  const even = after(body, `Dead even on paper: ${a}`)
  if (even) {
    const at = even.indexOf(`, ${b} takes in `)
    const first = at < 0 ? null : EVEN.exec(even.slice(0, at + 2))
    const second = at < 0 ? null : EVEN_B.exec(even.slice(at + 2 + b.length))
    const closer = second && closerInSpanish(second[3]!, null)
    if (!first || !second || !closer) return null
    return `Parejo en el papel: ${tradePartyName(a, 'es')} recibe ${first[1]} de valor de mercado y ${tradePartyName(b, 'es')} recibe ${second[1]} (${second[2]}% de diferencia). ${closer}`
  }
  for (const [win, lose] of [[a, b], [b, a]] as const) {
    const m = WIN.exec(after(body, `On paper, ${win}`) ?? '')
    if (!m) continue
    const closer = closerInSpanish(m[5]!, lose)
    if (!closer) continue
    return `En el papel, ${tradePartyName(win, 'es')} ${VERBS[m[1]!]}: recibe ${m[2]} de valor de mercado y entrega ${m[3]} (+${m[4]}). ${closer}`
  }
  return null
}

/** One item of a plain summary that the app named; a player's name is null. */
function itemInSpanish(item: string): string | null {
  if (item === 'nothing') return ES.nothing
  if (item === 'an unknown player') return 'un jugador desconocido'
  if (item === 'a draft pick') return 'una selección de draft'
  if (item === 'a devy pick') return 'una selección devy'
  if (item === 'a special asset') return 'un activo especial'
  const pick = /^a (?:(\d{4}) )?round (\d+) pick$/.exec(item)
  if (pick) return `una selección de ronda ${pick[2]}${pick[1] ? ` de ${pick[1]}` : ''}`
  const count = /^(\d+) picks?$/.exec(item)
  return count ? ES.picks(Number(count[1])) : null
}

function listInSpanish(list: string, named: ReadonlySet<string>): string {
  const word = (item: string) => itemInSpanish(item) ?? item
  const parts = list.split(', ')
  const last = parts.pop()!
  // Only a joining "and" is ours to change: what follows it is a player on the card or a label of ours.
  const and = last.lastIndexOf(' and ')
  const tail = and < 0 ? '' : last.slice(and + 5)
  if (tail && (named.has(tail) || itemInSpanish(tail) || / FAAB$/.test(tail))) {
    return [...parts.map(word), `${word(last.slice(0, and))} y ${word(tail)}`].join(', ')
  }
  const plus = last.lastIndexOf(' + ')
  if (plus > 0 && itemInSpanish(last.slice(plus + 3))) {
    return [...parts.map(word), `${word(last.slice(0, plus))} + ${word(last.slice(plus + 3))}`].join(', ')
  }
  return [...parts, last].map(word).join(', ')
}

function plainInSpanish(body: string, { a, b }: Names, named: ReadonlySet<string>): string | null {
  const rest = after(body, `${a} traded `)
  if (!rest) return null
  const who = tradePartyName(a, 'es')
  const to = ` to ${b} for `
  const at = rest.indexOf(to)
  if (at > 0 && rest.endsWith('.')) {
    return `${who} cambió ${listInSpanish(rest.slice(0, at), named)} con ${tradePartyName(b, 'es')} por ${listInSpanish(rest.slice(at + to.length, -1), named)}.`
  }
  const sides = rest.split(' for ')
  if (sides.length !== 2) return null
  return `${who} cambió ${listInSpanish(sides[0]!, named)} por ${listInSpanish(sides[1]!, named)}`
}

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** Chimmy's trade post in Spanish, or null when it no longer reads the way the app wrote it. */
export function tradePostInSpanish(body: string, tradeCard: unknown): string | null {
  if (!tradeCard || typeof tradeCard !== 'object') return null
  const card = tradeCard as Record<string, unknown>
  const manager = text(card.manager)
  if (!manager) return null
  const names: Names = { a: manager, b: text(card.partner) ?? 'their trade partner' }
  const assets = [card.gave, card.got].flatMap((side) => (Array.isArray(side) ? side : []))
  const named = new Set(assets.flatMap((x) => text((x as Record<string, unknown> | null)?.name) ?? []))
  return gradedInSpanish(body, names) ?? marketInSpanish(body, names) ?? plainInSpanish(body, names, named)
}

/** Where the trade stands, under the card (`announceTradeInLeagueChat`). Both Survivor lines are stored ready-made. */
const NOTES_ES: Record<string, string> = {
  'Accepted. It goes to commissioner review before it processes.': 'Aceptado. Pasa a revisión del comisionado antes de procesarse.',
  'Accepted. Held for commissioner review by the league integrity check.':
    'Aceptado. La revisión de integridad de la liga lo retuvo para que lo revise el comisionado.',
  'Accepted. The league veto window is open before it processes.':
    'Aceptado. El periodo de veto de la liga está abierto antes de procesarse.',
  'Accepted. Held for the commissioner: the Survivor trade check could not run.':
    'Aceptado. Retenido para el comisionado: la revisión de reglas de Survivor no pudo hacerse.',
}

export function tradeCardNoteText(note: string, language: string | null | undefined): string {
  return language === 'es' ? (NOTES_ES[note] ?? note) : note
}

/** FAAB and special assets on the card: "$20 FAAB" reads the same in both languages. */
export function tradeExtraText(label: string, language: string | null | undefined): string {
  return language === 'es' ? (itemInSpanish(label) ?? label) : label
}
