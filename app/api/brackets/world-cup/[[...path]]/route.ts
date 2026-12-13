import { NextResponse } from "next/server"
import { randomInt } from "node:crypto"
import { z } from "zod"
import { isAuthorizedRequest } from "@/lib/adminAuth"
import { prisma } from "@/lib/prisma"
import { trackMetaServerEvent } from "@/lib/meta-capi"
import {
  createAdditionalWorldCupInvite,
  createWorldCupBracketChallenge,
  getWorldCupChallengeByInvite,
  getWorldCupChallengeIntegrityReport,
  getWorldCupChallengeView,
  joinWorldCupChallengeByInvite,
  recalculateWorldCupChallenge,
  saveWorldCupPicks,
  syncAllOpenWorldCupChallenges,
  syncWorldCupChallenge,
  updateWorldCupChallengeSettings,
} from "@/lib/world-cup"
import {
  buildWorldCupBracketLeadMetaEvent,
  buildWorldCupPoolLeadMetaEvent,
} from "@/lib/world-cup/worldCupMetaEvents"
import { userHasWorldCupCommissionerAccess } from "@/lib/world-cup/worldCupCommissionerAccess"
import { syncWorldCupProviderGroupStandings } from "@/lib/world-cup/worldCupGroupStageResultService"
import {
  syncWorldCupFixtures,
  syncWorldCupLiveScores,
} from "@/lib/world-cup/worldCupDataSyncService"
import { revalidateWorldCupJoinSurfaces } from "@/lib/world-cup/worldCupRevalidation"
import {
  notifyWorldCupLeaderboardUpdated,
  notifyWorldCupResultsUpdated,
} from "@/lib/world-cup/worldCupNotifications"
import {
  assertWorldCupCreateModeAccess,
  assertWorldCupAdminManager,
  assertWorldCupManager,
  assertWorldCupSimulationAccess,
  getWorldCupAdminState,
  getWorldCupApiUser,
  requireWorldCupApiUser,
  worldCupProviderSyncErrorResponse,
  worldCupChallengeParamsSchema,
  worldCupInviteParamsSchema,
} from "../_utils"
import { runWorldCupDiagnostics } from "@/lib/world-cup/worldCupDiagnosticsService"
import {
  loadWorldCupTestFixtures,
  resetWorldCupSimulation,
  simulateWorldCupMatchResult,
  simulateWorldCupRound,
  simulateWorldCupTournament,
} from "@/lib/world-cup/worldCupSimulationService"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type WorldCupRouteContext = {
  params: Promise<{ path?: string[] }>
}

const createWorldCupChallengeSchema = z.object({
  name: z.string().trim().min(2).max(80),
  seasonYear: z.coerce.number().int().min(2026).max(2100).default(2026),
  visibility: z.enum(["public", "private"]).default("private"),
  pickLockStrategy: z.enum(["per_match", "tournament_start"]).default("tournament_start"),
  pickLockAt: z.string().datetime().nullable().optional(),
  knockoutMode: z.enum(["predictive", "reseeded", "knockout_only"]).optional(),
  includeThirdPlace: z.boolean().optional(),
  isTestMode: z.boolean().optional(),
  simulationEnabled: z.boolean().optional(),
  seedTestFixtures: z.boolean().optional(),
  loadTestFixtures: z.boolean().optional(),
  useTestFixtures: z.boolean().optional(),
  scoring: z
    .object({
      roundOf32Points: z.number().int().min(0).optional(),
      roundOf16Points: z.number().int().min(0).optional(),
      quarterFinalPoints: z.number().int().min(0).optional(),
      semiFinalPoints: z.number().int().min(0).optional(),
      finalPoints: z.number().int().min(0).optional(),
      championBonusPoints: z.number().int().min(0).optional(),
      thirdPlacePoints: z.number().int().min(0).nullable().optional(),
    })
    .optional(),
})

const patchWorldCupChallengeSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  visibility: z.enum(["public", "private"]).optional(),
  pickLockStrategy: z.enum(["per_match", "tournament_start"]).optional(),
  pickLockAt: z.string().datetime().nullable().optional(),
  status: z.enum(["setup", "open", "locked", "live", "final"]).optional(),
})

