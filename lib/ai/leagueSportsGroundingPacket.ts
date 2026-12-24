/**
 * NFL/NCAAF league AI grounding packet.
 *
 * Follows the same pattern as worldCupChimmyContext / chimmyGroundingPacket but
 * grounded in fantasy league data: settings, managers, rosters, draft status,
 * player pool, ADP, projections, injuries, and evidence/freshness tracking.
 *
 * DESIGN:
 *   - null  = "not loaded" — AI MUST NOT speculate, must cite missingData
 *   - []    = "loaded but empty" — AI may say "no data found"
 *   - All numbers come from DB; none are invented by AI
 *   - safeAnswerRules enforced in every AI system prompt
 */
import { resolveViewingRoster } from '@/lib/league/viewerTeams'
import "server-only"
import { prisma } from "@/lib/prisma"
import { loadFantasyDataEvidence } from "@/lib/fantasy-data/fantasyDataEvidence"
import { computeFantasyFreshness } from "@/lib/fantasy-data/fantasyFreshness"
import { loadFantasyProviderHealth } from "@/lib/fantasy-data/providerHealth"
import type { FantasyDataEvidenceSnapshot } from "@/lib/fantasy-data/fantasyDataEvidence"
import type { FantasyFreshnessReport } from "@/lib/fantasy-data/fantasyFreshness"
import type { FantasyProviderHealthReport } from "@/lib/fantasy-data/providerHealth"
import { listInjuryFacts } from "@/lib/injuries/injuryReadPort"
import { rosterPlayerIds } from "@/lib/core-app/myRoster"
import { sleeperReadablePlayerDataOf, rosterIdSpaceOf } from "@/lib/core-app/rosterIdSpace"
import { isBestBallSettings } from "@/lib/core-app/lineupMode"
import { leagueVariantFor } from "@/lib/core-app/valueBook"
import { readConfirmedLeagueConcept } from "@/lib/league/leagueConceptOptions"
import { leagueTypeBasis } from "@/lib/league/leagueTypeGrading"
import { storedFantraxPlayoffStart } from "@/lib/league-import/fantrax/fantraxSeasonCalendar"
import { sleeperIdWhere } from "@/lib/player-identity/externalIdNamespace"

// ─── League grounding sub-types ───────────────────────────────────────────────

export type LeagueGroundingSettings = {
  sport: string
  leagueType: string
  scoringPreset: string | null
  draftType: string | null
  numTeams: number
  isSuperflex: boolean
  isPPR: boolean
  isHalfPPR: boolean
  isStandard: boolean
  isIDP: boolean
  isBestBall: boolean
  isDynasty: boolean
  isKeeper: boolean
  playoffTeams: number | null
  playoffWeekStart: number | null
  rosterSlots: number | null
  benchSlots: number | null
  irSlots: number | null
  taxiSlots: number | null
  waiverType: string | null
  faabBudget: number | null
  tradeDeadline: number | null
  season: number | null
}

export type LeagueGroundingManager = {
  userId: string
  displayName: string
  teamName: string | null
  isCommissioner: boolean
  isCoCommissioner: boolean
  rank: number | null
  pointsFor: number | null
  wins: number | null
  losses: number | null
  isOpen: boolean
}

export type LeagueGroundingRosterPlayer = {
  playerId: string
  playerName: string
  position: string
  team: string | null
  injuryStatus: string | null
  adp: number | null
  projectedPoints: number | null
  isStarter: boolean
}

export type LeagueGroundingRoster = {
  userId: string
  teamName: string | null
  /**
   * Whether `playerId`s are Sleeper ids (`rosterIdSpaceOf`; an ESPN roster arrives translated). A
   * native NHL roster's are Rolling Insights ids and a Fleaflicker roster's its own — `'other'`, so
   * nothing derives a Sleeper CDN face from them (chimmyPlayerCards.ts).
   */
  idSpace: "sleeper" | "other"
  starters: LeagueGroundingRosterPlayer[]
  bench: LeagueGroundingRosterPlayer[]
}

export type LeagueGroundingDraft = {
  status: "pre_draft" | "in_progress" | "completed" | "unknown"
  type: string | null
  round: number | null
  pick: number | null
  completedAt: string | null
}

export type LeagueGroundingPlayerPoolSummary = {
  totalAvailable: number
  byPosition: Record<string, number>
  topAdpPlayers: Array<{
    playerName: string
    position: string
    team: string | null
    adp: number
    injuryStatus: string | null
  }>
  missingAdpCount: number
  missingProjectionCount: number
  dataSource: string | null
}

export type LeagueGroundingPacket = {
  // ── Identity ─────────────────────────────────────────────────────────────
  sport: string
  leagueId: string
  userId: string
  season: number | null
  builtAt: string

  // ── League settings ───────────────────────────────────────────────────────
  leagueContext: {
    name: string | null
    isCommissioner: boolean
    isCoCommissioner: boolean
    openSlots: number
    totalSlots: number
    status: string | null
  }
  settings: LeagueGroundingSettings | null

  // ── Managers ──────────────────────────────────────────────────────────────
  managers: LeagueGroundingManager[] | null

  // ── Viewer's roster ────────────────────────────────────────────────────────
  rosters: LeagueGroundingRoster[] | null

  // ── Draft ─────────────────────────────────────────────────────────────────
  draft: LeagueGroundingDraft | null

  // ── Player pool ───────────────────────────────────────────────────────────
  playerPool: LeagueGroundingPlayerPoolSummary | null

  // ── Provider data ─────────────────────────────────────────────────────────
  fantasyData: {
    hasPlayerData: boolean
    hasAdpData: boolean
    hasInjuryData: boolean
    hasScheduleData: boolean
    playerCount: number
    adpCount: number
    injuryCount: number
    topInjuries: Array<{
      playerName: string
      team: string | null
      status: string
      position: string
    }>
  } | null

  // ── Evidence & freshness ──────────────────────────────────────────────────
  evidence: FantasyDataEvidenceSnapshot | null
  freshness: FantasyFreshnessReport | null
  providerHealth: (Pick<FantasyProviderHealthReport, "sport" | "counts" | "lastSyncedAt" | "missingEnv" | "stale" | "errors" | "warnings"> & {
    providers: Array<Pick<FantasyProviderHealthReport["providers"][number], "id" | "priority" | "configured" | "status" | "lastSuccessfulImport" | "freshness">>
    domains: Array<Pick<FantasyProviderHealthReport["domains"][number], "domain" | "count" | "lastSyncedAt" | "freshness" | "status" | "evidenceReturnedToAI">>
  }) | null
  newsDigest: Array<{
    headline: string
    playerName: string | null
    team: string | null
    source: string | null
    publishedAt: string | null
    impact: string | null
  }> | null
  weatherEvidence: Array<{
    eventId: string | null
    forecastForTime: string | null
    condition: string | null
    temperatureF: number | null
    windSpeedMph: number | null
    isIndoor: boolean
    source: string | null
  }> | null
  scheduleSummary: {
    gameCount: number
    upcomingCount: number
    completedCount: number
    lastSyncedAt: string | null
  } | null
  standingsSummary: {
    available: boolean
    rowCount: number
    lastSyncedAt: string | null
    source: string | null
  } | null

  // ── AI enforcement ────────────────────────────────────────────────────────
  unavailable: string[]
  safeAnswerRules: string[]
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function currentSeason(): number {
  return new Date().getFullYear()
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return null
}

function firstNumber(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value
    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value)
      if (Number.isFinite(parsed)) return parsed
    }
  }
  return null
}

