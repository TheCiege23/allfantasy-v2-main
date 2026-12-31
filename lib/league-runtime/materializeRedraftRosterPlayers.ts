import 'server-only'
import { readImportedPlayerMetadata, fantraxSnapshotPlayerMap } from '@/lib/league-import/importedPlayerMetadata'

import { prisma } from '@/lib/prisma'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import {
  resolveSleeperRosterPlayers,
  type ResolvedSleeperPlayer,
} from '@/lib/player-identity/resolveSleeperRosterPlayers'
import {
  providerIdentityColumn,
  resolveProviderRosterPlayers,
} from '@/lib/player-identity/resolveProviderRosterPlayers'
import { playerNamesAgree } from '@/lib/player-identity/externalIdNamespace'
import { isOtherSportsPlayer, otherSportSleeperNames } from '@/lib/player-identity/otherSportSleeperNames'
import { byeForTeam, resolveTeamByeWeeks } from '@/lib/schedule/teamByeWeeks'
import { getNormalizedPlayerData } from '@/lib/player-data/getNormalizedPlayerData'
import { serializeUnifiedPlayerForApi } from '@/lib/player-data/serializeUnifiedPlayerForApi'
import { platformOnlyAuthority, resolveWriteAuthority } from '@/lib/league/write-authority'
import { loadTeamsRunOnAllFantasy } from '@/lib/league/switching/switchedTeamsServer'
import { isOfficialOnAllFantasy } from '@/lib/league/switching/switchingLeague'
import { tellCommissionerOfDoubleClaims, type DoubleClaim } from '@/lib/league/switching/doubleClaimNotice'
import { reconcileRosterRedraftLinks } from './reconcileRosterRedraftLinks'
import { completeImportedSeasonRosters } from './completeImportedSeasonRosters'
// The projection rule, shared with the lineup engine's save-path sync so the two cannot disagree.
import { idsOnAnyRosterList, rosterObservedEmpty, slotTypeFor } from './redraftSlotType'


/**
 * Give a league's `RedraftRoster` rows their players.
 *
 * ── 🛑 WHY 97% OF ROSTERS CANNOT BE PRICED ────────────────────────────────────────────────
 * `canonicalSeasonMaterialization` creates a `RedraftRoster` per team and stops. Every writer of
 * `RedraftRosterPlayer` is a TRANSACTION path — draft finalisation, waivers, keeper carryover, the
 * devy merge, the IDP bridge — and none of those happens on an imported league. So an imported
 * roster is materialised empty and stays empty, while the real roster sits in
 * `Roster.playerData.players` where the trade picker reads it.
 *
 * Measured on production, 2026-09-04:
 *
 *     redraft rosters with NO players     3,039 of 3,130   (97%)
 *       dynasty    1,420 / 1,484          redraft   1,345 / 1,372
 *       guillotine   224 /   224 (all)    zombie       40 /    40 (all)
 *
 * `captureSnapshot` builds its team profile from `roster.players` — it reads their POSITIONS to
 * judge depth — so an empty roster produces no profile, and the verdict falls back to "we could not
 * price enough of this deal". Not a valuation bug: there was nothing to value.
 *
 * ── WHAT THIS IS NOT ──────────────────────────────────────────────────────────────────────
 * It is not a second source of truth. `Roster.playerData` remains where a roster lives; this
 * projects it into the shape the redraft engines already read, the same way
 * `finalizeDraftToRedraftSeason` does after a draft. A league that drafts natively still gets its
 * players from that path and this one finds nothing to do.
 */

export interface MaterializeResult {
  rostersConsidered: number
  /** Rosters that had a `redraftRosterId` to write against. */
  rostersLinked: number
  playersCreated: number
  /**
   * Rows that already existed carrying the id as the name, or another sport's player with the same
   * Sleeper id, repaired in place.
   *
   * 🛑 THIS COUNTER EXISTS BECAUSE THE CREATE-ONLY VERSION COULD NOT SELF-HEAL. 58,596 rows were
   * written by the first run with `playerName` set to the Sleeper id, and re-running skipped every
   * one of them as "already present" -- so the bug was permanent until something updated them.
   */
  playersRepaired: number
  /** Already had a live row — the idempotent case, not a failure. */
  playersAlreadyPresent: number
  /** No `redraftRosterId`, so there is nowhere to write. Reported, never silently skipped. */
  rostersSkippedNoLink: number
  /** Linked, but `playerData` held no players. An empty roster is a real state. */
  rostersSkippedNoPlayers: number
  /**
   * Left alone because AllFantasy runs the team: a switched team in a league made official here
   * (lib/league/switching). Its `playerData` is the old platform's last word, frozen since the switch.
   */
  rostersRunOnAllFantasy?: number
  /**
   * Players the old platform puts on a team that has not switched, left off it here because a switched
   * team already has them on AllFantasy (rule 1 of a switching league). The commissioner is told.
   */
  playersKeptOnSwitchedTeam?: number
  /** Imported rows retired because the player is no longer on the platform's roster. */
  playersDropped: number
  /** Season rosters added for teams the season had none for (`completeImportedSeasonRosters`). */
  seasonRostersAdded?: number
  /** Season rosters that were keyed or labelled as another team, given back to their own. */
  seasonRostersCorrected?: number
}

