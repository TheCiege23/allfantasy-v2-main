/**
 * ONE PLACE WITH SOMETHING UNREAD IN IT — what the chat bubble's number is made of.
 *
 * Owner report 2026-12-24: "it shows notifications but nothing when I open the chat bubble. it should
 * show me where the 2 notifications are, I shouldnt have to search or figure it out". The bubble said
 * 2, the League tab said 2, and nothing said WHICH league. The count now travels with the list
 * it was counted from, so the two cannot disagree: `total` is the sum of these.
 *
 * Client-safe: a type and pure functions. The server builds the list in unreadPlaces.ts.
 */
export type UnreadPlace = {
  kind: 'league' | 'dm' | 'group' | 'chimmy'
  /** The league id, the thread id, or the Chimmy alert's id. */
  id: string
  /** The league, the person, or the huddle. */
  name: string
  count: number
  /** How many of `count` name you. */
  mentions: number
  /** The newest unread message in one line, already "Sam: see you Sunday" where a sender matters. */
  preview: string | null
  /** `preview` in Spanish, when the words are the app's own. Absent when a person wrote them. */
  previewEs?: string
  /** When that message was sent (ISO). */
  at: string
  /** Chimmy's weekly checks open the lineup or waiver screen they are about. An in-app path. */
  href?: string | null
}

export function unreadPlaceKey(place: Pick<UnreadPlace, 'kind' | 'id'>): string {
  return `${place.kind === 'dm' || place.kind === 'group' ? 'thread' : place.kind}:${place.id}`
}

/** The line this reader sees. */
export function unreadPreview(place: Pick<UnreadPlace, 'preview' | 'previewEs'>, language: string): string | null {
  return (language === 'es' && place.previewEs) || place.preview
}

const KINDS: ReadonlySet<string> = new Set(['league', 'dm', 'group', 'chimmy'])

/** `/api/chat/unread`'s `places`, with anything malformed dropped. Null when the body carries no list. */
export function readUnreadPlaces(body: unknown): UnreadPlace[] | null {
  const raw = (body as { places?: unknown } | null | undefined)?.places
  if (!Array.isArray(raw)) return null
  return raw.flatMap((v): UnreadPlace[] => {
    const p = v as Partial<UnreadPlace> | null
    if (!p || typeof p.kind !== 'string' || !KINDS.has(p.kind)) return []
    if (typeof p.id !== 'string' || !p.id || typeof p.name !== 'string' || !p.name) return []
    if (typeof p.count !== 'number' || !(p.count > 0)) return []
    return [{
      kind: p.kind,
      id: p.id,
      name: p.name,
      count: Math.floor(p.count),
      mentions: typeof p.mentions === 'number' && p.mentions > 0 ? Math.floor(p.mentions) : 0,
      preview: typeof p.preview === 'string' && p.preview ? p.preview : null,
      ...(typeof p.previewEs === 'string' && p.previewEs ? { previewEs: p.previewEs } : {}),
      at: typeof p.at === 'string' ? p.at : '',
      href: inAppPath(p.href),
    }]
  })
}

/** A path on this site, or null: never an address that leaves it. */
export function inAppPath(href: unknown): string | null {
  return typeof href === 'string' && /^\/(?![/\\])/.test(href) ? href : null
}

/** What names you first, then newest. */
export function orderPlaces(places: readonly UnreadPlace[]): UnreadPlace[] {
  return [...places].sort((a, b) => Number(b.mentions > 0) - Number(a.mentions > 0) || b.at.localeCompare(a.at))
}