function firstBoolean(...values: unknown[]): boolean {
  for (const value of values) {
    if (typeof value === "boolean") return value
  }
  return false
}

/**
 * Derive the league's format flags from a League row.
 *
 * EXPORTED FOR TESTS. It is pure — a row in, flags out — while its only caller,
 * `buildLeagueSportsGroundingPacket`, fans out to eleven async loaders. Asserting a single
 * format flag through that would mean mocking all eleven, so the derivation is tested at its
 * own granularity instead.
 */
export function resolveSettings(league: Record<string, unknown>): LeagueGroundingSettings {
  const settings = asRecord(league.settings)
  const season = firstNumber(league.season)
  const fantraxPlayoffStart = season == null
    ? undefined
    : storedFantraxPlayoffStart({ platform: firstString(league.platform), season, settings }, season)
  const storedType = typeof league.leagueType === 'string' ? league.leagueType : typeof league.format === 'string' ? league.format : null
  const confirmedType = readConfirmedLeagueConcept(settings)
  const type = leagueTypeBasis({ settings, leagueType: storedType }).type
  const variant = leagueVariantFor(settings, storedType)
  const scoringSettings = asRecord(settings.scoringSettings ?? settings.scoring)
  const draftSettings = asRecord(settings.draftSettings ?? settings.draft)
  const rosterSettings = asRecord(settings.rosterSettings ?? settings.roster)
  const flags = asRecord(settings.flags)
  const leagueSettings = asRecord(league.leagueSettings)
  const scoringPreset = firstString(
    league.scoringPreset,
    settings.scoringPreset,
    scoringSettings.preset,
    league.scoring,
    league.scoringPresetId,
  )
  const scoring = String(scoringPreset ?? league.scoring ?? "").toLowerCase()
  const draftType = firstString(league.draftType, leagueSettings.draftType, settings.draftType, draftSettings.draftType)
  const numTeams = firstNumber(league.numTeams, league.leagueSize, settings.numTeams, settings.teamCount, settings.leagueSize) ?? 12
  return {
    sport: String(league.sport ?? "NFL"),
    leagueType: type,
    scoringPreset,
    draftType,
    numTeams,
    isSuperflex: firstBoolean(league.isSuperflex, league.superflex, settings.isSuperflex, flags.isSuperFlex, flags.isSuperflex),
    isPPR: scoring.includes("ppr") && !scoring.includes("half"),
    isHalfPPR: scoring.includes("half_ppr") || scoring.includes("half-ppr"),
    isStandard: scoring.includes("std") || scoring.includes("standard"),
    isIDP: firstBoolean(league.idp, settings.idp, flags.isIDP) || scoring.includes("idp"),
    isBestBall: type === 'best_ball' || (!confirmedType && (isBestBallSettings(league.settings) || league.bestBallMode === true)),
    isDynasty: variant.dynasty || (!confirmedType && firstBoolean(league.isDynasty, settings.isDynasty)),
    /*
     * 🛑 THIS READ WAS FALSE FOR 100% OF PRODUCTION LEAGUES. It used to test only
     * `leagueType.includes("keeper")`, and `leagueType` holds exactly five values across all
     * 225 imported Sleeper leagues — dynasty (110), redraft (100), guillotine (12), zombie (2),
     * survivor (1). None contains "keeper", so the substring could never match and Chimmy saw
     * every keeper league as a plain redraft.
     *
     * `settings.is_keeper` is the real signal, written by the provider mappers from the
     * provider's own type code (Sleeper `settings.type === 1`) and carried into the settings
     * blob by `buildImportedLeagueSettings`. The substring is kept as a fallback so a league
     * whose type a human confirms as keeper still reads true.
     */
    isKeeper: variant.keeper || (!confirmedType && firstBoolean(league.isKeeper, settings.is_keeper, settings.isKeeper)),
    playoffTeams: league.playoffTeams != null ? Number(league.playoffTeams) : null,
    // Fantrax never fills the column, so it read "week 14" for every imported Fantrax league.
    playoffWeekStart: fantraxPlayoffStart !== undefined
      ? fantraxPlayoffStart
      : firstNumber(league.playoffWeekStart, league.playoffStartWeek),
    rosterSlots: firstNumber(league.rosterSlots, league.rosterSize, rosterSettings.rosterSize, rosterSettings.totalSlots),
    benchSlots: firstNumber(league.benchSlots, rosterSettings.benchSlots),
    irSlots: league.irSlots != null ? Number(league.irSlots) : null,
    taxiSlots: league.taxiSlots != null ? Number(league.taxiSlots) : null,
    waiverType: String(league.waiverType ?? "") || null,
    faabBudget: firstNumber(league.faabBudget, league.waiverBudget),
    tradeDeadline: firstNumber(league.tradeDeadline, league.tradeDeadlineWeek),
    season: league.season != null ? Number(league.season) : currentSeason(),
  }
}