const EMPTY: MaterializeResult = {
  rostersConsidered: 0,
  rostersLinked: 0,
  playersCreated: 0,
  playersRepaired: 0,
  playersAlreadyPresent: 0,
  rostersSkippedNoLink: 0,
  rostersSkippedNoPlayers: 0,
  playersDropped: 0,
}

/** The other-sport names of a roster where nothing is in doubt, which is nearly every one. */
const NOBODY: ReadonlyMap<string, string[]> = new Map()

/** What a row needs from a resolved player, whichever platform's resolver answered. */
type RosterPlayerMetadata = Pick<ResolvedSleeperPlayer, 'name' | 'position' | 'team' | 'sport'>

/**
 * Project `Roster.playerData` into `RedraftRosterPlayer` for one league. Idempotent.
 *
 * ⚠ ONLY CREATES. It never drops or updates an existing live row, so a player traded or waived
 * through a redraft engine is not resurrected by a stale `playerData` blob. The generic roster is
 * the source for a roster that has NEVER been populated; once the redraft engines own it, they own
 * it. That asymmetry is deliberate — a two-way sync between two roster stores is the bug this
 * codebase already has twice.
 *
 * The one field that DOES follow `playerData` after creation is `slotType`, one-way and by the same rule as
 * here, from whoever owns the lineup: a native save (`lib/roster-lineup-engine/redraftSlotSync.ts`), or the
 * platform's own lineup on each roster sync of an imported league
 * (`lib/import-os/collector/syncImportedLineupSlots.ts`; Fantrax, `syncFantraxRedraftLineups.ts`).
 *
 * ⚠ TWO KINDS OF BROKEN ROW ARE CORRECTED IN PLACE, both of them this module's own work: a row still
 * named by its id, and an imported row named after another sport's player with the same Sleeper id
 * (`otherSportSleeperNames`). Neither is a two-way sync: no player joins or leaves a roster by it.
 */
