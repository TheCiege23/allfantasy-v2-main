/**
 * Which team really made each pick of a Sleeper draft, once managers have left the league.
 *
 * 🛑 SLEEPER RE-SEATS A DRAFT WHEN SOMEONE LEAVES. A slot stays on its team while the person who drafted it still runs
 * that team. Every other slot is dealt out again among the teams left over, and `roster_id` on the picks follows. So the
 * saved board of a Guilly league, where each chopped manager leaves, put nearly every departed team's players under
 * another team: a best ball Guilly league's team 10 opened with Puka Nacua when it had drafted James Cook. A team that a
 * NEW manager took over is dealt out the same way, so this is not only about empty teams.
 *
 * Measured on 60 real leagues, 2026-12-24 (79 drafts): all 1,055 slots whose drafter still runs a team were right, and the
 * rest agreed with their managers' own waiver moves 21 times in 158.
 *
 * THE ANSWER IS IN WEEK 1. The players a slot drafted are on its real team's week 1 roster. Each leftover slot goes to the
 * leftover team that held most of its players, after the draft's own pick trades. Same leagues: 150 of 157 against the
 * moves, and when a known slot was hidden and matched this way, 2,064 of 2,148 right, 7 wrong, the rest left open.
 *
 * 🛑 A DRAFTER WHO STILL RUNS A TEAM MAY NOT RUN THE ONE HE DRAFTED. A commissioner drafted team 5 and later took over
 * team 2; Sleeper moved his slot with him, so his 15 picks were saved under team 2 and team 2's own 15 under nobody (a
 * real best ball Guilly league, 2024, found 2026-12-25). So week 1 also overrules a slot its drafter seems to settle, when
 * nearly all of its players were on one other team (`overruledSlots`).
 *
 * ⚠ A SLOT NOTHING SETTLES GETS NO TEAM. A blank is honest; the re-dealt team is wrong about nine times in ten.
 *
 * Pure. The week 1 read is the caller's (./SleeperHistoricalDraftSyncService.ts).
 */

type Loose = Record<string, unknown>

const record = (value: unknown): Loose => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Loose) : {})

const text = (value: unknown): string | null =>
  typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' && value.trim() ? value.trim() : null

/** Draft slot → team, for each slot whose drafter still runs one team that nobody else in the draft also runs. */
export function settledDraftSlots(draftOrder: unknown, rosters: readonly unknown[]): Map<number, string> {
  const teamsByUser = new Map<string, Set<string>>()
  for (const raw of rosters) {
    const roster = record(raw)
    const team = text(roster.roster_id)
    if (!team) continue
    for (const user of [roster.owner_id, ...(Array.isArray(roster.co_owners) ? roster.co_owners : [])].map(text)) {
      if (user) teamsByUser.set(user, (teamsByUser.get(user) ?? new Set()).add(team))
    }
  }
  const slotsByTeam = new Map<string, number[]>()
  for (const [user, rawSlot] of Object.entries(record(draftOrder))) {
    const teams = teamsByUser.get(user)
    const slot = Number(rawSlot)
    if (teams?.size !== 1 || !Number.isInteger(slot) || slot < 1) continue
    const [team] = teams
    slotsByTeam.set(team!, [...(slotsByTeam.get(team!) ?? []), slot])
  }
  return new Map([...slotsByTeam].flatMap(([team, slots]) => (slots.length === 1 ? [[slots[0]!, team] as const] : [])))
}

/**
 * Two or more teams nobody from the draft still runs: only then can Sleeper have dealt one another's slot. A draft with no
 * order on file says nothing about who left, and is read as Sleeper gives it.
 */
export function draftMayBeReseated(draftOrder: unknown, rosters: readonly unknown[]): boolean {
  return Object.keys(record(draftOrder)).length > 0 && rosters.length - settledDraftSlots(draftOrder, rosters).size >= 2
}

/**
 * Which version of these rules a board was checked with, stored as `archiveDraft.teamsRestored`. Raise it when a change
 * here can put a pick on a different team: boards checked by an older version are then read once more. (Version 1 was
 * stored as `true`; it trusted every drafter who still ran a team.)
 */
export const DRAFT_TEAMS_RULE = 2

/** A stored pick carrying its draft's snapshot (./draftArchiveMetadata.ts), from a finished draft these rules never checked. */
export function storedDraftNeedsTeams(metadata: unknown): boolean {
  const draft = record(record(metadata).archiveDraft)
  return draft.status === 'complete' && draft.teamsRestored !== DRAFT_TEAMS_RULE && Array.isArray(draft.observedSeasonRosters)
    && draftMayBeReseated(draft.draftOrder, draft.observedSeasonRosters)
}