function buildSafeAnswerRules(
  sport: string,
  freshness: FantasyFreshnessReport | null,
  evidence: FantasyDataEvidenceSnapshot | null,
): string[] {
  const rules: string[] = [
    "Answer ONLY from facts in this grounding packet. Never invent player stats, ADP, projections, injuries, or headshots.",
    "For any factual claim about players, cite the data source and freshness tier from the evidence object.",
    "If evidence.dataAvailability is 'unavailable' or 'pending', do not cite any player data as current fact.",
    "Distinguish deterministic league settings (always accurate from DB) from provider-backed sports data (may be stale or missing).",
    "If asked about data quality, cite freshness.summary verbatim.",
    "Do not guess ADP values. If adp is null for a player, say ADP is not available for that player.",
    "Do not invent injury statuses. If injuryStatus is null, say injury status is unknown.",
    "For premium advice, always explain your evidence source and confidence level.",
    "If a user asks 'what data are you using?', cite the evidence object: provider, season, counts, lastFullSyncAt.",
  ]

  if (freshness) {
    rules.push(freshness.aiInstruction)
  }

  if (evidence?.dataAvailability === "unavailable") {
    rules.push(
      `No ${sport} player data is currently in the database. Do not cite player names, stats, ADP, or injuries from any external knowledge.`,
    )
  }

  if (sport === "NCAAF" || sport === "ncaaf") {
    rules.push(
      "NCAAF devy and C2C data is in beta. If player pool shows 'pending', explicitly tell the user the NCAAF data pipeline is not yet connected.",
      "Do not invent NCAAF player rankings, stats, or college production metrics.",
    )
  }

  return rules
}

function buildUnavailableList(
  evidence: FantasyDataEvidenceSnapshot | null,
  draft: LeagueGroundingDraft | null,
  managers: LeagueGroundingManager[] | null,
): string[] {
  const missing: string[] = []
  if (!evidence || evidence.dataAvailability === "unavailable") {
    missing.push("player pool data (no import has run)")
    missing.push("ADP rankings (no import has run)")
    missing.push("injury reports (no import has run)")
  } else if (evidence.dataAvailability === "pending") {
    missing.push("player data (import pending)")
  } else {
    if (evidence.players.count === 0) missing.push("player records")
    if (evidence.adp.count === 0) missing.push("ADP data")
    if (evidence.injuries.count === 0) missing.push("current injury reports")
    if (evidence.schedules.count === 0) missing.push("schedules")
    if (evidence.projections.count === 0) missing.push("fantasy projections")
    if (evidence.news.count === 0) missing.push("player news")
    if (evidence.weather.count === 0) missing.push("game weather")
    if (evidence.standings.count === 0) missing.push("standings/rankings")
  }
  if (!draft || draft.status === "unknown") {
    missing.push("draft status (no draft session found)")
  }
  // null and [] are different facts, and saying "no teams found" for a failed read is what
  // told Chimmy that every league in production was empty.
  if (managers == null) {
    missing.push("league managers (could not be loaded)")
  } else if (managers.length === 0) {
    missing.push("league managers (no teams found)")
  }
  return missing
}

// ─── DB loaders ───────────────────────────────────────────────────────────────

async function loadLeagueRow(leagueId: string): Promise<Record<string, unknown> | null> {
  try {
    return (await (prisma as any).league.findUnique({
      where: { id: leagueId },
      select: {
        id: true,
        name: true,
        sport: true,
        platform: true,
        leagueType: true,
        leagueSize: true,
        scoring: true,
        scoringPresetId: true,
        isDynasty: true,
        bestBallMode: true,
        rosterSize: true,
        status: true,
        season: true,
        settings: true,
        userId: true,
        playoffTeams: true,
        playoffStartWeek: true,
        irSlots: true,
        taxiSlots: true,
        waiverType: true,
        waiverBudget: true,
        tradeDeadlineWeek: true,
        leagueSettings: {
          select: {
            draftType: true,
          },
        },
      },
    })) ?? null
  } catch {
    return null
  }
}

/**
 * 🛑 THIS RETURNED `[]` FOR EVERY LEAGUE IN PRODUCTION, AND `[]` MEANS "loaded but empty"
 * (see the DESIGN note at the top of this file) — so Chimmy was told, on every
 * league-scoped turn of every one of 385 leagues, that the league had no managers.
 *
 * The cause was one name: `prisma.redraftMember` does not exist; the model is
 * `RedraftLeagueMember`. Reading `.findMany` off `undefined` throws SYNCHRONOUSLY, before
 * the `.catch(() => [])` chained to that call can attach, so the throw escaped into this
 * function's own try/catch and took the teams query — which had worked — down with it.
 *
 * Two changes, and the second matters as much as the first:
 *   1. the real model, the real role enum (`COMMISSIONER` | `MEMBER`), and user names
 *      fetched separately because `RedraftLeagueMember` has no `user` relation;
 *   2. a FAILURE now returns null, not []. "We could not load the managers" and "this
 *      league has no managers" are different sentences, and this packet already has a
 *      vocabulary for the difference.
 */
async function loadManagers(
  leagueId: string,
  viewerUserId: string,
): Promise<LeagueGroundingManager[] | null> {
  try {
    const teams = await (prisma as any).leagueTeam.findMany({
      where: { leagueId },
      select: {
        id: true,
        teamName: true,
        claimedByUserId: true,
        pointsFor: true,
        wins: true,
        losses: true,
        currentRank: true,
        isCommissioner: true,
        isCoCommissioner: true,
        role: true,
      },
      take: 30,
    }).catch(() => []) as Array<Record<string, unknown>>

    const members = await prisma.redraftLeagueMember
      .findMany({
        where: { leagueId },
        select: { userId: true, role: true },
        take: 30,
      })
      .catch(() => [] as Array<{ userId: string; role: string }>)

    const memberUserIds = [...new Set(members.map((m) => String(m.userId)).filter(Boolean))]
    const users = memberUserIds.length
      ? await prisma.appUser
          .findMany({
            where: { id: { in: memberUserIds } },
            select: { id: true, displayName: true, username: true },
          })
          .catch(() => [] as Array<{ id: string; displayName: string | null; username: string | null }>)
      : []
    const userById = new Map(users.map((u) => [u.id, u]))

    const memberMap = new Map<string, { role: string }>()
    for (const m of members) {
      if (m.userId) memberMap.set(String(m.userId), { role: String(m.role ?? "") })
    }

    return teams.map((t): LeagueGroundingManager => {
      const uid = String(t.claimedByUserId ?? "")
      const member = uid ? memberMap.get(uid) : undefined
      const user = uid ? userById.get(uid) : undefined
      // The stored enum is upper case (`COMMISSIONER` | `MEMBER`); the old comparison was
      // lower case and could never match even once the query worked.
      const role = String(member?.role ?? "").toUpperCase()
      return {
        userId: uid || `open:${t.id}`,
        displayName: String(user?.displayName ?? user?.username ?? (uid ? uid.slice(0, 8) : "Open slot")),
        teamName: t.teamName ? String(t.teamName) : null,
        isCommissioner: Boolean(t.isCommissioner) || role === "COMMISSIONER",
        isCoCommissioner: Boolean(t.isCoCommissioner) || role === "CO_COMMISSIONER",
        rank: t.currentRank != null ? Number(t.currentRank) : null,
        pointsFor: t.pointsFor != null ? Number(t.pointsFor) : null,
        wins: t.wins != null ? Number(t.wins) : null,
        losses: t.losses != null ? Number(t.losses) : null,
        isOpen: !uid,
      }
    })
  } catch {
    // Not loaded — the packet must say so rather than claim the league is empty.
    return null
  }
}

