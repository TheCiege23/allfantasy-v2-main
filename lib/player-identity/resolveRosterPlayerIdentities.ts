import 'server-only'

import { prisma } from '@/lib/prisma'
import { resolveSleeperRosterPlayers } from './resolveSleeperRosterPlayers'
import { crosswalkToSleeperIds } from '@/lib/core-app/rosterIdCrosswalk'
import { lookupProviderIdentityNames } from '@/lib/core-app/providerIdentityNames'
import { resolveNativeRosterPlayers } from './resolveNativeRosterPlayers'
import { queueUnmatchedPlayerIds } from './playerIdReviewQueue'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { resolveNflPlayerRefs } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotPlayerIdResolver'
import { planRosterLabelResolution, type RosterPlayerLabels } from './rosterLabelResolution'
import { readDeclaredRollingInsightsPlayers } from './declaredRollingInsightsPlayers'

export type { RosterPlayerLabel, RosterPlayerLabels } from './rosterLabelResolution'

/**
 * A roster id → who it is, for ANY platform.
 *
 * 🛑 THE ONE RULE THAT WAS ONLY EVER WRITTEN FOR SLEEPER, ON A PATH EVERY LEAGUE USES.
 *
 * `Roster.playerData` stores the PROVIDER's own ids — deliberately, per the schema note on
 * `WeeklyScore.playerId`: resolving at ingestion would silently discard everyone who fails to
 * bridge, so the id is kept and resolution happens at read time. Every read therefore has to know
 * WHICH id space it is holding, and `RosterContextProvider` — the roster Chimmy grounds every
 * answer on — did not. It called `getCanonicalPlayersBySleeperIds` unconditionally, which queries
 * `PlayerProviderIdentity where provider = 'sleeper'`.
 *
 * For a Sleeper league that is right, because the roster id IS the Sleeper id. For every other
 * platform it matches nothing, for the same reason a French dictionary fails on German: the lookup
 * is fine and the input was never in that language.
 *
 * Measured on the user's own Fantrax NCAAF dynasty league (Cream Bowl, 2026-09-18): 39 roster
 * spots, 0 names. The grounding packet did exactly what it should with that — `withResolvedIdentity`
 * in `lib/decision-os/grounding/packet.ts` raised `unresolved_identity` and Chimmy said "the roster
 * is synced but not readable" rather than guessing. The refusal was correct; the input to it was
 * not. The names were one join away the whole time, in the column
 * `lib/player-identity/ingestNcaafFantraxIdentities.ts` fills weekly for CFB.
 *
 * ⚠ SO THE VISIBLE SYMPTOM WAS "THE ASSISTANT IS STUPID", AND NOTHING WAS BROKEN ANYWHERE IT WOULD
 * BE LOOKED FOR. No error, no failed sync, no red test — `/core` renders the same roster with names
 * because `lib/core-app/connectedRoster.ts` already knew about Fantrax. Two readers of one roster
 * disagreed about who was on it, and only one of them was ever shown a name.
 *
 * ── What this returns, and what it refuses to ────────────────────────────────────────────────
 *
 * 🛑 A MISS IS `null`, NEVER THE ID BACK AGAIN. An unresolved id is absent from the map and the
 * caller decides what that means: `/core` paints "Player 06k5m" because a list has to render
 * something, and grounding leaves it null because a model asked to reason about a roster must be
 * able to see the gap. Baking either choice in here would force the other caller to live with it —
 * that is how `name: id` reached production once already (see the note on the inverted test in
 * `__tests__/chimmy-context/providers/RosterContextProvider.test.ts`).
 *
 * ⚠ PARTIAL COVERAGE IS EXPECTED AND STAYS VISIBLE. The first CFB Fantrax writer linked 4,210 of
 * 16,904 Fantrax CFB ids on its first real run — the bottleneck is the NCAAF identity registry, not
 * the matching (`ambiguous: 0` across that run). So a college roster resolves in part, and the part
 * it cannot resolve is reported rather than filled in.
 */

export type RosterPlayerIdentity = {
  name: string | null
  position: string | null
  team: string | null
  /**
   * Provider ids carried through for callers that need a headshot. Populated on the Fantrax path and
   * for a declared Rolling Insights id, where the image lives under a DIFFERENT provider's id than the
   * roster holds.
   *
   * ⚠ HERE SO THE FANTRAX LOOKUP STAYS ONE QUERY. `connectedRoster` needs name AND image from the
   * same `PlayerIdentityMap` row; splitting them would mean reading that table twice per roster to
   * gain nothing. Grounding ignores this field.
   */
  rollingInsightsId: string | null
  cfbdId: string | null
  /**
   * The linked row's Sleeper id, on the Fantrax path. NFL identity rows are Sleeper-keyed, so this is
   * the bridge to an NFL headshot (`SportsPlayer.sleeperId`) and to Sleeper's season stats; it is
   * null for the college/pro rows, which carry no Sleeper id.
   */
  sleeperId: string | null
  /** `SportsPlayer.imageUrl`, on the Sleeper-keyed path only. */
  imageUrl: string | null
}