/** Player → the team that held them in the league's first week. Before that week exists, the rosters as they stand. */
export function holdersOfDraftedPlayers(firstWeek: readonly unknown[], rosters: readonly unknown[]): Map<string, string> {
  const held = (rows: readonly unknown[]) => {
    const out = new Map<string, string>()
    for (const row of rows.map(record)) {
      const team = text(row.roster_id)
      if (team && Array.isArray(row.players)) for (const player of row.players) if (typeof player === 'string') out.set(player, team)
    }
    return out
  }
  const week = held(firstWeek)
  return week.size > 0 ? week : held(rosters)
}

/** A contradiction needs this many players: three rookies traded before week 1 prove nothing. */
const CONTRADICTION_FLOOR = 5
/** ...and nearly all of the slot's players on one other team, to overrule a slot whose drafter still runs a team. */
const OVERRULE_SHARE = 0.8

/**
 * The picks with the team that really made them. A pick whose team changes keeps Sleeper's answer as `provider_roster_id`,
 * and one no evidence settles has `roster_id: null` beside it. Picks of settled slots come back untouched, unless week 1
 * overrules the slot.
 */
export function restoreDraftTeams<P>(args: {
  draftOrder: unknown
  rosters: readonly unknown[]
  picks: readonly P[]
  tradedPicks: readonly unknown[]
  heldBy: ReadonlyMap<string, string>
}): P[] {
  const drafted = new Map<number, Array<{ round: number; player: string }>>()
  for (const raw of args.picks) {
    const pick = record(raw)
    const slot = Number(pick.draft_slot)
    if (!Number.isInteger(slot) || slot < 1) continue
    drafted.set(slot, [...(drafted.get(slot) ?? []), { round: Number(pick.round), player: String(pick.player_id ?? '') }])
  }

  const tradedTo = new Map<string, string>()
  for (const raw of args.tradedPicks) {
    const trade = record(raw)
    const [from, to] = [text(trade.roster_id), text(trade.owner_id)]
    if (from && to) tradedTo.set(`${from}:${Number(trade.round)}`, to)
  }
  /** Who picked in this round when the slot belongs to `team`: the team itself, or whoever it traded the pick to. */
  const picker = (team: string, round: number) => tradedTo.get(`${team}:${round}`) ?? team

  /** The share of a slot's players found where they would be if it were `team`'s slot, and how many could be looked up. */
  const fit = (slot: number, team: string) => {
    const known = drafted.get(slot)!.filter((p) => args.heldBy.has(p.player))
    const found = known.filter((p) => args.heldBy.get(p.player) === picker(team, p.round)).length
    return { share: known.length ? found / known.length : 0, known: known.length }
  }

  const everyTeam = args.rosters.flatMap((r) => text(record(r).roster_id) ?? [])
  const settled = settledDraftSlots(args.draftOrder, args.rosters)
  // `overruledSlots`: the drafter runs another team now, so his slot and that team go back with the rest.
  for (const [slot, team] of [...settled]) {
    if (!drafted.has(slot)) continue
    const overruled = everyTeam.some((other) => {
      if (other === team) return false
      const { share, known } = fit(slot, other)
      return share >= OVERRULE_SHARE && known >= CONTRADICTION_FLOOR
    })
    if (overruled) settled.delete(slot)
  }
  const taken = new Set(settled.values())
  const teams = everyTeam.filter((team) => !taken.has(team))

  const slots = [...drafted.keys()].filter((slot) => !settled.has(slot))
  const shares = new Map(slots.map((slot) => [slot, new Map(teams.map((team) => [team, fit(slot, team).share]))]))
  const teamOf = new Map<number, string>()
  for (const slot of slots) {
    const [best] = [...shares.get(slot)!].sort((a, b) => b[1] - a[1])
    if (!best || best[1] <= 0.5) continue
    if (slots.some((other) => other !== slot && shares.get(other)!.get(best[0])! >= best[1])) continue
    teamOf.set(slot, best[0])
  }
  // One slot and one team left over belong to each other, unless the players say otherwise.
  const openSlots = slots.filter((slot) => !teamOf.has(slot))
  const openTeams = teams.filter((team) => ![...teamOf.values()].includes(team))
  if (openSlots.length === 1 && openTeams.length === 1) {
    const { share, known } = fit(openSlots[0]!, openTeams[0]!)
    if (share > 0 || known < CONTRADICTION_FLOOR) teamOf.set(openSlots[0]!, openTeams[0]!)
  }

  return args.picks.map((raw) => {
    const pick = record(raw)
    const slot = Number(pick.draft_slot)
    if (!drafted.has(slot) || settled.has(slot)) return raw
    const team = teamOf.get(slot)
    const roster = team ? picker(team, Number(pick.round)) : null
    return roster === text(pick.roster_id) ? raw : ({ ...pick, roster_id: roster, provider_roster_id: pick.roster_id ?? null } as P)
  })
}