const saveWorldCupPicksSchema = z.object({
  picks: z
    .array(
      z.object({
        matchId: z.string().min(1),
        selectedTeamId: z.string().nullable().optional(),
        selectedSlotKey: z.string().nullable().optional(),
      })
    )
    .min(1)
    .max(64),
})

const createInviteSchema = z.object({
  maxUses: z.coerce.number().int().positive().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
})

const syncWorldCupSchema = z.object({
  challengeId: z.string().min(1).optional(),
})

const adminProviderSyncSchema = z.object({
  provider: z.enum(["mock", "apifootball", "sportsdata", "manual"]).optional().default("mock"),
  seasonYear: z.coerce.number().int().min(2022).max(2030).optional().default(2026),
})

const adminSyncFixturesSchema = adminProviderSyncSchema.extend({
  dryRun: z.boolean().optional().default(false),
})

const adminSyncLiveSchema = adminProviderSyncSchema.extend({
  useLegacySingleProvider: z.boolean().optional().default(false),
  dryRun: z.boolean().optional().default(false),
  recalculate: z.boolean().optional().default(true),
})

const adminLoadTestFixturesSchema = z.object({
  confirmTestFixtures: z.literal(true),
  dryRun: z.boolean().optional().default(false),
})

const adminSimulateMatchSchema = z.object({
  matchId: z.string().min(1),
  winnerTeamId: z.string().min(1).nullable().optional(),
  homeScore: z.number().int().min(0).max(20).nullable().optional(),
  awayScore: z.number().int().min(0).max(20).nullable().optional(),
  elapsedMinute: z.number().int().min(0).max(180).nullable().optional(),
  dryRun: z.boolean().optional().default(false),
  status: z.enum(["scheduled", "live", "final"]).optional().default("final"),
  confirmSimulation: z.literal(true),
})

const adminSimulateRoundSchema = z.object({
  round: z.enum(["round_of_32", "round_of_16", "quarterfinal", "semifinal", "third_place", "final"]),
  strategy: z.enum(["random", "higher_seed", "home", "away"]),
  dryRun: z.boolean().optional().default(false),
  confirmSimulation: z.literal(true),
})

const adminSimulateTournamentSchema = z.object({
  strategy: z.enum(["random", "higher_seed", "home", "away"]),
  dryRun: z.boolean().optional().default(false),
  confirmSimulation: z.literal(true),
})

const adminResetSimulationSchema = z.object({
  confirmSimulationReset: z.literal(true),
  dryRun: z.boolean().optional().default(false),
})

function notFound() {
  return NextResponse.json({ error: "Route not found" }, { status: 404 })
}

async function getPath(context: WorldCupRouteContext) {
  return (await context.params).path ?? []
}