export async function materializeRedraftRosterPlayersForLeague(
  leagueId: string,
  opts?: { sport?: string | null; freshSleeperSeason?: boolean },
): Promise<MaterializeResult> {
  // Links first: without `redraftRosterId` there is nowhere to write, and the reconciler is cheap
  // and idempotent. See `reconcileRosterRedraftLinks` for why the link is not set at creation time.
  const links = await reconcileRosterRedraftLinks(leagueId).catch(() => undefined)
  /*
   * 🛑 A ROSTER STILL UNLINKED MAY HAVE NOTHING TO LINK TO. The season is created once, and one failed
   * insert used to leave it short of teams for good (`seasonRosterPlan.ts`). Finish it, then link again.
   * A league whose rosters are all linked — nearly every one, on every pass — asks nothing here.
   */
  const completed = links && links.unlinked > 0
    ? await completeImportedSeasonRosters(leagueId).catch((err) => {
        console.warn('[redraft] could not complete an imported season; it is retried on the next pass', {
          leagueId,
          error: err instanceof Error ? err.message : String(err),
        })
        return null
      })
    : null
  if (completed && completed.adopted + completed.created > 0) {
    await reconcileRosterRedraftLinks(leagueId).catch(() => undefined)
  }

  const rosters = await prisma.roster.findMany({
    where: { leagueId },
    select: { id: true, platformUserId: true, playerData: true, redraftRosterId: true },
  })
  if (rosters.length === 0) return { ...EMPTY }

  const result: MaterializeResult = {
    ...EMPTY,
    rostersConsidered: rosters.length,
    ...(completed?.created ? { seasonRostersAdded: completed.created } : {}),
    ...(completed?.adopted ? { seasonRostersCorrected: completed.adopted } : {}),
  }
  const league = await prisma.league
    .findUnique({ where: { id: leagueId }, select: { sport: true, platform: true, settings: true, season: true, platformLeagueId: true } })
    .catch(() => null)
  const sport = String(opts?.sport ?? league?.sport ?? 'NFL')
  const platform = String(league?.platform ?? '').toLowerCase()
  /*
   * 🛑 WHO OWNS THE ROSTER DECIDES WHETHER A MISSING PLAYER IS GONE.
   *
   * On an imported league the platform is the system of record and `Roster.playerData` is its
   * latest word, so a player it no longer names has left. Nothing retired those rows: the
   * collector rewrites `playerData` every ten minutes and this module only ever created.
   * Measured 2026-09-13: 1,261 active imported rows for players on no list of their roster, 234
   * of them ALSO active on another team in the same league — which the waiver engine reads as
   * "already rostered in this season" and denies the claim.
   *
   * On a NATIVE league it is the other way round: the redraft engines own the roster and
   * `playerData` can be the stale side, so nothing is ever dropped there. A league whose platform
   * could not be read resolves to NATIVE as well, which is the direction that drops nothing.
   */
  /*
   * ⚠ PER TEAM ONCE THE LEAGUE IS OFFICIAL. Asked of the PLATFORM alone, because an imported league made
   * official on AllFantasy is still mirrored for every team whose manager has not switched: the old
   * platform stays their system of record. A switched team is skipped outright in the loop below.
   */
  const platformOwnsRoster = league != null && resolveWriteAuthority(platformOnlyAuthority(league.platform)) !== 'NATIVE'
  const runOnAllFantasy = await loadTeamsRunOnAllFantasy(leagueId)
  /*
   * A row named after another sport's player is corrected only while the platform runs the whole league.
   * Once it is official on AllFantasy its rows are AllFantasy's record. Asked of the settings read above
   * and not of `runOnAllFantasy`, which answers "nobody switched" when its own read fails.
   */
  const mayCorrectNames = platformOwnsRoster && !isOfficialOnAllFantasy(league?.settings)

  /*
   * RULE 1 OF A SWITCHING LEAGUE: A PLAYER CLAIMED ON BOTH SIDES STAYS WITH THE TEAM THAT SWITCHED.
   * A switched manager adds a player here while a manager still on the old platform adds the same player
   * there. Once the league is official AllFantasy is the league of record, so its claim stands: the old
   * platform's copy of that player is not put on the other team here, and the commissioner is told
   * (lib/league/switching/doubleClaimNotice.ts). Empty for every league that is not official.
   */
  const heldBySwitchedTeam = new Map<string, string>()
  const doubleClaims: DoubleClaim[] = []
  if (runOnAllFantasy.externalIds.size > 0) {
    const switchedRosterIds = rosters
      .filter((r) => r.redraftRosterId && runOnAllFantasy.externalIds.has(sourceTeamIdOf(r.playerData)))
      .map((r) => r.redraftRosterId as string)
    if (switchedRosterIds.length > 0) {
      const held = await prisma.redraftRosterPlayer.findMany({
        where: { rosterId: { in: switchedRosterIds }, droppedAt: null },
        select: { playerId: true, rosterId: true },
      })
      for (const h of held) heldBySwitchedTeam.set(h.playerId, h.rosterId)
    }
  }

  /*
   * The bye is a property of the TEAM and this table has a real `Int?` column for it that
   * nothing has ever filled — 60,909 of 60,911 rows null. Derived once per league here so a
   * materialised row carries it, rather than being re-derived on every read.
   */
  const byeByTeam = await resolveTeamByeWeeks(sport, league?.season)

  /*
   * 🛑 THE ENRICHMENT IS ONE LOOKUP FOR THE WHOLE LEAGUE, AGAINST `sleeperId`, AND BOTH HALVES OF
   * THAT MATTER.
   *
   * The first version asked `getNormalizedPlayerData({ surface: 'roster', leagueId, userId })`
   * per roster inside a `try {} catch {}`. Measured on NFL Dynasty 2026-09-04 it returned ZERO
   * rows, the bare catch said nothing, and `playerName: dto?.name ?? playerId` then wrote the
   * Sleeper id as the player's name -- 58,596 rows, 96.2% of the table, every one counted as
   * "created" and reported as success. Values are looked up BY NAME downstream, so nothing on
   * those rosters could be priced and the trade verdict went on saying it had too little to judge.
   *
   * ⚠ AND THE OBVIOUS REPAIR IS THE ONE THAT HAS ALREADY SHIPPED WRONG DATA TWICE HERE. A Sleeper
   * id must NEVER be looked up against `externalId`: three sources write bare numerics there, and
   * `lib/player-identity/externalIdNamespace.ts` measured 42,032 numeric collisions of which
   * 42,031 are a DIFFERENT PERSON. Probed on this league's own 241 ids:
   *
   *     sleeperIdWhere   241/241 matched   (100%)
   *     bare externalId  121 matched, 0 of 121 the same person
   *                      Justin Herbert -> "Damone Clark", Geno Smith -> an NBA player
   *
   * So this uses `sleeperIdWhere`, which queries the dedicated `sleeperId` column.
   */
  let byPlatformId = new Map<string, RosterPlayerMetadata>()
  const allIds = () => [...new Set(rosters.flatMap((r) => getRosterPlayerIds(r.playerData)))]
  if (platform === 'sleeper') {
    byPlatformId = await resolveSleeperRosterPlayers(allIds(), sport)
  } else if (providerIdentityColumn(platform)) {
    /*
     * 🛑 EVERY OTHER PLATFORM WAS WRITTEN UNNAMED. This branch did not exist, so an ESPN, Fantrax
     * or Fleaflicker roster got the platform id as each player's NAME and `position: 'UNK'` —
     * 1,873 rows measured 2026-09-13, unpriceable because values are looked up by name. Those
     * ids live in that platform's own `PlayerIdentityMap` column; see
     * `resolveProviderRosterPlayers` for why it is that column and never `externalId`.
     *
     * Best-effort like the rest of the enrichment: a failed lookup leaves the row unnamed, it
     * does not keep the roster empty.
     */
    byPlatformId = await resolveProviderRosterPlayers(platform, allIds(), sport).catch(
      () => new Map<string, RosterPlayerMetadata>(),
    )
  }

  const snapshotMetadata: ReturnType<typeof fantraxSnapshotPlayerMap> = platformOwnsRoster && platform === 'fantrax' && league?.platformLeagueId
    ? fantraxSnapshotPlayerMap((await prisma.fantraxLeague.findUnique({ where: { id: league.platformLeagueId }, select: { roster: true } }).catch(() => null))?.roster)
    : {}

  // Whether this sync named anybody at all: an empty roster is only believed beside a populated one.
  const leagueHasPopulatedRoster = rosters.some((x) => getRosterPlayerIds(x.playerData).length > 0)

  const projectRoster = async (r: (typeof rosters)[number]) => {
    /*
     * 🛑 A SWITCHED TEAM'S STORED COPY IS FROZEN AT THE SWITCH, SO READING IT WOULD UNDO ITS MANAGER.
     * The re-sync stopped refreshing its `playerData`. Creating rows from it would bring back a player
     * they dropped here, and dropping by it would remove one they added here.
     */
    if (runOnAllFantasy.externalIds.has(sourceTeamIdOf(r.playerData))) {
      result.rostersRunOnAllFantasy = (result.rostersRunOnAllFantasy ?? 0) + 1
      return
    }
    if (!r.redraftRosterId) {
      result.rostersSkippedNoLink += 1
      return
    }
    result.rostersLinked += 1

    const playerIds = getRosterPlayerIds(r.playerData)
    if (playerIds.length === 0) {
      result.rostersSkippedNoPlayers += 1
      /*
       * 🛑 AN EMPTY ROSTER THE PLATFORM REPORTED IS A ROSTER TO EMPTY HERE TOO. A chopped Guilly team's
       * players are released by the platform; skipping it left them live here on top of the teams that
       * claimed them. `rosterObservedEmpty` keeps the old guard's two protections — see it for why.
       * Same contract as the drop below: imported rows only, soft (`droppedAt`), never an engine's row.
       */
      if (platformOwnsRoster && rosterObservedEmpty(r.playerData, leagueHasPopulatedRoster)) {
        const dropped = await prisma.redraftRosterPlayer.updateMany({
          where: { rosterId: r.redraftRosterId, droppedAt: null, acquisitionType: 'imported' },
          data: { droppedAt: new Date() },
        })
        result.playersDropped += dropped.count
      }
      return
    }

    const existing = await prisma.redraftRosterPlayer.findMany({
      where: { rosterId: r.redraftRosterId, droppedAt: null },
      select: { playerId: true, acquisitionType: true, playerName: true },
    })
    const have = new Set(existing.map((e) => e.playerId))

    if (platformOwnsRoster) {
      /*
       * ⚠ ONLY ROWS THIS MODULE WROTE. `acquisitionType: 'imported'` is the projection's own
       * signature; a waiver, trade or draft row belongs to an engine and is never retired from
       * `playerData`. An empty roster never reaches here; it is handled above, and only believed when
       * another roster in the league names players (`rosterObservedEmpty`).
       *
       * Soft, like every other drop in this table: `droppedAt` is set and the row is kept, so the
       * history survives and a player who comes back is simply created again.
       */
      const onRoster = idsOnAnyRosterList(r.playerData)
      const gone = existing
        .filter((e) => e.acquisitionType === 'imported' && !onRoster.has(e.playerId))
        .map((e) => e.playerId)
      if (gone.length > 0) {
        const dropped = await prisma.redraftRosterPlayer.updateMany({
          where: {
            rosterId: r.redraftRosterId,
            playerId: { in: gone },
            droppedAt: null,
            acquisitionType: 'imported',
          },
          data: { droppedAt: new Date() },
        })
        result.playersDropped += dropped.count
      }
    }

    /*
     * Enrichment is best-effort and the row is written either way. A player with no metadata still
     * belongs on the roster — `captureSnapshot` reads POSITIONS to judge depth, and an unknown
     * position is a worse profile than a known one but a far better one than a missing player.
     */
    /*
     * ⚠ A SECOND, SUPPLEMENTARY SOURCE, AND IT EXISTS FOR EXACTLY TWO FIELDS. `SportsPlayer` has
     * no `byeWeek` column and no `injuryStatus` — only the unified product view carries those, and
     * de3ade5bf fixed the path to the bye (`product.byeWeek`, not the top level, which had been
     * persisting null over a real value).
     *
     * 🛑 IT IS THE SUPPLEMENT AND NOT THE PRIMARY BECAUSE IT RETURNS NOTHING HERE. Measured on
     * NFL Dynasty 2026-09-04, `getNormalizedPlayerData` returned ZERO rows for every call shape
     * tried — with `userId`, without it, and without `leagueId`. That is consistent with
     * production: 60,909 of 60,911 rows carry a null bye. So de3ade5bf's path fix is correct and
     * currently inert, and keeping this call is what lets it start working the moment that source
     * does, rather than deleting a peer's fix because it happens to be dormant today.
     */
    const byUnifiedId = new Map<string, ReturnType<typeof serializeUnifiedPlayerForApi>>()
    try {
      const unified = await getNormalizedPlayerData({
        surface: 'roster',
        leagueId,
        userId: r.platformUserId,
        limit: 200,
      })
      for (const row of unified) {
        const d = serializeUnifiedPlayerForApi(row)
        byUnifiedId.set(d.id, d)
      }
    } catch {
      // Dormant is the normal case; an outage here must not keep the roster empty.
    }

    const importedFor = (playerId: string) =>
      platformOwnsRoster ? (readImportedPlayerMetadata(r.playerData, platform, playerId) ?? snapshotMetadata[playerId] ?? null) : null
    /*
     * 🛑 A NAME CAN BE PRESENT AND BE SOMEBODY ELSE'S. Sleeper numbers each sport from one, and until
     * 2026-12-14 an NBA import was named from the football list: 4,420 of 4,496 live NBA rows held the
     * football player with that number, his position, and a starting slot named after it. The rosters'
     * own name lists were rebuilt correctly since; the rows were "already present", so nothing went back.
     *
     * The other sports are asked only about ids where two names disagree, so a healthy roster asks nothing.
     */
    const disagree = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && !playerNamesAgree(a, b))
    const importedRowNames = (playerId: string) =>
      existing.filter((e) => e.playerId === playerId && e.acquisitionType === 'imported' && e.playerName !== playerId).map((e) => e.playerName)
    const inDoubt = platform === 'sleeper'
      ? playerIds.filter((playerId) => {
          const listed = importedFor(playerId)?.name
          const own = byPlatformId.get(playerId)?.name
          return disagree(listed, own) || (mayCorrectNames && importedRowNames(playerId).some((name) => disagree(name, listed ?? own)))
        })
      : []
    const otherSports = inDoubt.length > 0 ? await otherSportSleeperNames(inDoubt, sport) : NOBODY

    const pending: LiveRowData[] = []
    for (const playerId of playerIds) {
      const canonical = byPlatformId.get(playerId)
      const listed = importedFor(playerId)
      // The roster's own list outranks the catalog, unless what it names is another sport's player.
      const imported = isOtherSportsPlayer(listed?.name, canonical?.name, otherSports.get(playerId)) ? null : listed
      const dto = imported ? { name: imported.name, position: imported.position ?? canonical?.position ?? null, team: imported.team ?? canonical?.team ?? null, sport } : canonical
      const extra = byUnifiedId.get(playerId)

      const switchedHolder = heldBySwitchedTeam.get(playerId)
      if (switchedHolder && switchedHolder !== r.redraftRosterId) {
        // Rule 1 (see where heldBySwitchedTeam is built). A copy already here from before is retired too.
        if (have.has(playerId)) {
          await prisma.redraftRosterPlayer.updateMany({
            where: { rosterId: r.redraftRosterId, playerId, droppedAt: null, acquisitionType: 'imported' },
            data: { droppedAt: new Date() },
          })
        }
        doubleClaims.push({
          playerId,
          playerName: dto?.name ?? null,
          platformRedraftRosterId: r.redraftRosterId,
          allFantasyRedraftRosterId: switchedHolder,
        })
        result.playersKeptOnSwitchedTeam = (result.playersKeptOnSwitchedTeam ?? 0) + 1
        continue
      }

      if (have.has(playerId)) {
        /*
         * 🛑 ALREADY PRESENT IS NOT ALREADY CORRECT, WHICH IS WHY THIS IS NOT A `continue`. The
         * create-only version skipped every one of the 58,596 rows it had itself written with the
         * id as the name, so re-running could never fix them. Repair only when we now hold
         * something better, and only when the stored row still carries the id-as-name signature —
         * a row someone else enriched properly is left alone.
         */
        const otherSportsName = mayCorrectNames
          ? importedRowNames(playerId).find((name) => isOtherSportsPlayer(name, dto?.name, otherSports.get(playerId)))
          : undefined
        if (dto?.name && otherSportsName) {
          /*
           * Everything the wrong name brought with it goes too. The slot is included because a starter's
           * slot IS their position (`slotTypeFor`), so a football position there is part of the damage, and
           * because the platform sets this lineup. The stored name is in the filter: a row somebody else
           * corrected since it was read no longer matches and is left alone.
           */
          const corrected = await prisma.redraftRosterPlayer.updateMany({
            where: {
              rosterId: r.redraftRosterId,
              playerId,
              droppedAt: null,
              acquisitionType: 'imported',
              playerName: otherSportsName,
            },
            data: {
              playerName: dto.name,
              position: dto.position ?? 'UNK',
              team: dto.team ?? null,
              byeWeek: byeForTeam(byeByTeam, dto.team),
              slotType: slotTypeFor(r.playerData, playerId, dto.position ?? null),
            },
          })
          result.playersRepaired += corrected.count
          if (corrected.count === 0) result.playersAlreadyPresent += 1
        } else if (dto?.name) {
          const repaired = await prisma.redraftRosterPlayer.updateMany({
            where: {
              rosterId: r.redraftRosterId,
              playerId,
              droppedAt: null,
              playerName: playerId,
            },
            data: {
              playerName: dto.name,
              position: dto.position ?? 'UNK',
              team: dto.team ?? null,
              // A repaired row gets its bye too; it had none for the same reason it had no name.
              byeWeek: byeForTeam(byeByTeam, dto.team),
            },
          })
          result.playersRepaired += repaired.count
          if (repaired.count === 0) result.playersAlreadyPresent += 1
        } else {
          result.playersAlreadyPresent += 1
        }
        continue
      }
      const position = dto?.position ?? null
      pending.push({
        rosterId: r.redraftRosterId,
        playerId,
        playerName: dto?.name ?? playerId,
        // `position` is non-nullable on the model, and 'UNK' is what the draft path already
        // writes when a pick carries none — same placeholder rather than a second convention.
        position: position ?? 'UNK',
        team: dto?.team ?? null,
        sport: String(dto?.sport ?? sport),
        slotType: slotTypeFor(r.playerData, playerId, position),
        injuryStatus: extra?.injuryStatus ?? null,
        /*
         * 🛑 NESTED UNDER `product`, PER de3ade5bf. `extra?.byeWeek` is `undefined`, `?? null`
         * makes it null, and this writes to a real `Int?` column — so the flat read persisted a
         * permanent absence that looked like the provider never supplied one. Nothing surfaced
         * it: no crash, no empty state, and `ignoreBuildErrors` means the build never saw the
         * type error.
         *
         * ⚠ THE VALUE IS STILL NULL IN PRACTICE, and that is the supplement being dormant rather
         * than this path being wrong. See the comment above the lookup.
         */
        /*
         * ⚠ TWO SOURCES, SUPPLEMENT FIRST. de3ade5bf established that the unified view keeps
         * the bye at `product.byeWeek`, not the top level; that path is kept and preferred
         * because it is per-PLAYER and so survives a mid-season trade the team map cannot see.
         * It is dormant today (zero rows), which is why the schedule derivation is behind it
         * rather than instead of it.
         */
        byeWeek: extra?.product?.byeWeek ?? byeForTeam(byeByTeam, dto?.team) ?? null,
        // Matches the 2,110 rows already in this table that came from an import.
        acquisitionType: 'imported',
      })
    }
    /*
     * ⚠ A DISTINCT `addedAt` PER ROW, IN ROSTER ORDER. One transaction per player gave every row its own
     * increasing `addedAt`. A batch insert gives a whole chunk one shared default, and the trade, waiver
     * and live-scoring runtimes and the season recap read `orderBy: { addedAt: 'asc' }`, so the roster's
     * order would be left to the planner. Stamped here, before chunking, so it also holds across chunks.
     */
    const stampedAt = Date.now()
    pending.forEach((row, i) => {
      row.addedAt ??= new Date(stampedAt + i)
    })
    for (let i = 0; i < pending.length; i += 64) {
      const chunk = pending.slice(i, i + 64)
      const created = await createMissingPlayers(r.redraftRosterId, chunk)
      result.playersCreated += created
      result.playersAlreadyPresent += chunk.length - created
    }
  }

  // Only overlap independent rosters on the initial Sleeper load. Keep refreshes,
  // switched teams and ambiguous links serial. Drain in-flight writes before
  // propagating an error to the caller, which may immediately retry this step.
  const parallel = opts?.freshSleeperSeason && platform === 'sleeper'
    && !runOnAllFantasy.externalIds.size
    && new Set(rosters.map(r => r.redraftRosterId)).size === rosters.length
  if (parallel) {
    const width = 3
    for (let i = 0; i < rosters.length; i += width) {
      const group = await Promise.allSettled(rosters.slice(i, i + width).map(projectRoster))
      for (const outcome of group) {
        if (outcome.status === 'rejected') throw outcome.reason
      }
    }
  } else {
    for (const roster of rosters) await projectRoster(roster)
  }

  // Best-effort: the rosters are already right, and a notice that fails is retried on the next copy.
  if (doubleClaims.length > 0) await tellCommissionerOfDoubleClaims(leagueId, doubleClaims).catch(() => 0)

  return result
}

