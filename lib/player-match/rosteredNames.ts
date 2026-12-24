import { givenNameNicknameOf, normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { normalizePlayerName } from '@/lib/team-abbrev'

/**
 * Keeping a rostered player nobody can look up by id off a list of who is free, by his name.
 *
 * ⚠ A NAME HERE ONLY EVER HIDES. A namesake who really is free is hidden too, which is the safe direction for a list
 * of who is available; offering somebody's rostered player is not. Pure, so a test needs no database.
 */

/**
 * Every key one name can meet under: `normalizeMatchName` of it as written, and of it folded through
 * `normalizePlayerName` first (the paste id's normalizer, which drops a non-ASCII letter). Two existing
 * normalizers composed — not a third.
 */
export function nameKeys(name: string): string[] {
  const raw = String(name ?? '').trim()
  if (!raw) return []
  return [...new Set([normalizeMatchName(raw), normalizeMatchName(normalizePlayerName(raw))])].filter(Boolean)
}

/** Given name and the rest, for the nickname pass. Null for a one-word key. */
function splitKey(key: string): { given: string; surname: string } | null {
  const words = key.split(' ')
  return words.length >= 2 ? { given: words[0]!, surname: words.slice(1).join(' ') } : null
}

/**
 * Is this name one of `people`? By any shared key, then by a given-name nickname on the same surname ("Mitch" /
 * "Mitchell"). `agrees` can un-match one of them on other evidence.
 */
export function nameAmong<P extends { keys: Iterable<string> }>(
  people: readonly P[],
): (name: string | null | undefined, agrees?: (person: P) => boolean) => boolean {
  const byKey = new Map<string, P[]>()
  const bySurname = new Map<string, Array<{ given: string; person: P }>>()
  for (const person of people) {
    for (const key of person.keys) {
      byKey.set(key, [...(byKey.get(key) ?? []), person])
      const split = splitKey(key)
      if (split) bySurname.set(split.surname, [...(bySurname.get(split.surname) ?? []), { given: split.given, person }])
    }
  }
  return (name, agrees = () => true) =>
    nameKeys(name ?? '').some((key) => {
      if ((byKey.get(key) ?? []).some(agrees)) return true
      const split = splitKey(key)
      return split != null && (bySurname.get(split.surname) ?? []).some((c) => givenNameNicknameOf(c.given, split.given) && agrees(c.person))
    })
}

/** `player_metadata` across a league's rosters: id → the name, position and club the import stored. */
export function rosterMetadataById(playerDatas: readonly unknown[]): Map<string, { name: string; position: string; team: string }> {
  const out = new Map<string, { name: string; position: string; team: string }>()
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  for (const pd of playerDatas) {
    const meta = pd && typeof pd === 'object' ? (pd as Record<string, unknown>).player_metadata : null
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) continue
    for (const [id, row] of Object.entries(meta as Record<string, unknown>)) {
      if (out.has(id) || !row || typeof row !== 'object') continue
      const r = row as Record<string, unknown>
      const name = text(r.name)
      // A stored "name" that is only the id (a bare number) is no name at all.
      out.set(id, { name: name === id ? '' : name, position: text(r.position), team: text(r.team) })
    }
  }
  return out
}
