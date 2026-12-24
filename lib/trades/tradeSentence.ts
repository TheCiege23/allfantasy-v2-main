/**
 * "Harbor Kings offer Theo Lindqvist and their 2027 1st for your Marcus Vale."
 *
 * ONE writer for the sentence that says what a trade is, in English and Spanish, for any number of teams.
 * Every trade screen prints this instead of composing its own, so an offer reads the same in the popup, the
 * builder, the inbox and the league page. Pure: no React, no database.
 *
 * It returns PARTS, not a string, because the screens print the asset names in the accent colour.
 * `tradeSentenceText` joins them for a title, an aria-label or a notice.
 */

import { isCollegePick } from './rosterGroups'

export type SentenceAsset =
  | { kind: 'player'; name: string }
  | {
      kind: 'pick'
      season?: number | null
      round?: number | null
      /** The team whose pick it was, when it is NOT the sender's own. */
      originalTeam?: string | null
      /** True when the sender is known to be trading their own pick. Unknown stays "a 2027 1st". */
      own?: boolean
      college?: boolean
      /** Printed as is when the round is not known. */
      label?: string | null
    }
  | { kind: 'faab'; amount: number }

export type SentenceTeam = { id: string; name: string; isViewer?: boolean }
export type SentenceMove = { from: string; to: string; asset: SentenceAsset }
export type SentencePart = { text: string; asset?: true }

export type TradeSentenceInput = {
  /** In deal order; only teams that appear in `moves` are talked about. */
  teams: SentenceTeam[]
  moves: SentenceMove[]
  /** Who made the offer. Absent: the viewer when they are in the deal, else the first team. */
  proposerId?: string | null
  /** A trade that already happened: "sent", not "offers". */
  done?: boolean
  language?: string | null
}

/** Past this many assets in one list, the sentence names the first few and counts the rest. */
const MAX_NAMED = 5