/** Ids out of a section that may hold strings or `{playerId|id}` objects. */
function idArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const entry of raw) {
    if (typeof entry === "string" || typeof entry === "number") {
      const id = String(entry).trim()
      if (id && id !== "0") out.push(id)
      continue
    }
    if (entry && typeof entry === "object") {
      const o = entry as Record<string, unknown>
      const id = String(o.playerId ?? o.id ?? "").trim()
      if (id) out.push(id)
    }
  }
  return out
}

/**
 * A roster id we could not put a name to.
 *
 * ⚠ NAMED EXPLICITLY RATHER THAN DROPPED OR GUESSED. Dropping it understates the roster —
 * the exact failure this fix exists to end — and passing the bare id as a name invites the
 * model to call a player "4034".
 */
function unnamedRosterPlayer(playerId: string): LeagueGroundingRosterPlayer {
  return {
    playerId,
    playerName: `Unidentified player (${playerId})`,
    position: "",
    team: null,
    injuryStatus: null,
    adp: null,
    projectedPoints: null,
    isStarter: false,
  }
}

/**
 * Names for bare roster ids.
 *
 * Two id spaces reach this: provider ids (Sleeper numerics on imports and on native pools
 * seeded from them) and the draft pool's synthetic `name:<Name>:<POS>:<TEAM>` fallback, which
 * carries its own name and needs no lookup.
 */
async function resolveRosterPlayerNames(
  ids: readonly string[],
  /** The league's sport. Sleeper ids are per sport (NFL and NBA both carry them); without it nothing is looked up. */
  sport: string | null | undefined,
): Promise<Map<string, LeagueGroundingRosterPlayer>> {
  const out = new Map<string, LeagueGroundingRosterPlayer>()
  const lookups: string[] = []

  for (const id of ids) {
    if (id.startsWith("name:")) {
      const [, name = "", position = "", team = ""] = id.split(":")
      out.set(id, {
        playerId: id,
        playerName: name.trim(),
        position: position.trim(),
        team: team.trim() || null,
        injuryStatus: null,
        adp: null,
        projectedPoints: null,
        isStarter: false,
      })
      continue
    }
    lookups.push(id)
  }

  if (lookups.length === 0) return out
  /*
   * 🛑 NO SPORT, NO LOOKUP. Sleeper numbers each sport separately — NFL 1466 is Travis Kelce, NBA
   * 1466 is JaVale McGee — so an unscoped read hands Chimmy whichever row is fresher. Leaving the
   * ids unnamed is honest; naming them from the wrong sport is not.
   */
  if (!sport || !String(sport).trim()) return out

  /*
   * 🛑 BY SLEEPER ID ONLY (`sleeperIdWhere`), never a bare id against `externalId`. These are
   * Sleeper ids, and Rolling Insights writes its own numbers into `externalId` across every sport:
   * Sleeper 9228 is Bryce Young; RI 9228 is Michael Tarquin (OT) and two college linemen. The old
   * `OR externalId` read matched all of them with no sport filter, so the roster Chimmy was handed
   * could name a quarterback as a lineman — and the impostors counted against `take`, crowding real
   * rows out of a large roster. See externalIdNamespace.ts for the measurement.
   */
  const rows = await prisma.sportsPlayer
    .findMany({
      where: sleeperIdWhere(lookups, String(sport)),
      select: { name: true, position: true, team: true, sleeperId: true, source: true },
      take: 400,
    })
    .catch(() => [] as Array<{
      name: string | null
      position: string | null
      team: string | null
      sleeperId: string | null
      source: string | null
    }>)

  const wanted = new Set(lookups)
  const fromSleeper = new Set<string>()
  for (const row of rows) {
    const name = String(row.name ?? "").trim()
    const id = String(row.sleeperId ?? "").trim()
    if (!name || !id || !wanted.has(id)) continue
    // One person can have a row per source. Sleeper's own row wins (its fields are fantasy-shaped);
    // otherwise the first named row.
    const isSleeper = row.source === "sleeper"
    if (out.has(id) && (fromSleeper.has(id) || !isSleeper)) continue
    out.set(id, {
      playerId: id,
      playerName: name,
      position: String(row.position ?? "").trim(),
      team: row.team ? String(row.team) : null,
      injuryStatus: null,
      adp: null,
      projectedPoints: null,
      isStarter: false,
    })
    if (isSleeper) fromSleeper.add(id)
  }

  return out
}

