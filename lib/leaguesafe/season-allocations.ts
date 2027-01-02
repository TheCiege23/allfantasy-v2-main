import { validSeason } from "@/lib/dues/duesTracker"
import { deriveLeagueSafeDues, type DuesEntryAmount } from "./dues-ledger"
import { payerDuesCents } from "./matching"

type Split = { season: number; amountCents: number }
type Receipt = DuesEntryAmount & { id: string; notes: string | null; occurredAt: Date }
type Member = { duesAmountCents: number | null; ledgerEntries: Receipt[] }
type Connection = { duesAmountCents: number; dueAt: Date | null }
type Rate = { amountCents: number; dueAt: string | null }
type Collection = { season?: number; rates: Record<string, Rate> }

export function collection(settings: Record<string, unknown>): Collection {
  const data = settings.leagueSafeCollection as Partial<Collection> | null
  return { season: validSeason(data?.season) ? data.season : undefined, rates: data?.rates ?? {} }
}

export function validateSplits(input: unknown, cents: number): Split[] | null {
  if (!Array.isArray(input) || input.length < 1 || input.length > 100) return null
  const result: Split[] = []
  let remaining = cents
  for (const row of input) {
    if (!validSeason(row?.season) || result.some((s) => s.season === row.season) ||
        !Number.isSafeInteger(row.amountCents) || row.amountCents <= 0 || row.amountCents > remaining) return null
    remaining -= row.amountCents
    result.push({ season: row.season, amountCents: row.amountCents })
  }
  return remaining === 0 ? result.sort((a, b) => a.season - b.season) : null
}

// Keep the original signed email and ledger magnitude immutable. Store only the
// commissioner-editable distribution in the ledger's nullable notes field.
const tag = "af-dues-v1:"
export function allocationNotes(splits: Split[], actor?: string, previous?: string | null) {
  const note = previous && !previous.startsWith(tag) ? previous : previous?.startsWith(tag) ? readNote(previous)?.note : undefined
  return tag + JSON.stringify({ splits, actor, note })
}
function readNote(notes?: string | null) {
  if (!notes?.startsWith(tag)) return null
  try { return JSON.parse(notes.slice(tag.length)) as { splits: unknown; note?: string } } catch { return null }
}

export function memberBalances(member: Member, connection: Connection, covered: number, season: number, policy: Collection, now: Date) {
  const bySeason = new Map<number, DuesEntryAmount[]>([[season, []]])
  if (policy.season) bySeason.set(policy.season, [])
  const receipts = member.ledgerEntries.map((row) => {
    // Legacy receipts have no trustworthy season. Surface them for assignment.
    const splits = validateSplits(readNote(row.notes)?.splits, row.amountCents) ?? []
    for (const split of splits) {
      const entries = bySeason.get(split.season) ?? []
      entries.push({ type: row.type, amountCents: split.amountCents })
      bySeason.set(split.season, entries)
    }
    return { id: row.id, type: row.type, amountCents: row.amountCents, occurredAt: row.occurredAt, splits }
  })
  const balances = [...bySeason].sort(([a], [b]) => a - b).map(([year, entries]) => {
    const rate = policy.rates[year]
    const base = rate?.amountCents ?? connection.duesAmountCents
    const dueAt = rate ? rate.dueAt ? new Date(rate.dueAt) : null : year === (policy.season ?? season) ? connection.dueAt : null
    const duesAmountCents = payerDuesCents({ baseDuesCents: base, memberOverrideCents: member.duesAmountCents, teamsCovered: covered })
    return { season: year, ...deriveLeagueSafeDues({ duesAmountCents, entries, dueAt, asOf: now }) }
  })
  return { balances, receipts, current: balances.find((b) => b.season === season)! }
}