function ordinalEn(n: number): string {
  const v = n % 100
  if (v >= 11 && v <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

/** "Harbor Kings’", "Night Shift’s". */
export function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}’` : `${name}’s`
}

/**
 * Team names that read as a plural take "offer": "Harbor Kings offer", but "Night Shift offers" and
 * "Chris offers". Only a name of two or more words ending in a plain plural s counts, and never one that
 * starts with "Team" ("Team Rogers offers").
 */
export function teamTakesPluralVerb(name: string): boolean {
  const words = name.trim().split(/\s+/)
  if (words.length < 2 || /^team$/i.test(words[0]!)) return false
  const last = words[words.length - 1]!.toLowerCase()
  return /[a-z]s$/.test(last) && !/(ss|is|us)$/.test(last)
}

type Owner = 'viewer' | 'third'

/** Picks and money after players, money last: "Cole Barrett, a 2027 1st and $12 FAAB". */
function inOrder(assets: readonly SentenceAsset[]): SentenceAsset[] {
  const rank = { player: 0, pick: 1, faab: 2 } as const
  return [...assets].sort((a, b) => rank[a.kind] - rank[b.kind])
}

/** `bare`: the list follows a possessive ("your …", "Harbor Kings’ …"), so a pick takes no article. */
function assetEn(a: SentenceAsset, owner: Owner, bare: boolean): string {
  if (a.kind === 'player') return a.name
  if (a.kind === 'faab') return `$${a.amount.toLocaleString('en-US')} FAAB`
  if (a.round == null) return a.label?.trim() || (bare ? 'draft pick' : 'a draft pick')
  const core = [a.season ?? null, a.college ? 'college' : null, ordinalEn(a.round)].filter(Boolean).join(' ')
    + (a.season ? '' : '-round pick')
  if (a.originalTeam) return `${bare ? '' : 'a '}${core} (${possessive(a.originalTeam)} pick)`
  if (bare) return core
  return a.own ? `${owner === 'viewer' ? 'your' : 'their'} ${core}` : `a ${core}`
}

function assetEs(a: SentenceAsset, owner: Owner): string {
  if (a.kind === 'player') return a.name
  if (a.kind === 'faab') return `$${a.amount.toLocaleString('en-US')} de FAAB`
  if (a.round == null) return a.label?.trim() || 'una selección'
  const core = `selección${a.college ? ' universitaria' : ''} de ${a.round}.ª ronda${a.season ? ` de ${a.season}` : ''}`
  if (a.originalTeam) return `una ${core} (de ${a.originalTeam})`
  return a.own ? `${owner === 'viewer' ? 'tu' : 'su'} ${core}` : `una ${core}`
}

function list(assets: readonly SentenceAsset[], es: boolean, owner: Owner, bare = false): SentencePart[] {
  const sorted = inOrder(assets)
  const named = sorted.length > MAX_NAMED ? sorted.slice(0, MAX_NAMED - 1) : sorted
  const rest = sorted.length - named.length
  const words = named.map((a) => (es ? assetEs(a, owner) : assetEn(a, owner, bare)))
  const and = es ? ' y ' : ' and '
  const out: SentencePart[] = []
  words.forEach((w, i) => {
    if (i > 0) out.push({ text: i === words.length - 1 && rest === 0 ? and : ', ' })
    out.push({ text: w, asset: true })
  })
  if (rest > 0) out.push({ text: and }, { text: es ? `${rest} más` : `${rest} more`, asset: true })
  return out
}

/** Lists for several teams in a row: "A to X, B to Y and C to Z". */
function joinGroups(groups: SentencePart[][], es: boolean): SentencePart[] {
  const out: SentencePart[] = []
  groups.forEach((g, i) => {
    if (i > 0) out.push({ text: i === groups.length - 1 ? (es ? ' y ' : ' and ') : ', ' })
    out.push(...g)
  })
  return out
}

function twoTeams(a: SentenceTeam, b: SentenceTeam, give: SentenceAsset[], get: SentenceAsset[], done: boolean, es: boolean): SentencePart[] {
  const aOwner: Owner = a.isViewer ? 'viewer' : 'third'
  const bOwner: Owner = b.isViewer ? 'viewer' : 'third'
  const p = (text: string): SentencePart => ({ text })
  if (es) {
    const verb = done ? (a.isViewer ? 'Enviaste' : 'envió') : a.isViewer ? 'Ofreces' : 'ofrece'
    const lead = a.isViewer ? `${verb} a ${b.name} ` : b.isViewer ? `${a.name} te ${verb} ` : `${a.name} ${verb} a ${b.name} `
    if (give.length === 0) {
      const ask = done
        ? a.isViewer ? `Recibiste de ${b.name} ` : b.isViewer ? `${a.name} recibió de ti ` : `${a.name} recibió de ${b.name} `
        : a.isViewer ? `Pides a ${b.name} ` : b.isViewer ? `${a.name} te pide ` : `${a.name} pide a ${b.name} `
      return [p(ask), ...list(get, true, bOwner), p(done ? ' sin dar nada a cambio.' : ' sin ofrecer nada a cambio.')]
    }
    if (get.length === 0) return [p(lead), ...list(give, true, aOwner), p(' sin recibir nada a cambio.')]
    return [p(lead), ...list(give, true, aOwner), p(' a cambio de '), ...list(get, true, bOwner), p('.')]
  }
  const plural = a.isViewer || teamTakesPluralVerb(a.name)
  const who = a.isViewer ? 'You' : a.name
  const whose = b.isViewer ? 'your ' : `${possessive(b.name)} `
  if (give.length === 0) {
    return done
      ? [p(`${who} got ${whose}`), ...list(get, false, bOwner, true), p(' for nothing in return.')]
      : [p(`${who} ${plural ? 'ask' : 'asks'} for ${whose}`), ...list(get, false, bOwner, true), p(` and ${plural ? 'offer' : 'offers'} nothing back.`)]
  }
  const verb = done ? 'traded' : plural ? 'offer' : 'offers'
  if (get.length === 0) {
    const to = b.isViewer ? 'you' : b.name
    return [p(`${who} ${done ? 'sent' : verb} `), ...list(give, false, aOwner), p(` to ${to} for nothing in return.`)]
  }
  return [p(`${who} ${verb} `), ...list(give, false, aOwner), p(` for ${whose}`), ...list(get, false, bOwner, true), p('.')]
}

function manyTeams(teams: SentenceTeam[], moves: SentenceMove[], lead: SentenceTeam, done: boolean, es: boolean): SentencePart[][] {
  const p = (text: string): SentencePart => ({ text })
  const nameOf = new Map(teams.map((t) => [t.id, t]))
  const group = (rows: SentenceMove[], key: 'from' | 'to') => {
    const by = new Map<string, SentenceAsset[]>()
    for (const row of rows) by.set(row[key], [...(by.get(row[key]) ?? []), row.asset])
    return [...by]
  }
  const label = (id: string) => nameOf.get(id)?.name ?? ''
  const owner: Owner = lead.isViewer ? 'viewer' : 'third'
  const sends = group(moves.filter((m) => m.from === lead.id), 'to')
    .map(([to, assets]) => [...list(assets, es, owner), p(es ? ` a ${label(to)}` : ` to ${label(to)}`)])
  // A pick someone else sends reads "a 2027 1st from Night Shift", never "their 2027 1st from Night Shift".
  const plain = (assets: SentenceAsset[]) => assets.map((a) => (a.kind === 'pick' ? { ...a, own: false } : a))
  const receipts = (id: string, skipLead: boolean) =>
    group(moves.filter((m) => m.to === id && !(skipLead && m.from === lead.id)), 'from')
      .map(([from, assets]) => [...list(plain(assets), es, 'third'), p(es ? ` de ${label(from)}` : ` from ${label(from)}`)])
  const gets = receipts(lead.id, false)

  const out: SentencePart[][] = []
  if (es) {
    const send = lead.isViewer ? (done ? 'Enviaste ' : 'Envías ') : `${lead.name} ${done ? 'envió' : 'envía'} `
    const get = lead.isViewer ? (done ? 'recibiste ' : 'recibes ') : done ? 'recibió ' : 'recibe '
    const first: SentencePart[] = []
    if (sends.length) first.push(p(send), ...joinGroups(sends, true))
    if (gets.length) first.push(p(sends.length ? ` y ${get}` : lead.isViewer ? get.charAt(0).toUpperCase() + get.slice(1) : `${lead.name} ${get}`), ...joinGroups(gets, true))
    if (first.length) out.push([...first, p('.')])
  } else {
    const plural = lead.isViewer || teamTakesPluralVerb(lead.name)
    const who = lead.isViewer ? 'You' : lead.name
    const first: SentencePart[] = []
    if (sends.length) first.push(p(`${who} ${done ? 'sent' : plural ? 'send' : 'sends'} `), ...joinGroups(sends, false))
    if (gets.length) first.push(p(`${sends.length ? ' and' : who} ${done ? 'got' : plural ? 'get' : 'gets'} `), ...joinGroups(gets, false))
    if (first.length) out.push([...first, p('.')])
  }
  // What moves between the other teams. Anything to or from the lead team is already said above.
  for (const team of teams) {
    if (team.id === lead.id) continue
    const rest = receipts(team.id, true)
    if (!rest.length) continue
    const verb = es ? (done ? 'recibió' : 'recibe') : done ? 'got' : teamTakesPluralVerb(team.name) ? 'get' : 'gets'
    out.push([p(`${team.name} ${verb} `), ...joinGroups(rest, es), p('.')])
  }
  return out
}

/** "a el otro equipo" is «al otro equipo», for a team whose name is not known. */
const contract = (parts: SentencePart[]): SentencePart[] =>
  parts.map((part) => (part.asset ? part : { text: part.text.replace(/\ba el otro equipo\b/g, 'al otro equipo').replace(/\bde el otro equipo\b/g, 'del otro equipo') }))

/** "…for your Omar Cooper Jr." already ends with its full stop. */
const oneStop = (parts: SentencePart[]): SentencePart[] =>
  parts.at(-1)?.text === '.' && parts.at(-2)?.text.endsWith('.') ? parts.slice(0, -1) : parts

/** One array of parts per sentence. Empty when nothing moves yet. */
export function tradeSentence(input: TradeSentenceInput): SentencePart[][] {
  const out = writeSentences(input).map(oneStop)
  return input.language === 'es' ? out.map(contract) : out
}

function writeSentences(input: TradeSentenceInput): SentencePart[][] {
  const es = input.language === 'es'
  const done = Boolean(input.done)
  const moves = input.moves.filter((m) => m.from !== m.to)
  const inDeal = new Set(moves.flatMap((m) => [m.from, m.to]))
  const teams = input.teams.filter((t) => inDeal.has(t.id))
  if (moves.length === 0 || teams.length < 2) return []
  const viewer = teams.find((t) => t.isViewer)
  const proposer = teams.find((t) => t.id === input.proposerId) ?? viewer ?? teams[0]!
  if (teams.length === 2) {
    const other = teams.find((t) => t.id !== proposer.id)!
    const from = (id: string) => moves.filter((m) => m.from === id).map((m) => m.asset)
    return [twoTeams(proposer, other, from(proposer.id), from(other.id), done, es)]
  }
  return manyTeams(teams, moves, viewer ?? proposer, done, es)
}

/** The sentence as plain text, for a title, an aria-label or a message. */
export function tradeSentenceText(input: TradeSentenceInput): string {
  return tradeSentence(input).map((s) => s.map((part) => part.text).join('')).join(' ')
}

/**
 * A pick the builder holds by its label ("2027 1st (Night Shift)", "2026 Round 1, Pick 4"). A numbered spot stays
 * as the label says it: "Round 1, Pick 4" tells the reader more than "1st".
 */
export function sentencePick(pick: { label: string; season?: number | null; round?: number | null; fromTeam?: string | null }): SentenceAsset {
  const label = pick.label.trim()
  if (/\bpick\s*\d+/i.test(label)) return { kind: 'pick', round: null, label }
  const read = /^(\d{4})\s+(?:round\s+(\d{1,2})|(\d{1,2})(?:st|nd|rd|th))/i.exec(label)
  const named = /\(([^()]+)\)\s*$/.exec(label)?.[1] ?? null
  const originalTeam = pick.fromTeam ?? named
  return {
    kind: 'pick',
    season: pick.season ?? (read ? Number(read[1]) : null),
    round: pick.round ?? (read ? Number(read[2] ?? read[3]) : null),
    originalTeam,
    own: !originalTeam,
    college: isCollegePick({ label }),
    label,
  }
}

/** A team in a trade as the cards carry it: what it sends (`assets`) and what comes back (`received`). */
export type CardSide = {
  rosterId: string
  name: string
  isViewer?: boolean
  assets: ReadonlyArray<CardAsset & { id: string }>
  received?: ReadonlyArray<{ id: string }>
}

/** Teams and moves for the sentence, from a card's sides. An asset went to the side whose `received` holds it. */
export function sentenceFromSides(sides: readonly CardSide[]): { teams: SentenceTeam[]; moves: SentenceMove[] } {
  const nameOf = (id: string) => sides.find((s) => s.rosterId === id)?.name
  return {
    teams: sides.map((s) => ({ id: s.rosterId, name: s.name, ...(s.isViewer ? { isViewer: true } : {}) })),
    moves: sides.flatMap((s) => s.assets.flatMap((asset) => {
      const to = sides.find((x) => x.rosterId !== s.rosterId && x.received?.some((r) => r.id === asset.id))?.rosterId
        ?? (sides.length === 2 ? sides.find((x) => x.rosterId !== s.rosterId)?.rosterId : undefined)
      return to ? [{ from: s.rosterId, to, asset: sentenceAssetFromCard(asset, s.rosterId, nameOf) }] : []
    })),
  }
}

/** What a trade card already holds for one asset (`LeagueTradeAsset`), as much of it as the sentence needs. */
export type CardAsset = {
  label: string
  sublabel?: string | null
  pick?: { season: number | null; round: number; originalRosterId: string | null; fromRosterId: string | null } | null
  faabAmount?: number | null
}

/** A card's asset as the sentence reads it. `nameOf` names the team a traded pick first belonged to. */
export function sentenceAssetFromCard(
  asset: CardAsset,
  senderId: string,
  nameOf: (rosterId: string) => string | null | undefined,
): SentenceAsset {
  if (asset.faabAmount) return { kind: 'faab', amount: asset.faabAmount }
  // A platform's row carries the money only in its label.
  const faab = /^\$\s*([\d,]+)(?:\.\d+)?(?:\s*FAAB)?$/i.exec(asset.label.trim())
  if (faab) return { kind: 'faab', amount: Number(faab[1]!.replace(/,/g, '')) }
  if (asset.pick) {
    const origin = asset.pick.originalRosterId
    return {
      kind: 'pick',
      season: asset.pick.season,
      round: asset.pick.round,
      own: origin === senderId,
      originalTeam: origin && origin !== senderId ? nameOf(origin) ?? null : null,
      college: isCollegePick({ label: `${asset.label} ${asset.sublabel ?? ''}` }),
      label: asset.label,
    }
  }
  return { kind: 'player', name: asset.label }
}