async function createChallenge(request: Request) {
  const auth = await requireWorldCupApiUser()
  if (!auth.ok) return auth.response

  const body = await request.json().catch(() => ({}))
  const parsed = createWorldCupChallengeSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const modeAccess = await assertWorldCupCreateModeAccess(request, auth.user, body)
  if (!modeAccess.ok) return modeAccess.response
  const knockoutMode = parsed.data.knockoutMode ?? "predictive"
  const advancedCreateMode =
    parsed.data.pickLockStrategy !== "tournament_start" ||
    knockoutMode !== "predictive"
  if (advancedCreateMode && !modeAccess.isAdmin) {
    const hasAfCommissioner = await userHasWorldCupCommissionerAccess(
      auth.user.id,
      auth.user.email ?? null
    )
    if (!hasAfCommissioner) {
      return NextResponse.json(
        {
          error: "AF Commissioner is required for custom World Cup lock rules and advanced bracket formats.",
          upgrade: true,
          upgradePath: "/commissioner-upgrade?feature=advanced_scoring",
        },
        { status: 403 }
      )
    }
  }

  const result = await createWorldCupBracketChallenge({
    user: auth.user,
    name: parsed.data.name,
    seasonYear: parsed.data.seasonYear,
    visibility: parsed.data.visibility,
    pickLockStrategy: parsed.data.pickLockStrategy,
    pickLockAt: parsed.data.pickLockAt ? new Date(parsed.data.pickLockAt) : null,
    knockoutMode,
    includeThirdPlace: knockoutMode === "knockout_only" ? false : parsed.data.includeThirdPlace,
    isTestMode: parsed.data.isTestMode ?? parsed.data.seedTestFixtures ?? parsed.data.loadTestFixtures ?? parsed.data.useTestFixtures ?? false,
    simulationEnabled: parsed.data.simulationEnabled ?? false,
    seedTestFixtures:
      parsed.data.seedTestFixtures ??
      parsed.data.loadTestFixtures ??
      parsed.data.useTestFixtures ??
      parsed.data.isTestMode ??
      parsed.data.simulationEnabled ??
      false,
    scoring: parsed.data.scoring,
  })

  const challengeId = result.challengeId ?? (result as { id?: string }).id
  if (!challengeId) {
    console.error("[world-cup/create] service returned no challengeId", result)
    return NextResponse.json({ error: "Bracket created but ID could not be determined. Please refresh." }, { status: 500 })
  }
  const firstEntry = (prisma as any).worldCupBracketEntry?.findFirst
    ? await prisma.worldCupBracketEntry.findFirst({
        where: { challengeId, userId: auth.user.id },
        orderBy: { createdAt: "asc" },
        select: { id: true, name: true },
      }).catch(() => null)
    : null
  const poolMetaEvent = buildWorldCupPoolLeadMetaEvent({
    challengeId,
    poolName: parsed.data.name,
    seasonYear: parsed.data.seasonYear,
    visibility: parsed.data.visibility,
  })
  const bracketMetaEvent = firstEntry
    ? buildWorldCupBracketLeadMetaEvent({
        challengeId,
        entryId: firstEntry.id,
        entryName: firstEntry.name,
        poolName: parsed.data.name,
      })
    : null

  await Promise.all(
    [poolMetaEvent, bracketMetaEvent].filter(Boolean).map((event) =>
      trackMetaServerEvent({
        eventName: event!.eventName,
        eventId: event!.eventId,
        customData: event!.customData,
        email: auth.user.email ?? null,
        userId: auth.user.id,
        request,
        source: "world_cup_catchall_create",
      }).catch((metaError) => {
        console.warn("[world-cup/create] Meta Lead failed:", metaError)
      })
    )
  )
  return NextResponse.json({
    ok: true,
    challengeId,
    id: challengeId,
    inviteCode: result.inviteCode,
    inviteUrl: result.inviteUrl,
    challenge: { id: challengeId },
    metaEvents: {
      worldCupPool: poolMetaEvent,
      worldCupBracket: bracketMetaEvent,
    },
  })
}

async function getLiveMatches() {
  try {
    const matches = await (prisma as any).worldCupBracketMatch.findMany({
      where: { status: { in: ["live", "halftime"] } },
      orderBy: [{ startsAt: "asc" }, { matchNumber: "asc" }],
      take: 20,
      select: {
        id: true,
        challengeId: true,
        round: true,
        matchNumber: true,
        homeTeamName: true,
        awayTeamName: true,
        homeScore: true,
        awayScore: true,
        status: true,
        startsAt: true,
      },
    })

    return NextResponse.json({ matches })
  } catch (error) {
    console.error("[world-cup/live] failed to load live matches", error)
    return NextResponse.json({ matches: [] })
  }
}

async function syncChallenges(request: Request) {
  const user = await getWorldCupApiUser()
  const isAdmin = Boolean(isAuthorizedRequest(request) || (await getWorldCupAdminState(request, user)))
  if (!isAdmin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const body = await request.json().catch(() => ({}))
  const parsed = syncWorldCupSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  if (parsed.data.challengeId) {
    const result = await syncWorldCupChallenge(parsed.data.challengeId)
    return NextResponse.json({ ok: true, ...result })
  }

  const results = await syncAllOpenWorldCupChallenges()
  return NextResponse.json({ ok: true, results })
}

async function getInvite(inviteCode: string) {
  const params = worldCupInviteParamsSchema.safeParse({ inviteCode })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid invite code" }, { status: 400 })
  }

  const invite = await getWorldCupChallengeByInvite(params.data.inviteCode)
  if (!invite) {
    return NextResponse.json({ error: "Invite not found" }, { status: 404 })
  }

  return NextResponse.json({ invite })
}