async function loadViewerRoster(
  leagueId: string,
  userId: string,
): Promise<LeagueGroundingRoster | null> {
  try {
    const team = await (prisma as any).leagueTeam.findFirst({
      where: {
        leagueId,
        OR: [
          { claimedByUserId: userId },
          { platformUserId: userId },
        ],
      },
      select: {
        teamName: true,
        externalId: true,
        platformUserId: true,
      },
    }).catch(() => null) as Record<string, unknown> | null

    const rosterOwnerIds = [
      userId,
      team?.platformUserId,
      team?.externalId,
    ]
      .map((value) => (typeof value === "string" ? value.trim() : ""))
      .filter(Boolean)

    const rosterSelect = { playerData: true, settings: true, league: { select: { platform: true, sport: true } } }
    /*
     * A manager who runs several teams here: the team above and the roster below are separate reads and
     * could describe two different teams. The roster is then the manager's first (a read:
     * lib/league/viewerTeams.ts) and the name is that roster's own team. One team: the original read.
     */
    const viewing = await resolveViewingRoster(leagueId, userId, null, { allowCoOwner: false }).catch(() => null)
    let ownTeamName: string | null = null
    let roster: any = null
    if (viewing && viewing.heldCount > 1) {
      roster = await (prisma as any).roster.findFirst({ where: { leagueId, id: viewing.rosterId }, select: rosterSelect }).catch(() => null)
      const own = await (prisma as any).leagueTeam.findFirst({ where: { leagueId, externalId: viewing.rosterId }, select: { teamName: true } }).catch(() => null)
      ownTeamName = own?.teamName ? String(own.teamName) : null
    }
    if (!roster) {
      roster = await (prisma as any).roster.findFirst({
        where: {
          leagueId,
          OR: rosterOwnerIds.map((platformUserId) => ({ platformUserId })),
        },
        select: rosterSelect,
      }).catch(() => null)
    }
    if (!roster) return null

    const parsePlayer = (p: unknown): LeagueGroundingRosterPlayer | null => {
      if (!p || typeof p !== "object") return null
      const r = p as Record<string, unknown>
      return {
        playerId: String(r.playerId ?? r.id ?? ""),
        playerName: String(r.name ?? r.playerName ?? ""),
        position: String(r.position ?? ""),
        team: r.team ? String(r.team) : null,
        injuryStatus: r.injuryStatus ? String(r.injuryStatus) : null,
        adp: r.adp != null ? Number(r.adp) : null,
        projectedPoints: r.projectedPoints != null ? Number(r.projectedPoints) : null,
        isStarter: Boolean(r.isStarter),
      }
    }

    /*
     * 🛑 `Array.isArray(roster.playerData)` MATCHED NOTHING IN PRODUCTION. `Roster.playerData`
     * is an OBJECT — `{ players: string[], starters: string[], taxi, reserve, lineup_sections }`
     * — with bare player ids, for native and imported leagues alike (`lib/core-app/myRoster.ts`
     * measured 0 of 1,094 rows as arrays). So this packet reported an empty roster for every
     * user, every turn, and `[]` here means "loaded but empty" rather than "unreadable".
     *
     * `rosterPlayerIds` is the shared reader for that blob, already tolerant of every shape
     * this table has held: id sections, `lineup_sections`, bare strings, and objects. The old
     * array-of-objects path is kept because those entries carry names of their own.
     */
    // An ESPN roster is read in Sleeper ids (translated; an id with no identity dropped, since ESPN
    // 12483 Stafford IS Sleeper's 12483 Jack Bech). Any other foreign roster keeps its raw ids for
    // display, and `lookupable` below keeps them out of every Sleeper-id lookup — as does a native
    // league of another sport (a native NHL roster holds Rolling Insights ids; 49 of 72 on production
    // league d41382f9… read as NFL strangers by `sleeperId`, so Chimmy was told A.J. Greer was a WR).
    const platform = roster.league?.platform
    const sport = roster.league?.sport != null ? String(roster.league.sport) : null
    const readable = await sleeperReadablePlayerDataOf(platform, roster.playerData, sport)
    const playerData = (rosterIdSpaceOf(platform, sport) === "espn" ? readable : roster.playerData) as unknown
    const allPlayers: LeagueGroundingRosterPlayer[] = []
    if (Array.isArray(playerData)) {
      for (const p of playerData) {
        const parsed = parsePlayer(p)
        if (parsed && parsed.playerId) allPlayers.push(parsed)
      }
    }

    const named = new Set(allPlayers.map((p) => p.playerId))
    const idsNeedingNames = rosterPlayerIds(playerData).filter((id) => !named.has(id))
    // A Fleaflicker/MFL/Fantrax/Yahoo id collides with real Sleeper ids, so it is never looked up as
    // one: it stays on the roster, honestly unidentified, rather than named as a stranger.
    const lookupable = new Set(rosterPlayerIds(readable))
    if (idsNeedingNames.length > 0) {
      const identities = await resolveRosterPlayerNames(idsNeedingNames.filter((id) => lookupable.has(id)), sport)
      for (const id of idsNeedingNames) allPlayers.push(identities.get(id) ?? unnamedRosterPlayer(id))
    }

    const rosterSettings = asRecord(roster.settings)
    const blob = playerData && typeof playerData === "object" && !Array.isArray(playerData)
      ? (playerData as Record<string, unknown>)
      : {}
    const lineupSections = asRecord(blob.lineup_sections ?? blob.lineupSections)
    const starterIds = new Set<string>([
      ...idArray(rosterSettings.starters),
      ...idArray(blob.starters),
      ...idArray(lineupSections.starters),
    ])

    return {
      userId,
      teamName: ownTeamName ?? (team?.teamName ? String(team.teamName) : null),
      idSpace: rosterIdSpaceOf(platform, sport) === "other" ? "other" : "sleeper",
      starters: allPlayers.filter((p) => starterIds.has(p.playerId) || p.isStarter),
      bench: allPlayers.filter((p) => !starterIds.has(p.playerId) && !p.isStarter),
    }
  } catch {
    return null
  }
}

async function loadDraftStatus(leagueId: string): Promise<LeagueGroundingDraft | null> {
  try {
    const session = await (prisma as any).draftSession.findFirst({
      where: { leagueId },
      orderBy: { createdAt: "desc" },
      select: {
        status: true,
        currentRoundNum: true,
        nextOverallPick: true,
        draftType: true,
        completedAt: true,
      },
    }).catch(() => null)

    if (!session) return { status: "pre_draft", type: null, round: null, pick: null, completedAt: null }

    const rawStatus = String(session.status ?? "")
    const status: LeagueGroundingDraft["status"] =
      rawStatus === "in_progress" ? "in_progress"
      : rawStatus === "completed" ? "completed"
      : rawStatus === "pre_draft" ? "pre_draft"
      : "unknown"

    return {
      status,
      type: session.draftType ? String(session.draftType) : null,
      round: session.currentRoundNum != null ? Number(session.currentRoundNum) : null,
      pick: session.nextOverallPick != null ? Number(session.nextOverallPick) : null,
      completedAt:
        session.completedAt instanceof Date
          ? session.completedAt.toISOString()
          : typeof session.completedAt === "string"
            ? session.completedAt
            : null,
    }
  } catch {
    return null
  }
}