/** Platforms whose roster ids already ARE Sleeper ids, so no translation applies. */
const DIRECT_SLEEPER_PLATFORMS = new Set(['sleeper', 'allfantasy'])

/**
 * The sport key the identity tables use.
 *
 * `League.sport` is the `LeagueSport` enum (NCAAF), but imports and callers spell college football
 * several ways. `PlayerIdentityMap.sport` and `SportsPlayer.sport` both hold `NCAAF`.
 */
export function normalizeIdentitySport(sport: string | null | undefined): string {
  const s = String(sport ?? '').trim()
  if (!s) return 'NFL'
  return ['cfb', 'ncaafb', 'college', 'ncaa_fb'].includes(s.toLowerCase()) ? 'NCAAF' : s.toUpperCase()
}

const EMPTY: RosterPlayerIdentity = {
  name: null,
  position: null,
  team: null,
  rollingInsightsId: null,
  cfbdId: null,
  sleeperId: null,
  imageUrl: null,
}

/**
 * A registry name as a reader expects to see it.
 *
 * The registry stores some names title-cased word by word, so production showed "Jaxon Smith-njigba" and
 * "James Cook Iii" (2026-11-20). Only two things are changed, both unambiguous: the letter after a hyphen is
 * capitalised, and a trailing generational numeral (II to V) is upper-cased. Nothing else is touched - a name
 * that is already right comes back unchanged, and no spelling is guessed.
 */
export function tidyRegistryName(raw: string | null | undefined): string | null {
  const name = String(raw ?? '').trim()
  if (!name) return null
  return name
    .replace(/-(\p{Ll})/gu, (_, letter: string) => `-${letter.toUpperCase()}`)
    .replace(/ (Ii|Iii|Iv|V)$/u, (_, numeral: string) => ` ${numeral.toUpperCase()}`)
}

function cleanIds(rawIds: readonly unknown[]): string[] {
  return [...new Set(rawIds.map((id) => String(id ?? '').trim()).filter(Boolean))]
}

/**
 * Fantrax ids → `PlayerIdentityMap`, refusing anything that is not one-to-one.
 *
 * 🛑 `fantraxId` IS NOT UNIQUE ON THAT TABLE. Two rows sharing one id are two different athletes,
 * and taking whichever the database returned first puts a stranger on somebody's roster — then
 * prices him, projects him, and feeds him to a start/sit answer. The same guard, for the same
 * reason, is written out at length in `lib/core-app/crosswalkRules.ts`.
 *
 * ⚠ STRICTER THAN `reduceCrosswalk` ON PURPOSE. That helper forgives a repeated row with an
 * identical target, because two id links stating the same fact twice is one fact. Here the rows are
 * whole identities, so "the same target twice" is not a thing that can be checked cheaply — two
 * rows means two people until proven otherwise, and refusing costs a gap where guessing costs a
 * wrong name.
 */