async function joinInvite(request: Request, inviteCode: string) {
  const auth = await requireWorldCupApiUser()
  if (!auth.ok) return auth.response

  const params = worldCupInviteParamsSchema.safeParse({ inviteCode })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid invite code" }, { status: 400 })
  }

  const body = await request.json().catch(() => ({}))
  const joinPassword =
    typeof (body as { joinPassword?: unknown }).joinPassword === "string"
      ? (body as { joinPassword: string }).joinPassword
      : undefined

  try {
    const result = await joinWorldCupChallengeByInvite({
      inviteCode: params.data.inviteCode,
      user: auth.user,
      joinPassword,
    })
    revalidateWorldCupJoinSurfaces({
      challengeId: result.challengeId,
      inviteCode: params.data.inviteCode,
    })
    return NextResponse.json({ ok: true, ...result })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to join bracket"
    return NextResponse.json({ error: message }, { status: 400 })
  }
}

async function getChallenge(request: Request, challengeId: string) {
  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const user = await getWorldCupApiUser()
  const isAdmin = await getWorldCupAdminState(request, user)
  const view = await getWorldCupChallengeView({
    challengeId: params.data.challengeId,
    user,
    isAdmin,
  })

  if (!view) {
    return NextResponse.json({ error: "Challenge not found" }, { status: 404 })
  }

  return NextResponse.json(view)
}

async function patchChallenge(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser()
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const access = await assertWorldCupManager(request, params.data.challengeId, auth.user)
  if (!access.ok) return access.response

  const body = await request.json().catch(() => ({}))
  const parsed = patchWorldCupChallengeSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const simulationPatchRequested = ["isTestMode", "simulationEnabled", "simulationStatus"].some((key) =>
    Object.prototype.hasOwnProperty.call(parsed.data, key)
  )
  if (simulationPatchRequested && !access.isAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }

  await updateWorldCupChallengeSettings({
    challengeId: params.data.challengeId,
    name: parsed.data.name,
    visibility: parsed.data.visibility,
    pickLockStrategy: parsed.data.pickLockStrategy,
    pickLockAt:
      Object.prototype.hasOwnProperty.call(parsed.data, "pickLockAt") && parsed.data.pickLockAt
        ? new Date(parsed.data.pickLockAt)
        : parsed.data.pickLockAt === null
          ? null
          : undefined,
    status: parsed.data.status,
  })

  const view = await getWorldCupChallengeView({
    challengeId: params.data.challengeId,
    user: auth.user,
    isAdmin: access.isAdmin,
  })

  return NextResponse.json({ ok: true, view })
}

async function joinChallenge(challengeId: string) {
  const auth = await requireWorldCupApiUser()
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const challenge = await (prisma as any).worldCupBracketChallenge.findUnique({
    where: { id: params.data.challengeId },
    select: { inviteCode: true, visibility: true },
  })
  if (!challenge) {
    return NextResponse.json({ error: "Challenge not found" }, { status: 404 })
  }
  if (challenge.visibility !== "public") {
    return NextResponse.json({ error: "Invite required to join this bracket" }, { status: 403 })
  }

  const result = await joinWorldCupChallengeByInvite({
    inviteCode: challenge.inviteCode,
    user: auth.user,
  })
  revalidateWorldCupJoinSurfaces({
    challengeId: result.challengeId,
    inviteCode: challenge.inviteCode,
  })

  return NextResponse.json({ ok: true, ...result })
}

async function getLeaderboard(request: Request, challengeId: string) {
  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const user = await getWorldCupApiUser()
  const isAdmin = await getWorldCupAdminState(request, user)
  const view = await getWorldCupChallengeView({
    challengeId: params.data.challengeId,
    user,
    isAdmin,
  })

  if (!view) {
    return NextResponse.json({ error: "Challenge not found" }, { status: 404 })
  }

  return NextResponse.json({
    leaderboard: view.leaderboard,
    lastSyncedAt: view.challenge.lastSyncedAt,
    scoring: view.scoring,
  })
}