async function loadPlayerPoolSummary(
  sport: string,
  season: number,
): Promise<LeagueGroundingPlayerPoolSummary | null> {
  try {
    const [players, adpRows] = await Promise.all([
      (prisma as any).sportsPlayerRecord.findMany({
        where: { sport },
        select: {
          id: true,
          name: true,
          position: true,
          team: true,
          adp: true,
          injuryStatus: true,
          dataSource: true,
        },
        orderBy: [{ adp: "asc" }, { name: "asc" }],
        take: 500,
      }).catch(() => []) as Promise<Array<Record<string, unknown>>>,
      (prisma as any).adpDataRecord.findMany({
        where: { sport, season },
        select: {
          playerId: true,
          playerName: true,
          position: true,
          team: true,
          adp: true,
          source: true,
        },
        orderBy: { adp: "asc" },
        distinct: ["playerId"],
        take: 30,
      }).catch(() => []) as Promise<Array<Record<string, unknown>>>,
    ])

    if (players.length === 0) return null

    const byPosition: Record<string, number> = {}
    let missingAdp = 0
    let missingProj = 0
    const playerById = new Map<string, Record<string, unknown>>()
    const playerByName = new Map<string, Record<string, unknown>>()

    for (const p of players) {
      const pos = String(p.position ?? "FLEX")
      byPosition[pos] = (byPosition[pos] ?? 0) + 1
      if (p.adp == null) missingAdp++
      missingProj++ // projections not in SportsPlayerRecord yet
      if (p.id) playerById.set(String(p.id), p)
      if (p.name) playerByName.set(String(p.name).trim().toLowerCase(), p)
    }

    let topAdp = players
      .filter((p) => p.adp != null)
      .slice(0, 30)
      .map((p) => ({
        playerName: String(p.name ?? ""),
        position: String(p.position ?? ""),
        team: p.team ? String(p.team) : null,
        adp: Number(p.adp),
        injuryStatus: p.injuryStatus ? String(p.injuryStatus) : null,
      }))

    if (topAdp.length === 0 && adpRows.length > 0) {
      topAdp = adpRows.map((row) => {
        const player =
          playerById.get(String(row.playerId ?? "")) ??
          playerByName.get(String(row.playerName ?? "").trim().toLowerCase())
        return {
          playerName: String(row.playerName ?? player?.name ?? ""),
          position: String(row.position ?? player?.position ?? ""),
          team: row.team ? String(row.team) : player?.team ? String(player.team) : null,
          adp: Number(row.adp),
          injuryStatus: player?.injuryStatus ? String(player.injuryStatus) : null,
        }
      })
    }

    const dataSource =
      players[0]?.dataSource ? String(players[0].dataSource)
      : adpRows[0]?.source ? String(adpRows[0].source)
      : null

    return {
      totalAvailable: players.length,
      byPosition,
      topAdpPlayers: topAdp,
      missingAdpCount: missingAdp,
      missingProjectionCount: missingProj,
      dataSource,
    }
  } catch {
    return null
  }
}

async function loadFantasyData(sport: string, season: number): Promise<LeagueGroundingPacket["fantasyData"]> {
  try {
    const [playerCount, adpCount, injuryCount, scheduleCount, topInjuries] = await Promise.all([
      (prisma as any).sportsPlayerRecord.count({ where: { sport } }).catch(() => 0) as Promise<number>,
      (prisma as any).adpDataRecord.count({ where: { sport } }).catch(() => 0) as Promise<number>,
      // Injury freshness comes from the canonical port. injury_report_records was
      // orphaned when the cron moved to sports_injuries and froze at 2026-04-28,
      // so both this count and the list below described a dead table while the
      // packet reported hasInjuryData: true.
      listInjuryFacts({ sport, limit: 200, designationsOnly: true })
        .then((l) => (l.facts ?? []).filter((f) => !f.stale).length)
        .catch(() => 0) as Promise<number>,
      (prisma as any).sportsGame.count({ where: { sport, season } }).catch(() => 0) as Promise<number>,
      listInjuryFacts({
        sport,
        statuses: ["Out", "Doubtful", "Questionable"],
        limit: 20,
      })
        .then((l) =>
          (l.facts ?? [])
            .filter((f) => !f.stale)
            .map((f) => ({ playerName: f.playerName, team: f.team, status: f.status }))
        )
        .catch(() => []) as Promise<Array<Record<string, unknown>>>,
    ])

    return {
      hasPlayerData: Number(playerCount) > 0,
      hasAdpData: Number(adpCount) > 0,
      hasInjuryData: Number(injuryCount) > 0,
      hasScheduleData: Number(scheduleCount) > 0,
      playerCount: Number(playerCount),
      adpCount: Number(adpCount),
      injuryCount: Number(injuryCount),
      topInjuries: topInjuries.map((i) => ({
        playerName: String(i.playerName ?? ""),
        team: i.team ? String(i.team) : null,
        status: String(i.status ?? ""),
        position: "",
      })),
    }
  } catch {
    return null
  }
}

// ─── Public builder ────────────────────────────────────────────────────────────

function toIso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value
  }
  return null
}

function compactProviderHealth(
  report: FantasyProviderHealthReport | null,
): LeagueGroundingPacket["providerHealth"] {
  if (!report) return null
  return {
    sport: report.sport,
    counts: report.counts,
    lastSyncedAt: report.lastSyncedAt,
    missingEnv: report.missingEnv,
    stale: report.stale,
    errors: report.errors.slice(0, 5),
    warnings: report.warnings.slice(0, 12),
    providers: report.providers.map((provider) => ({
      id: provider.id,
      priority: provider.priority,
      configured: provider.configured,
      status: provider.status,
      lastSuccessfulImport: provider.lastSuccessfulImport,
      freshness: provider.freshness,
    })),
    domains: report.domains.map((domain) => ({
      domain: domain.domain,
      count: domain.count,
      lastSyncedAt: domain.lastSyncedAt,
      freshness: domain.freshness,
      status: domain.status,
      evidenceReturnedToAI: domain.evidenceReturnedToAI,
    })),
  }
}