type LiveRowData = import('@prisma/client').Prisma.RedraftRosterPlayerCreateManyInput

// Serialize overlapping imports with the same advisory keys used by single-player writers.
// Lock in database hash order so two differently ordered rosters cannot deadlock.
// The separate read after lock acquisition needs a fresh READ COMMITTED snapshot.
async function createMissingPlayers(rosterId: string, rows: LiveRowData[]): Promise<number> {
  const unique = new Map(rows.map(row => [row.playerId, row]))
  const ids = [...unique.keys()]
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtext(${rosterId}), lock_key)
      FROM (
        SELECT DISTINCT hashtext(value) AS lock_key
        FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)
      ) AS keys
      ORDER BY lock_key`
    const live = await tx.redraftRosterPlayer.findMany({
      where: { rosterId, playerId: { in: ids }, droppedAt: null },
      select: { playerId: true },
    })
    for (const row of live) unique.delete(row.playerId)
    if (!unique.size) return 0
    const inserted = await tx.redraftRosterPlayer.createMany({ data: [...unique.values()] })
    return inserted.count
  }, { isolationLevel: 'ReadCommitted' })
}

function sourceTeamIdOf(playerData: unknown): string {
  const r = playerData && typeof playerData === 'object' ? (playerData as Record<string, unknown>) : {}
  return String(r.source_team_id ?? '')
}