async function getPicks(challengeId: string) {
  const auth = await requireWorldCupApiUser()
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const view = await getWorldCupChallengeView({
    challengeId: params.data.challengeId,
    user: auth.user,
  })
  if (!view) {
    return NextResponse.json({ error: "Challenge not found" }, { status: 404 })
  }

  return NextResponse.json({ picks: view.picks, participant: view.participant })
}

async function savePicks(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser()
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const body = await request.json().catch(() => ({}))
  const parsed = saveWorldCupPicksSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  try {
    const view = await saveWorldCupPicks({
      challengeId: params.data.challengeId,
      userId: auth.user.id,
      picks: parsed.data.picks,
    })

    return NextResponse.json({ ok: true, view })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to save picks"
    const status = message.toLowerCase().includes("locked") ? 409 : 400
    return NextResponse.json({ error: message }, { status })
  }
}

async function createInvite(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser()
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const access = await assertWorldCupManager(request, params.data.challengeId, auth.user)
  if (!access.ok) return access.response

  const body = await request.json().catch(() => ({}))
  const parsed = createInviteSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const invite = await createAdditionalWorldCupInvite({
    challengeId: params.data.challengeId,
    createdByUserId: auth.user.id,
    maxUses: parsed.data.maxUses ?? null,
    expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
  })

  return NextResponse.json({ ok: true, ...invite })
}

async function recalculateChallenge(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser()
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const access = await assertWorldCupAdminManager(request, params.data.challengeId, auth.user)
  if (!access.ok) return access.response

  const leaderboard = await recalculateWorldCupChallenge(params.data.challengeId)
  return NextResponse.json({ ok: true, leaderboard })
}

async function syncGroupStandings(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser()
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const access = await assertWorldCupAdminManager(request, params.data.challengeId, auth.user)
  if (!access.ok) return access.response

  const body = await request.json().catch(() => ({}))
  const parsed = adminProviderSyncSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const { provider, seasonYear } = parsed.data
  try {
    const result = await syncWorldCupProviderGroupStandings({
      challengeId: params.data.challengeId,
      provider,
      seasonYear,
    })
    const view = await getWorldCupChallengeView({
      challengeId: params.data.challengeId,
      user: auth.user,
      isAdmin: access.isAdmin,
    })

    return NextResponse.json({
      ok: true,
      provider,
      result,
      view,
      syncedAt: new Date().toISOString(),
    })
  } catch (error) {
    return worldCupProviderSyncErrorResponse(error, {
      route: "admin/sync-group-standings",
      provider,
      seasonYear,
      dryRun: false,
    })
  }
}

async function adminIntegrityReport(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser(request)
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const access = await assertWorldCupAdminManager(request, params.data.challengeId, auth.user)
  if (!access.ok) return access.response

  const report = await getWorldCupChallengeIntegrityReport(params.data.challengeId)
  if (!report) {
    return NextResponse.json({ error: "Challenge not found" }, { status: 404 })
  }

  return NextResponse.json({ ok: true, report })
}

async function adminSyncFixtures(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser(request)
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const access = await assertWorldCupAdminManager(request, params.data.challengeId, auth.user)
  if (!access.ok) return access.response

  const body = await request.json().catch(() => ({}))
  const parsed = adminSyncFixturesSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const { provider, dryRun, seasonYear } = parsed.data
  try {
    const result = await syncWorldCupFixtures({
      provider,
      dryRun,
      seasonYear,
      challengeId: params.data.challengeId,
    })

    return NextResponse.json({
      ok: true,
      dryRun,
      provider,
      created: result.created,
      updated: result.updated,
      skipped: result.skipped,
      warnings: result.warnings,
      lockTimeInferred: result.lockTimeInferred,
      fixtureCount: result.fixtures.length,
      syncedAt: new Date().toISOString(),
    })
  } catch (error) {
    return worldCupProviderSyncErrorResponse(error, {
      route: "admin/sync-fixtures",
      provider,
      seasonYear,
      dryRun,
    })
  }
}