export async function resolveFantraxIdentities(
  /**
   * The identity sport. `null` only for a caller that genuinely does not know it (Draft HQ's name
   * resolver is not handed one): the one-to-one guard below then spans every sport, so an id held in
   * two sports is refused rather than guessed.
   */
  sport: string | null,
  ids: string[],
): Promise<Map<string, RosterPlayerIdentity>> {
  const out = new Map<string, RosterPlayerIdentity>()
  if (ids.length === 0) return out
  const rows = await prisma.playerIdentityMap
    .findMany({
      where: { ...(sport ? { sport } : {}), fantraxId: { in: ids } },
      select: {
        fantraxId: true,
        canonicalName: true,
        position: true,
        currentTeam: true,
        rollingInsightsId: true,
        cfbdId: true,
        sleeperId: true,
      },
    })
    .catch(() => [])

  const counts = new Map<string, number>()
  for (const row of rows) {
    const id = row.fantraxId?.trim()
    if (!id) continue
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  for (const row of rows) {
    const id = row.fantraxId?.trim()
    if (!id || counts.get(id) !== 1) continue
    out.set(id, {
      name: tidyRegistryName(row.canonicalName),
      position: row.position?.trim() || null,
      team: row.currentTeam?.trim() || null,
      rollingInsightsId: row.rollingInsightsId ?? null,
      cfbdId: row.cfbdId ?? null,
      sleeperId: row.sleeperId?.trim() || null,
      imageUrl: null,
    })
  }
  return out
}

/**
 * `rosterId` → who that is, for the ids this app can resolve.
 *
 * Never throws and never invents: an id this app cannot bridge is simply absent from the map. A
 * roster that cannot be read is the state this exists to improve, never a reason to fail the
 * caller.
 */
export async function resolveRosterPlayerIdentities(
  platform: string | null | undefined,
  sport: string | null | undefined,
  rawIds: readonly unknown[],
  /**
   * What the roster itself says about its players, when the caller holds it
   * (`Roster.playerData.player_metadata`). Optional: it only helps name ids no bridge reaches.
   */
  labels?: RosterPlayerLabels | null,
): Promise<Map<string, RosterPlayerIdentity>> {
  const out = await resolveIdentities(platform, sport, rawIds)
  await resolveFromLabels(platform, sport, cleanIds(rawIds), out, labels).catch(() => undefined)

  /*
   * Build plan Phase 1: an id that matched no player record goes to the review queue, so the gaps
   * are visible somewhere other than a bare id on someone's roster. Not awaited, and it never throws:
   * a roster read must not wait on, or fail because of, bookkeeping.
   */
  const misses = cleanIds(rawIds)
    .filter((id) => !isRegistryMatch(out.get(id)))
    .map((id) => ({ id, name: out.get(id)?.name ?? labelName(labels?.[id]) }))
  if (misses.length > 0) {
    const provider = String(platform ?? '').trim().toLowerCase()
    void Promise.resolve()
      .then(() => queueUnmatchedPlayerIds(provider, normalizeIdentitySport(sport), misses))
      .catch(() => undefined)
  }
  return out
}

/** A roster label's name, so a queued miss says who it is. */
function labelName(label: { name?: string | null } | null | undefined): string | null {
  const name = typeof label?.name === 'string' ? label.name.trim() : ''
  return name || null
}

/**
 * Whether a result came from a player record, as opposed to the name-only fallback (a provider's
 * own name with nothing behind it). The build plan's match rate counts only these, and so does the
 * review queue. `scripts/report-player-id-match-rate.ts` uses this same test.
 */
export function isRegistryMatch(hit: RosterPlayerIdentity | null | undefined): boolean {
  return Boolean(hit && (hit.position || hit.team || hit.imageUrl || hit.sleeperId || hit.rollingInsightsId || hit.cfbdId))
}

/**
 * The NFL ids still unmatched that the id itself, or the roster's labels, can name: team defences
 * (one shared id, the team code), declared `sleeper:<id>`s, pasted Yahoo players, and labelled
 * players — see `rosterLabelResolution.ts`. Fills `out` in place; never removes or downgrades a hit.
 *
 * In another sport a label gives the player's NAME and nothing else, like the provider-name fallback: no
 * record of ours was matched, so nothing may price him or take his position for a matched one.
 */
async function resolveFromLabels(
  platform: string | null | undefined,
  sport: string | null | undefined,
  ids: readonly string[],
  out: Map<string, RosterPlayerIdentity>,
  labels: RosterPlayerLabels | null | undefined,
): Promise<void> {
  if (normalizeIdentitySport(sport) !== 'NFL') {
    for (const id of ids) {
      const name = out.has(id) ? null : labelName(labels?.[id])
      if (name) out.set(id, { ...EMPTY, name })
    }
    return
  }
  const pending = ids.filter((id) => !isRegistryMatch(out.get(id)))
  if (pending.length === 0) return
  const { direct, refs } = planRosterLabelResolution(platform, pending, labels)
  const linked = new Map(direct)
  if (refs.length > 0) {
    for (const [id, sleeperId] of await resolveNflPlayerRefs(refs)) linked.set(id, sleeperId)
  }
  if (linked.size === 0) return
  const players = await resolveSleeperRosterPlayers([...new Set(linked.values())], 'NFL')
  for (const [id, sleeperId] of linked) {
    const hit = players.get(sleeperId)
    if (!hit) continue
    out.set(id, {
      ...EMPTY,
      name: hit.name?.trim() || out.get(id)?.name || null,
      position: hit.position?.trim() || null,
      team: hit.team?.trim() || null,
      imageUrl: hit.imageUrl ?? null,
      sleeperId,
    })
  }
}

async function resolveIdentities(
  platform: string | null | undefined,
  sport: string | null | undefined,
  rawIds: readonly unknown[],
): Promise<Map<string, RosterPlayerIdentity>> {
  const out = new Map<string, RosterPlayerIdentity>()
  const ids = cleanIds(rawIds)
  if (ids.length === 0) return out

  const provider = String(platform ?? '').trim().toLowerCase()
  const identitySport = normalizeIdentitySport(sport)

  /*
   * ⚠ THE SLEEPER CROSSWALK CANNOT SERVE FANTRAX, AND THAT IS STRUCTURAL RATHER THAN A COVERAGE
   * GAP. Measured on production 2026-08-31: 0 of 73,883 NCAAF `SportsPlayer` rows carry a
   * `sleeperId`, because those rows are Rolling-Insights / TheSportsDB keyed. Translating a Fantrax
   * id into a Sleeper id and looking THAT up would return nothing however good the matching gets,
   * which is why this branch reads the registry directly instead.
   */
  if (provider === 'fantrax') {
    return resolveFantraxIdentities(identitySport, ids)
  }

  /*
   * 🛑 A NATIVE LEAGUE (`platform: 'manual'`) WAS NAMED BY NOBODY HERE.
   *
   * There was no branch for it, so it fell through to the crosswalk, which has no `manual` column,
   * and to the provider-name fallback, which has no `manual` rows. Measured on production 2026-12-12
   * (scripts/report-player-id-match-rate.ts): 0 of 2,210 rostered native slots resolved, while the
   * trade screen named 99.5% of the same slots through `resolveNativeRosterPlayers`. Chimmy's roster
   * reader (`RosterContextProvider`) comes through here, so it saw every native roster as bare ids.
   *
   * Native ids are split by sport (Sleeper ids in NFL, Rolling Insights / TheSportsDB elsewhere), and
   * that rule already lives in the native resolver. Asking it, rather than restating the split, keeps
   * one answer for "who is on this native roster".
   */
  if (isNativePlatform(provider)) {
    const found = await resolveNativeRosterPlayers(ids, identitySport).catch(() => new Map())
    for (const [id, p] of found) {
      if (!p?.name) continue
      out.set(id, {
        ...EMPTY,
        name: p.name,
        position: p.position ?? null,
        team: p.team ?? null,
        imageUrl: p.imageUrl ?? null,
        sleeperId: p.sleeperId ?? null,
        rollingInsightsId: p.rollingInsightsId ?? null,
      })
    }
    return out
  }

  /*
   * A connected Yahoo basketball, baseball or hockey league: the roster itself says which of our records
   * each identified player is, so he reads from the registry as a Fantrax player does. The rest of the
   * roster goes on below, where Yahoo's own keys match nothing.
   */
  for (const [id, row] of await readDeclaredRollingInsightsPlayers(identitySport, ids).catch(() => new Map())) {
    out.set(id, {
      name: tidyRegistryName(row.canonicalName),
      position: row.position?.trim() || null,
      team: row.currentTeam?.trim() || null,
      rollingInsightsId: row.rollingInsightsId,
      cfbdId: row.cfbdId,
      sleeperId: row.sleeperId?.trim() || null,
      imageUrl: null,
    })
  }
  const others = ids.filter((id) => !out.has(id))
  if (others.length === 0) return out

  const direct = DIRECT_SLEEPER_PLATFORMS.has(provider)
  const crosswalk = direct
    ? new Map<string, string>()
    : await crosswalkToSleeperIds(provider, identitySport, others)
  const sleeperIds = direct ? others : [...crosswalk.values()]
  const players = sleeperIds.length
    ? await resolveSleeperRosterPlayers(sleeperIds, identitySport)
    : new Map()

  for (const id of others) {
    const hit = players.get(direct ? id : (crosswalk.get(id) ?? ''))
    if (!hit) continue
    out.set(id, {
      ...EMPTY,
      name: hit.name?.trim() || null,
      position: hit.position?.trim() || null,
      team: hit.team?.trim() || null,
      imageUrl: hit.imageUrl ?? null,
    })
  }

  /*
   * A NAME AND NOTHING ELSE, for the ids no bridge reached.
   *
   * ⚠ ONLY FOR WHAT IS STILL MISSING. `connectedRoster` asked for every id and used the answer as a
   * fallback; asking only for the unresolved remainder is the same result for strictly less work,
   * and skips the query entirely on a roster that fully resolved.
   *
   * These rows carry no position and no team (0 of 1,257 sampled ESPN rows had either), so both
   * stay null rather than being inferred from the name. Naming him is a fact the row supports;
   * pricing him is not.
   */
  if (!direct) {
    const unresolved = others.filter((id) => !out.has(id))
    if (unresolved.length > 0) {
      const names = await lookupProviderIdentityNames(provider, identitySport, unresolved)
      for (const [id, value] of names) out.set(id, { ...EMPTY, name: value.name })
    }
  }

  return out
}