async function loadNewsDigest(sport: string): Promise<LeagueGroundingPacket["newsDigest"]> {
  try {
    const [playerNews, sportsNews] = await Promise.all([
      (prisma as any).playerNewsRecord.findMany({
        where: { sport },
        select: { headline: true, playerName: true, team: true, source: true, publishedAt: true, impact: true },
        orderBy: { publishedAt: "desc" },
        take: 8,
      }).catch(() => []) as Promise<Array<Record<string, unknown>>>,
      (prisma as any).sportsNews.findMany({
        where: { sport },
        select: { title: true, playerName: true, team: true, source: true, publishedAt: true, category: true },
        orderBy: { publishedAt: "desc" },
        take: 8,
      }).catch(() => []) as Promise<Array<Record<string, unknown>>>,
    ])

    const rows = [
      ...playerNews.map((row) => ({
        headline: String(row.headline ?? ""),
        playerName: row.playerName ? String(row.playerName) : null,
        team: row.team ? String(row.team) : null,
        source: row.source ? String(row.source) : null,
        publishedAt: toIso(row.publishedAt),
        impact: row.impact ? String(row.impact) : null,
      })),
      ...sportsNews.map((row) => ({
        headline: String(row.title ?? ""),
        playerName: row.playerName ? String(row.playerName) : null,
        team: row.team ? String(row.team) : null,
        source: row.source ? String(row.source) : null,
        publishedAt: toIso(row.publishedAt),
        impact: row.category ? String(row.category) : null,
      })),
    ]
      .filter((row) => row.headline)
      .sort((a, b) => Date.parse(b.publishedAt ?? "0") - Date.parse(a.publishedAt ?? "0"))
      .slice(0, 8)

    return rows.length > 0 ? rows : null
  } catch {
    return null
  }
}

async function loadWeatherEvidence(sport: string): Promise<LeagueGroundingPacket["weatherEvidence"]> {
  try {
    const rows = await (prisma as any).weatherCache.findMany({
      where: { sport },
      select: {
        eventId: true,
        forecastForTime: true,
        conditionLabel: true,
        temperatureF: true,
        windSpeedMph: true,
        isIndoor: true,
        isDome: true,
        roofClosed: true,
        dataSource: true,
      },
      orderBy: { fetchedAt: "desc" },
      take: 8,
    }).catch(() => []) as Array<Record<string, unknown>>

    const mapped = rows.map((row) => ({
      eventId: row.eventId ? String(row.eventId) : null,
      forecastForTime: toIso(row.forecastForTime),
      condition: row.conditionLabel ? String(row.conditionLabel) : null,
      temperatureF: row.temperatureF != null ? Number(row.temperatureF) : null,
      windSpeedMph: row.windSpeedMph != null ? Number(row.windSpeedMph) : null,
      isIndoor: Boolean(row.isIndoor || row.isDome || row.roofClosed),
      source: row.dataSource ? String(row.dataSource) : null,
    }))
    return mapped.length > 0 ? mapped : null
  } catch {
    return null
  }
}

async function loadScheduleSummary(
  sport: string,
  season: number,
): Promise<LeagueGroundingPacket["scheduleSummary"]> {
  try {
    const now = new Date()
    const [gameCount, upcomingCount, completedCount, latest] = await Promise.all([
      (prisma as any).sportsGame.count({ where: { sport, season } }).catch(() => 0) as Promise<number>,
      (prisma as any).sportsGame.count({ where: { sport, season, startTime: { gte: now } } }).catch(() => 0) as Promise<number>,
      (prisma as any).sportsGame.count({
        where: {
          sport,
          season,
          OR: [
            { homeScore: { not: null } },
            { awayScore: { not: null } },
            { status: { in: ["final", "Final", "completed", "Completed"] } },
          ],
        },
      }).catch(() => 0) as Promise<number>,
      (prisma as any).sportsGame.findFirst({
        where: { sport, season },
        select: { fetchedAt: true },
        orderBy: { fetchedAt: "desc" },
      }).catch(() => null) as Promise<Record<string, unknown> | null>,
    ])

    return {
      gameCount: Number(gameCount),
      upcomingCount: Number(upcomingCount),
      completedCount: Number(completedCount),
      lastSyncedAt: toIso(latest?.fetchedAt),
    }
  } catch {
    return null
  }
}

async function loadStandingsSummary(
  sport: string,
): Promise<LeagueGroundingPacket["standingsSummary"]> {
  try {
    const sportUpper = sport.toUpperCase()
    const sportLower = sport.toLowerCase()
    const standingsCacheWhere = {
      OR: [
        { cacheKey: { startsWith: `${sportUpper}:standings:` } },
        { cacheKey: { startsWith: `${sportLower}:standings:` } },
      ],
    }
    const [rowCount, latest] = await Promise.all([
      (prisma as any).sportsDataCache.count({
        where: standingsCacheWhere,
      }).catch(() => 0) as Promise<number>,
      (prisma as any).sportsDataCache.findFirst({
        where: standingsCacheWhere,
        select: { createdAt: true },
        orderBy: { createdAt: "desc" },
      }).catch(() => null) as Promise<Record<string, unknown> | null>,
    ])
    return {
      available: Number(rowCount) > 0,
      rowCount: Number(rowCount),
      lastSyncedAt: toIso(latest?.createdAt),
      source: Number(rowCount) > 0 ? "sports_data_cache" : null,
    }
  } catch {
    return null
  }
}