async function adminSyncLive(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser(request)
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const access = await assertWorldCupAdminManager(request, params.data.challengeId, auth.user)
  if (!access.ok) return access.response

  const body = await request.json().catch(() => ({}))
  const parsed = adminSyncLiveSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const { provider, useLegacySingleProvider, dryRun, recalculate, seasonYear } = parsed.data
  try {
    const result = await syncWorldCupLiveScores({
      provider,
      dryRun,
      recalculate,
      seasonYear,
      challengeId: params.data.challengeId,
    })

    if (!dryRun && result.updated > 0) {
      const sourceId = `${provider}:${new Date().toISOString()}`
      await notifyWorldCupResultsUpdated({
        challengeId: params.data.challengeId,
        sourceId,
      })
      if (result.recalculated) {
        await notifyWorldCupLeaderboardUpdated({
          challengeId: params.data.challengeId,
          sourceId,
        })
      }
    }

    return NextResponse.json({
      ok: true,
      ...(useLegacySingleProvider ? { mode: "legacy_single_provider" as const } : {}),
      dryRun,
      provider,
      updated: result.updated,
      skipped: result.skipped,
      finalMatches: result.finalMatches,
      recalculated: result.recalculated,
      warnings: result.warnings,
      syncedAt: new Date().toISOString(),
    })
  } catch (error) {
    return worldCupProviderSyncErrorResponse(error, {
      route: "admin/sync-live",
      provider,
      seasonYear,
      dryRun,
    })
  }
}

async function adminListChallenges(request: Request) {
  const user = await getWorldCupApiUser()
  const isAdmin = Boolean(isAuthorizedRequest(request) || (await getWorldCupAdminState(request, user)))
  if (!isAdmin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const url = new URL(request.url)
  const search = url.searchParams.get("q") ?? ""
  const statusFilter = url.searchParams.get("status") ?? ""
  const limit = Math.min(parseInt(url.searchParams.get("limit") ?? "50", 10), 200)

  const where: Record<string, unknown> = {}
  if (statusFilter) where.status = statusFilter
  if (search) {
    where.OR = [
      { name: { contains: search, mode: "insensitive" } },
      { inviteCode: { contains: search, mode: "insensitive" } },
    ]
  }

  const challenges = await (prisma as any).worldCupBracketChallenge.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      name: true,
      ownerUserId: true,
      seasonYear: true,
      inviteCode: true,
      visibility: true,
      status: true,
      includeThirdPlace: true,
      lastSyncedAt: true,
      createdAt: true,
      updatedAt: true,
      _count: { select: { participants: true } },
    },
  })

  // Attach owner display names
  const ownerIds = [...new Set(challenges.map((c: any) => c.ownerUserId))]
  const owners = ownerIds.length
    ? await (prisma as any).appUser.findMany({
        where: { id: { in: ownerIds } },
        select: { id: true, username: true, email: true },
      })
    : []
  const ownerMap = new Map(owners.map((o: any) => [o.id, o]))

  const rows = challenges.map((c: any) => {
    const owner = ownerMap.get(c.ownerUserId) as any
    return {
      ...c,
      participantCount: c._count?.participants ?? 0,
      ownerName: owner?.username ?? owner?.email ?? c.ownerUserId,
    }
  })

  return NextResponse.json({ ok: true, challenges: rows })
}

const adminActionSchema = z.object({
  action: z.enum(["sync", "recalculate", "lock", "unlock", "regenerate_invite", "delete"]),
  challengeId: z.string().min(1),
})

