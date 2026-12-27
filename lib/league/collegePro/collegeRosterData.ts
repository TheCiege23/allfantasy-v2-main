import type { Prisma } from '@prisma/client'
import { collegePlayerIds } from '@/lib/c2c/campusLineup'
import { addPlayerToRosterData, removePlayerFromRosterData } from '@/lib/waiver-wire/roster-utils'

type Row = Record<string, unknown>
const isRow = (value: unknown): value is Row => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** Keep the legacy reserves and starter slot assignment in sync with the native lineup. */
export function withoutCollegePlayer(data: Prisma.JsonValue, id: string): Prisma.JsonValue {
  const removed = removePlayerFromRosterData(data, id)
  if (!removed || typeof removed !== 'object' || Array.isArray(removed)) return removed as Prisma.JsonValue
  const row = removed as Record<string, unknown>
  const matches = (value: unknown) => typeof value === 'object' && value
    ? String((value as Record<string, unknown>).id ?? (value as Record<string, unknown>).player_id ?? (value as Record<string, unknown>).playerId) === id
    : String(value) === id
  if (data && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.starters)) {
    row.starters = data.starters.map((entry) => matches(entry) ? '0' : entry)
  }
  for (const key of ['reserve', 'taxi', 'devy', 'bench', 'ir']) {
    if (Array.isArray(row[key])) row[key] = row[key].filter((entry) => !matches(entry))
  }
  if (row.lineup_sections && typeof row.lineup_sections === 'object') {
    row.lineup_sections = Object.fromEntries(Object.entries(row.lineup_sections).map(([key, value]) =>
      [key, Array.isArray(value) ? value.filter((entry) => !matches(entry)) : value],
    ))
  }
  for (const key of ['starter_slot_by_id', 'player_metadata']) {
    if (row[key] && typeof row[key] === 'object') {
      row[key] = Object.fromEntries(Object.entries(row[key]).filter(([playerId]) => playerId !== id))
    }
  }
  return row as Prisma.JsonValue
}

/** The roster after a held college player turns pro: his college row out, his pro self on the bench. */
export function withCollegePlayerPromoted(data: Prisma.JsonValue, collegeId: string, proId: string): Prisma.JsonValue {
  return addPlayerToRosterData(withoutCollegePlayer(data, collegeId), proId) as Prisma.JsonValue
}

/** The reverse, for a commissioner undoing it: his pro self out, the college player back in the devy section. */
export function withCollegePlayerRestored(
  data: Prisma.JsonValue,
  proId: string,
  college: { id: string; name: string | null; position: string | null; team: string | null },
): Prisma.JsonValue {
  return withCollegePlayerAdded(withoutCollegePlayer(data, proId), college)
}

const idOf = (entry: unknown): string => (isRow(entry) ? String(entry.id ?? entry.player_id ?? '') : String(entry))

function withCollegePlayerAdded(base: Prisma.JsonValue, college: { id: string }): Prisma.JsonValue {
  if (!isRow(base)) return addPlayerToRosterData(base, college.id) as Prisma.JsonValue
  const has = (list: unknown[]) => list.some((entry) => idOf(entry) === college.id)
  const sections = isRow(base.lineup_sections) ? base.lineup_sections : {}
  const devy = Array.isArray(sections.devy) ? sections.devy : []
  const flat = Array.isArray(base.devy) ? base.devy : []
  const players = Array.isArray(base.players) ? base.players : []
  return {
    ...base,
    players: has(players) ? players : [...players, college.id],
    devy: has(flat) ? flat : [...flat, college.id],
    lineup_sections: { ...sections, devy: has(devy) ? devy : [...devy, college] },
  } as Prisma.JsonValue
}

/**
 * Both rosters after a trade sends this player, when he is one of the sender's college players; null for anyone else.
 * He joins the new team's devy section, where its college lineup finds him, instead of a pro bench spot, and leaves
 * every list of the old team, its campus lineup included.
 */
export function withCollegePlayerTraded(from: unknown, to: unknown, id: string): { from: Prisma.JsonValue; to: Prisma.JsonValue } | null {
  if (!collegePlayerIds(from).has(id)) return null
  const sections = isRow(from) && isRow(from.lineup_sections) ? from.lineup_sections : {}
  const held = (Array.isArray(sections.devy) ? sections.devy : []).find((entry) => idOf(entry) === id)
  return {
    from: withoutCollegePlayer(from as Prisma.JsonValue, id),
    to: withCollegePlayerAdded((to ?? {}) as Prisma.JsonValue, isRow(held) ? { ...held, id } : { id }),
  }
}