export async function buildLeagueSportsGroundingPacket(args: {
  leagueId: string
  userId: string
  sport?: string
  season?: number
}): Promise<LeagueGroundingPacket> {
  const { leagueId, userId } = args
  const builtAt = new Date().toISOString()

  const leagueRow = await loadLeagueRow(leagueId)
  const sport = String(args.sport ?? leagueRow?.sport ?? "NFL").toUpperCase()
  const season = args.season ?? (leagueRow?.season ? Number(leagueRow.season) : currentSeason())

  const [
    managers,
    viewerRoster,
    draft,
    playerPool,
    fantasyData,
    evidence,
    providerHealthReport,
    newsDigest,
    weatherEvidence,
    scheduleSummary,
    standingsSummary,
  ] = await Promise.all([
    loadManagers(leagueId, userId),
    loadViewerRoster(leagueId, userId),
    loadDraftStatus(leagueId),
    loadPlayerPoolSummary(sport, season),
    loadFantasyData(sport, season),
    loadFantasyDataEvidence({ sport, season }),
    loadFantasyProviderHealth({ sport, season }).catch(() => null),
    loadNewsDigest(sport),
    loadWeatherEvidence(sport),
    loadScheduleSummary(sport, season),
    loadStandingsSummary(sport),
  ])

  const freshness = evidence ? computeFantasyFreshness(evidence) : null
  const providerHealth = compactProviderHealth(providerHealthReport)

  const settings = leagueRow ? resolveSettings(leagueRow) : null

  const managerList = managers ?? []
  const commissionerMember = managerList.find((m) => m.isCommissioner)
  const isCommissioner = commissionerMember?.userId === userId
  const isCoCommissioner = managerList.find((m) => m.isCoCommissioner && m.userId === userId) != null
  const openSlots = managerList.filter((m) => m.isOpen).length
  const totalSlots = settings?.numTeams ?? managerList.length

  const unavailable = buildUnavailableList(evidence, draft, managers)
  const safeAnswerRules = buildSafeAnswerRules(sport, freshness, evidence)

  return {
    sport,
    leagueId,
    userId,
    season,
    builtAt,
    leagueContext: {
      name: leagueRow?.name ? String(leagueRow.name) : null,
      isCommissioner,
      isCoCommissioner,
      openSlots,
      totalSlots,
      status: leagueRow?.status ? String(leagueRow.status) : null,
    },
    settings,
    managers: managers && managers.length > 0 ? managers : null,
    rosters: viewerRoster ? [viewerRoster] : null,
    draft,
    playerPool,
    fantasyData,
    evidence,
    freshness,
    providerHealth,
    newsDigest,
    weatherEvidence,
    scheduleSummary,
    standingsSummary,
    unavailable,
    safeAnswerRules,
  }
}

/**
 * Serialize the grounding packet to the compact JSON string injected into AI prompts.
 * Enforcement fields are promoted to the top so the model sees them first.
 */
export function serializeLeagueGroundingForPrompt(packet: LeagueGroundingPacket): string {
  const { safeAnswerRules, unavailable, freshness, evidence, ...rest } = packet
  return JSON.stringify({
    _notice: "LEAGUE GROUNDING PACKET — only cite facts in this object. Never invent numbers.",
    _source: freshness?.summary ?? "Data freshness unknown.",
    _missing: unavailable,
    _rules: safeAnswerRules,
    freshness,
    evidence: evidence
      ? {
          dataAvailability: evidence.dataAvailability,
          playerCount: evidence.players.count,
          adpCount: evidence.adp.count,
          injuryCount: evidence.injuries.count,
          scheduleCount: evidence.schedules.count,
          teamCount: evidence.teams.count,
          scoreCount: evidence.scores.count,
          standingsCount: evidence.standings.count,
          newsCount: evidence.news.count,
          weatherCount: evidence.weather.count,
          projectionCount: evidence.projections.count,
          fantasyValueCount: evidence.fantasyValues.count,
          depthChartCount: evidence.depthCharts.count,
          seasonStatCount: evidence.seasonStats.count,
          gameLogCount: evidence.gameLogs.count,
          idpStatCount: evidence.idpStats.count,
          lastFullSyncAt: evidence.lastFullSyncAt,
          missingEnv: evidence.missingEnv,
          warnings: evidence.warnings,
        }
      : null,
    ...rest,
  })
}

function domainStatusLine(
  label: string,
  domain: { count: number; lastImportedAt?: string | null; provider?: string | null } | null | undefined,
): string {
  if (!domain) return `${label}: unavailable`
  const provider = domain.provider ? ` via ${domain.provider}` : ""
  const updated = domain.lastImportedAt ? `, updated ${domain.lastImportedAt}` : ""
  return `${label}: ${domain.count} row(s)${provider}${updated}`
}

export function buildLeagueDataUsageAnswer(packet: LeagueGroundingPacket): string {
  const settings = packet.settings
  const evidence = packet.evidence
  const leagueContext = packet.leagueContext
  const managerCount = packet.managers?.length ?? 0
  const openSlots = leagueContext.openSlots
  const commissionerStatus = leagueContext.isCommissioner
    ? "you are commissioner"
    : leagueContext.isCoCommissioner
      ? "you are co-commissioner"
      : "you are not marked as commissioner"

  const settingLine = settings
    ? [
        `Sport ${settings.sport}`,
        `format ${settings.leagueType}`,
        settings.scoringPreset ? `scoring ${settings.scoringPreset}` : null,
        settings.draftType ? `draft ${settings.draftType}` : null,
        `${settings.numTeams} teams`,
      ].filter(Boolean).join(", ")
    : `Sport ${packet.sport}; league settings were not loaded from DB.`

  const domains = evidence
    ? [
        domainStatusLine("players", evidence.players),
        domainStatusLine("ADP", evidence.adp),
        domainStatusLine("projections", evidence.projections),
        domainStatusLine("injuries", evidence.injuries),
        domainStatusLine("news", evidence.news),
        domainStatusLine("weather", evidence.weather),
        domainStatusLine("schedules", evidence.schedules),
        domainStatusLine("standings", evidence.standings),
      ]
    : ["provider-backed player data: unavailable"]

  const providerSummary = packet.providerHealth
    ? `Provider freshness: ${packet.freshness?.summary ?? "unknown"} Last synced: ${packet.providerHealth.lastSyncedAt ?? "unknown"}.`
    : `Provider freshness: ${packet.freshness?.summary ?? "unknown"}.`

  const missing = packet.unavailable.length > 0
    ? `Missing or stale domains: ${packet.unavailable.join(", ")}.`
    : "No missing domains are flagged in the current grounding packet."

  return [
    `I am using deterministic league settings from the AllFantasy database: ${settingLine}.`,
    `League context: ${managerCount} manager slot(s), ${openSlots} open slot(s), ${commissionerStatus}.`,
    `Player/provider data status: ${domains.join("; ")}.`,
    providerSummary,
    missing,
    "I will treat league settings as authoritative when leagueId is present, but I will label provider-backed player, injury, news, weather, schedule, standings, ADP, and projection data as missing or stale when the evidence says so.",
  ].join("\n")
}