async function adminChallengeAction(request: Request) {
  const user = await getWorldCupApiUser()
  const isAdmin = Boolean(isAuthorizedRequest(request) || (await getWorldCupAdminState(request, user)))
  if (!isAdmin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const parsed = adminActionSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const { action, challengeId } = parsed.data
  const db = prisma as any

  const challenge = await db.worldCupBracketChallenge.findUnique({ where: { id: challengeId }, select: { id: true, status: true } })
  if (!challenge) return NextResponse.json({ error: "Challenge not found" }, { status: 404 })

  switch (action) {
    case "sync": {
      const result = await syncWorldCupChallenge(challengeId)
      return NextResponse.json({ ok: true, action, ...result })
    }
    case "recalculate": {
      const leaderboard = await recalculateWorldCupChallenge(challengeId)
      return NextResponse.json({ ok: true, action, leaderboard })
    }
    case "lock": {
      await db.worldCupBracketChallenge.update({ where: { id: challengeId }, data: { status: "locked" } })
      return NextResponse.json({ ok: true, action })
    }
    case "unlock": {
      await db.worldCupBracketChallenge.update({ where: { id: challengeId }, data: { status: "open" } })
      return NextResponse.json({ ok: true, action })
    }
    case "regenerate_invite": {
      // The invite code admits whoever holds it: 12 characters from the CSPRNG, not Math.random (§7.9).
      const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
      const newCode = Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join("")
      await db.worldCupBracketChallenge.update({ where: { id: challengeId }, data: { inviteCode: newCode } })
      return NextResponse.json({ ok: true, action, inviteCode: newCode })
    }
    case "delete": {
      await db.worldCupBracketChallenge.delete({ where: { id: challengeId } })
      return NextResponse.json({ ok: true, action })
    }
    default:
      return NextResponse.json({ error: "Unknown action" }, { status: 400 })
  }
}

async function adminHealthCheck(request: Request) {
  const user = await getWorldCupApiUser()
  const isAdmin = Boolean(isAuthorizedRequest(request) || (await getWorldCupAdminState(request, user)))
  if (!isAdmin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const diagnostics = await runWorldCupDiagnostics()
  return NextResponse.json({ ok: true, diagnostics })
}

async function adminLoadTestFixtures(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser(request)
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const access = await assertWorldCupAdminManager(request, params.data.challengeId, auth.user)
  if (!access.ok) return access.response

  const body = await request.json().catch(() => ({}))
  const parsed = adminLoadTestFixturesSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const result = await loadWorldCupTestFixtures(params.data.challengeId, { dryRun: parsed.data.dryRun })
  if (!result.success) {
    return NextResponse.json({ error: result.warnings[0] ?? "Failed to load test fixtures" }, { status: 400 })
  }
  return NextResponse.json({ ok: true, result })
}

async function adminSimulateMatch(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser(request)
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const body = await request.json().catch(() => ({}))
  const parsed = adminSimulateMatchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const access = await assertWorldCupSimulationAccess({
    request,
    challengeId: params.data.challengeId,
    user: auth.user,
    confirmSimulation: parsed.data.confirmSimulation,
  })
  if (!access.ok) return access.response

  try {
    const result = await simulateWorldCupMatchResult({
      challengeId: params.data.challengeId,
      matchId: parsed.data.matchId,
      winnerTeamId: parsed.data.winnerTeamId,
      homeScore: parsed.data.homeScore,
      awayScore: parsed.data.awayScore,
      elapsedMinute: parsed.data.elapsedMinute,
      dryRun: parsed.data.dryRun,
      status: parsed.data.status,
    })
    return NextResponse.json({ ok: true, result })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Simulation failed"
    return NextResponse.json({ error: message }, { status: 400 })
  }
}

async function adminSimulateRound(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser(request)
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const body = await request.json().catch(() => ({}))
  const parsed = adminSimulateRoundSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const access = await assertWorldCupSimulationAccess({
    request,
    challengeId: params.data.challengeId,
    user: auth.user,
    confirmSimulation: parsed.data.confirmSimulation,
  })
  if (!access.ok) return access.response

  try {
    const result = await simulateWorldCupRound({
      challengeId: params.data.challengeId,
      round: parsed.data.round,
      strategy: parsed.data.strategy,
      dryRun: parsed.data.dryRun,
    })
    return NextResponse.json({ ok: true, result })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Simulation failed"
    return NextResponse.json({ error: message }, { status: 400 })
  }
}

async function adminSimulateTournament(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser(request)
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const body = await request.json().catch(() => ({}))
  const parsed = adminSimulateTournamentSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const access = await assertWorldCupSimulationAccess({
    request,
    challengeId: params.data.challengeId,
    user: auth.user,
    confirmSimulation: parsed.data.confirmSimulation,
  })
  if (!access.ok) return access.response

  try {
    const result = await simulateWorldCupTournament({
      challengeId: params.data.challengeId,
      strategy: parsed.data.strategy,
      dryRun: parsed.data.dryRun,
    })
    return NextResponse.json({ ok: true, result })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Simulation failed"
    return NextResponse.json({ error: message }, { status: 400 })
  }
}

async function adminResetSimulation(request: Request, challengeId: string) {
  const auth = await requireWorldCupApiUser(request)
  if (!auth.ok) return auth.response

  const params = worldCupChallengeParamsSchema.safeParse({ challengeId })
  if (!params.success) {
    return NextResponse.json({ error: "Invalid challenge id" }, { status: 400 })
  }

  const body = await request.json().catch(() => ({}))
  const parsed = adminResetSimulationSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 })
  }

  const access = await assertWorldCupSimulationAccess({
    request,
    challengeId: params.data.challengeId,
    user: auth.user,
    confirmSimulation: parsed.data.confirmSimulationReset,
  })
  if (!access.ok) return access.response

  try {
    const result = await resetWorldCupSimulation({
      challengeId: params.data.challengeId,
      dryRun: parsed.data.dryRun,
    })
    return NextResponse.json({ ok: true, result })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Reset failed"
    return NextResponse.json({ error: message }, { status: 400 })
  }
}

export async function GET(request: Request, context: WorldCupRouteContext) {
  const path = await getPath(context)

  if (path.length === 1 && path[0] === "live") return getLiveMatches()
  if (path.length === 2 && path[0] === "invite") return getInvite(path[1])
  if (path.length === 1) return getChallenge(request, path[0])
  if (path.length === 2 && path[1] === "leaderboard") return getLeaderboard(request, path[0])
  if (path.length === 2 && path[1] === "picks") return getPicks(path[0])
  if (path.length === 3 && path[1] === "admin" && path[2] === "integrity") return adminIntegrityReport(request, path[0])
  if (path.length === 2 && path[0] === "admin" && path[1] === "challenges") return adminListChallenges(request)
  if (path.length === 2 && path[0] === "admin" && path[1] === "health") return adminHealthCheck(request)

  return notFound()
}

export async function POST(request: Request, context: WorldCupRouteContext) {
  const path = await getPath(context)

  if (path.length === 1 && path[0] === "create") return createChallenge(request)
  if (path.length === 1 && path[0] === "sync") return syncChallenges(request)
  if (path.length === 3 && path[0] === "invite" && path[2] === "join") return joinInvite(request, path[1])
  if (path.length === 2 && path[1] === "join") return joinChallenge(path[0])
  if (path.length === 2 && path[1] === "picks") return savePicks(request, path[0])
  if (path.length === 2 && path[1] === "invite") return createInvite(request, path[0])
  if (path.length === 2 && path[1] === "recalculate") return recalculateChallenge(request, path[0])
  if (path.length === 3 && path[1] === "admin" && path[2] === "sync-fixtures") return adminSyncFixtures(request, path[0])
  if (path.length === 3 && path[1] === "admin" && path[2] === "sync-live") return adminSyncLive(request, path[0])
  if (path.length === 3 && path[1] === "admin" && path[2] === "sync-group-standings") return syncGroupStandings(request, path[0])
  if (path.length === 3 && path[1] === "admin" && path[2] === "load-test-fixtures") {
    return adminLoadTestFixtures(request, path[0])
  }
  if (path.length === 3 && path[1] === "admin" && path[2] === "simulate-match") {
    return adminSimulateMatch(request, path[0])
  }
  if (path.length === 3 && path[1] === "admin" && path[2] === "simulate-round") {
    return adminSimulateRound(request, path[0])
  }
  if (path.length === 3 && path[1] === "admin" && path[2] === "simulate-tournament") {
    return adminSimulateTournament(request, path[0])
  }
  if (path.length === 3 && path[1] === "admin" && path[2] === "reset-simulation") {
    return adminResetSimulation(request, path[0])
  }
  if (path.length === 2 && path[0] === "admin" && path[1] === "action") return adminChallengeAction(request)

  return notFound()
}

export async function PATCH(request: Request, context: WorldCupRouteContext) {
  const path = await getPath(context)

  if (path.length === 1) return patchChallenge(request, path[0])

  return notFound()
}
