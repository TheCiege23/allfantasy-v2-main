import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { mirrorTradeGrade } from '@/lib/decision-os/trade/tradeGrade'
import { tradeAdviceFor } from '@/lib/decision-os/trade/tradeAdvice'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { withApiUsage } from '@/lib/telemetry/usage'
import { rateLimit, getClientIp } from '@/lib/rate-limit'
import { runTradeConsoleAnalysis } from '@/lib/trade-value-console/runTradeConsoleAnalysis'
import { evaluateAiCostGate } from '@/lib/ai-protection/costGate'
import { SUPPORTED_SPORTS } from '@/lib/sport-scope'
import { MAX_FAAB_BUDGET } from '@/lib/waiver-wire/faabBudgetLimit'
import type { TradeConsoleAnalyzeInput } from '@/lib/trade-value-console/types'
import { httpStatusForLeagueToolCode } from '@/lib/ai-tools/league-tool-access-messages'
import { recordTradeSurfaceShadow } from '@/lib/decision-os/trade/surfaceShadow'
import { toTradeCanonicalOpinion } from '@/lib/decision-os/trade/canonicalVisibility'
import { buildTradeContextNotes, type TradeContextNotes } from '@/lib/trade-intel/tradeContextNotes'

/**
 * Every note list empty — used on both the no-league and the failure path.
 *
 * ⚠ NO `contextGap` HERE, DELIBERATELY. Neither path is a fixable fact about
 * the viewer: one is an analysis with no league at all, the other is a thrown
 * read. Naming a gap for those would tell a manager to go claim a team when
 * that was never the problem.
 */
const EMPTY_CONTEXT: TradeContextNotes = {
  byeNotes: [],
  needNotes: [],
  leverageNotes: [],
  postureNotes: [],
  pickNotes: [],
  scaleNotes: [],
  formatNotes: [],
}
import {
  compareConsoleVerdictWithCanonicalGrade,
  type ConsoleComparableAsset,
} from '@/lib/decision-os/trade/consoleShadowCompare'
import { resolveTradeEnrichment } from '@/lib/decision-os/trade/enrichmentPort'
import { createPhaseTimer, unattributedMs } from '@/lib/logging/phaseTimer'
import { logUsageEvent } from '@/lib/telemetry/usage'
import type { CanonicalMemoEnrichment } from '@/lib/decision-os/trade/canonicalMemo'
import { applyTradeAnalysisDepth } from '@/lib/trade-value-console/tradeAnalysisDepth'
import { receiptIdForGrade } from '@/lib/decision-os/trade/recordTradeGrade'
import { resolveCorePaywall } from '@/lib/core-app/corePaywall'
import { loadTradeEdge } from '@/lib/competitive-edge/tradeEdgeLoader'
import type { EdgeDealAsset } from '@/lib/competitive-edge/tradeEdge'
import { captureConsoleEvaluation } from '@/lib/decision-os/trade/captureConsoleEvaluation'
import { readTradeEvaluationReceipt } from '@/lib/decision-os/trade/evaluationReceiptStore'

/** A priced line, as Competitive Edge reads the deal: picks count as picks, FAAB is not an asset it tracks. */
function edgeAssets(lines: Array<{ position?: string | null }>): EdgeDealAsset[] {
  return lines.flatMap((line): EdgeDealAsset[] => {
    const position = String(line.position ?? '').toUpperCase()
    if (position === 'FAAB') return []
    if (position === 'PICK') return [{ kind: 'pick' }]
    return [{ kind: 'player', position: line.position ?? null }]
  })
}

const assetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('player'),
    playerId: z.string().optional(),
    rosterPlayerId: z.string().trim().max(128).optional(),
    name: z.string().optional(),
    sportHint: z.string().optional(),
    providerIdentity: z.object({
      provider: z.enum(['sleeper', 'yahoo']),
      id: z.string().trim().min(1).max(128),
      position: z.string().max(32).optional(),
      team: z.string().max(64).optional(),
    }).optional(),
  }),
  z.object({
    kind: z.literal('pick'),
    year: z.number(),
    round: z.number(),
    tier: z.enum(['early', 'mid', 'late']).optional(),
    draftSide: z.enum(['campus', 'canton', 'combined']).optional(),
    overall: z.number().int().positive().optional(),
    label: z.string().optional(),
    // Whose pick it is (`LeagueTeam.externalId`): what places it in the draft and confirms who holds it.
    originalRosterId: z.string().trim().min(1).max(128).optional(),
  }),
  z.object({ kind: z.literal('faab'), amount: z.number() }),
])

const SPORT_FILTER = ['ALL', ...SUPPORTED_SPORTS] as const satisfies readonly string[]

const bodySchema = z.object({
  sportFilter: z.enum(SPORT_FILTER as unknown as [string, ...string[]]),
  leagueId: z.string().nullable().optional(),
  leagueSize: z.number().min(4).max(32).optional(),
  tePremium: z.boolean().optional(),
  isSuperFlex: z.boolean().optional(),
  waiverBudget: z.number().min(0).max(MAX_FAAB_BUDGET).optional(),
  strategy: z.enum(['contender', 'rebuilder', 'win_now', 'long_term', 'neutral']),
  teamContext: z.enum(['my_team', 'team_a', 'team_b', 'neutral']),
  analysisTab: z.string().max(64).optional().default('raw'),
  sideGive: z.array(assetSchema).max(24),
  sideGet: z.array(assetSchema).max(24),
  skipAi: z.boolean().optional(),
  advicePerspective: z.enum(['give', 'get']).optional(),
  allowMultisportFairness: z.boolean().optional(),
  opponentTeamExternalId: z.string().min(1).max(128).nullable().optional(),
  // The open analyzer's scoring choice for a daily-sport deal; a league is scored by its own settings.
  scoringFormat: z.enum(['points', 'nba_9cat', 'nba_8cat_standard', 'mlb_5x5', 'mlb_6x6']).nullable().optional(),
  // The open analyzer's format picker (no league): the starting lineup, and dynasty vs redraft values.
  lineup: z
    .object({
      qb: z.number().int().min(0).max(6).optional(),
      sf: z.number().int().min(0).max(4).optional(),
      rb: z.number().int().min(0).max(6).optional(),
      wr: z.number().int().min(0).max(6).optional(),
      te: z.number().int().min(0).max(4).optional(),
      flex: z.number().int().min(0).max(6).optional(),
    })
    .nullable()
    .optional(),
  isDynasty: z.boolean().optional(),
})

export const POST = withApiUsage({ endpoint: '/api/trade-value/analyze', tool: 'TradeValueConsole' })(
  async (req: Request) => {
    try {
      const ip = getClientIp(req as any) || 'unknown'
      const rl = rateLimit(`trade-value-analyze:${ip}`, 20, 60_000)
      if (!rl.success) {
        return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 })
      }

      const session = (await getServerSession(authOptions as never)) as {
        user?: { id?: string; email?: string | null }
      } | null
      const userId = session?.user?.id ?? null
      // ONE plan read for the trade breakdown and Competitive Edge, started now and awaited later.
      const paywallRead = resolveCorePaywall(userId, { email: session?.user?.email ?? null })

      const json = await req.json().catch(() => null)
      const parsed = bodySchema.safeParse(json)
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid request', details: parsed.error.flatten() }, { status: 400 })
      }

      // AF_TRADE_UNIFICATION_BRIEF Phase 2 (console): league-scoped analysis
      // requires an authenticated session. Anonymous use remains allowed for
      // league-less (global) analysis only.
      if (parsed.data.leagueId && !userId) {
        return NextResponse.json(
          { error: 'Sign in to analyze trades in a league context.' },
          { status: 401 },
        )
      }

      /*
       * 🛑 THE WRITTEN "WHY" COSTS AN OPENAI CALL ON EVERY EVALUATION; THE GRADE COSTS NOTHING.
       * Owner's decision (2026-09-24): free users keep the verdict, AF Pro gets the AI write-up.
       * So this never refuses — it turns the model off (`skipAi`, the deterministic path the
       * console already has) and says why in `aiLimit`. Before paywall launch everyone gets the
       * write-up up to a daily cap; after it, only a plan holder does.
       */
      let aiLimit: { reason: string; message: string; upgradePath: string | null } | null = null
      let skipAi = Boolean(parsed.data.skipAi)
      if (!skipAi) {
        const aiGate = await evaluateAiCostGate(req, 'trade_center_ai', userId)
        if (!aiGate.ok) {
          skipAi = true
          aiLimit = {
            reason: aiGate.reason,
            message:
              aiGate.reason === 'plan' || aiGate.reason === 'sign_in'
                ? 'The full written analysis is part of AF Pro. Your trade grade is below.'
                : "You've reached today's limit for trade write-ups. Your trade grade is below.",
            upgradePath: aiGate.reason === 'rate' ? null : '/pricing',
          }
        }
      }

      const payload: TradeConsoleAnalyzeInput = {
        ...parsed.data,
        skipAi,
        userId,
        sportFilter: parsed.data.sportFilter as TradeConsoleAnalyzeInput['sportFilter'],
      }
      const phase = createPhaseTimer()
      const out = await runTradeConsoleAnalysis(payload, { timer: phase })
      /*
       * Whatever inside the analysis no inner mark claimed. NOT the analysis total — naming it that
       * would read as "the analysis took this long" when it means the opposite: everything the
       * instrumentation did NOT see. A large value here says a mark is missing.
       */
      phase.mark('analysis_unmarked')

      // Phase 2→3 shadow instrumentation (flag-gated, never affects the
      // response). Slice 10: successful analyses now run a REAL cross-engine
      // comparison — the console's own enriched assets are re-graded by the
      // canonical value engine and the verdicts compared.
      let comparison = null
      if (out.ok) {
        try {
          const toComparable = (
            lines: typeof out.players.give,
            inputAssets: typeof parsed.data.sideGive,
          ): ConsoleComparableAsset[] => [
            ...lines.map((line) => ({
              kind: 'player' as const,
              /*
               * 🛑 THE ENRICHMENT KEY, NOT THE CONSOLE'S DISPLAY ID — CORRECTED 2026-09-08.
               *
               * This passed `line.playerId`, and that is a `SportsPlayerRecord` slug id
               * (`NFL:NFL:puka-nacua:WR:LAR`). The enrichment tables are keyed on the SLEEPER id
               * (`9493`). Measured against `resolveTradeEnrichment` directly: the slug resolves
               * nothing, the Sleeper id returns `adp 2.8`, and `PlayerValueSnapshot.sleeperId`
               * agrees. So `enrichIds` below was always a list of keys nothing could match.
               *
               * ⚠ THAT IS WHY FIXING THE MISSING NFL NAME LOOKUP ALONE WOULD HAVE BEEN COSMETIC:
               * it raises `playerAssetsWithId` — the telemetry reads as fixed — while
               * `independentInputs` stays false and the row still buckets to `console`. Production
               * has ZERO `console_independent` rows across all nine observations, including trades
               * where the client did supply an id.
               *
               * `ConsoleComparableAsset.playerId` is used for exactly two things in
               * `consoleShadowCompare` — keying the enrichment lookup and counting the resolution
               * rate — so the enrichment id is the correct value for this field specifically.
               * `line.playerId` keeps its own meaning for every other consumer.
               */
              playerId: line.enrichmentPlayerId ?? null,
              name: line.name,
              position: line.position,
              team: line.team,
              projection: line.effectiveProjection ?? null,
              marketValue: line.marketValue,
              pricedSource: line.pricedSource,
            })),
            ...inputAssets
              .filter((a) => a.kind !== 'player')
              .map((a) =>
                a.kind === 'pick'
                  ? { kind: 'pick' as const, year: a.year, round: a.round }
                  : { kind: 'faab' as const, amount: a.amount },
              ),
          ]
          const give = toComparable(out.players.give, parsed.data.sideGive)
          const get = toComparable(out.players.get, parsed.data.sideGet)

          /*
           * Values the CONSOLE DID NOT SUPPLY, so the two engines are compared on different inputs.
           *
           * ⚠ ONE ADDED READ ON A USER-FACING RESPONSE, AND IT IS SEQUENTIAL BY NECESSITY. The ids
           * come from the console's own resolved lines, so this cannot start until the analysis has
           * finished. It is one indexed lookup on a route that already performs many; if it ever
           * shows up in latency, the fix is to resolve from the REQUEST's optional ids in parallel
           * with the analysis and fall back per line — deliberately not done pre-emptively, because
           * the request id and the resolved id are not always the same value.
           *
           * Failure is not fatal: no enrichment means the previous behaviour exactly, and the
           * comparison reports `independentInputs: false` so the row stays in the old bucket.
           */
          let enrichment: CanonicalMemoEnrichment | undefined
          const enrichIds = [...give, ...get]
            .map((a) => (a.kind === 'player' ? a.playerId : null))
            .filter((id): id is string => Boolean(id))
          if (enrichIds.length > 0) {
            try {
              enrichment = (
                await resolveTradeEnrichment({ sport: out.effectiveSport, playerIds: enrichIds })
              ).enrichment
            } catch {
              enrichment = undefined
            }
          }

          phase.mark('shadow_enrichment')
          comparison = compareConsoleVerdictWithCanonicalGrade({
            give,
            get,
            consoleAdvantage: out.labels.sideAdvantage,
            context: { sport: out.effectiveSport, leagueType: out.analysisMode, scoring: null },
            enrichment,
          })
        } catch {
          comparison = null
        }
      }
      recordTradeSurfaceShadow({
        surface: 'console',
        userId,
        leagueId: parsed.data.leagueId ?? null,
        assetsGive: parsed.data.sideGive.length,
        assetsGet: parsed.data.sideGet.length,
        surfaceVerdict: out.ok ? out.labels.sideAdvantage : `error:${out.code ?? 'unknown'}`,
        surfaceConfidence: out.ok ? out.confidenceScore : null,
        surfaceValueDeltaPct: out.ok ? out.percentDiff : null,
        surfaceAnalysisMode: out.ok ? out.analysisMode : null,
        comparison,
      })

      phase.mark('shadow_compare')

      if (!out.ok) {
        const status =
          out.code === 'CROSS_SPORT'
            ? 422
            : out.code === 'PLAYER_NOT_FOUND'
              ? 422
              : out.code && out.code !== 'EMPTY' && out.code !== 'VALIDATION'
                ? httpStatusForLeagueToolCode(out.code)
                : 400
        return NextResponse.json(out, { status })
      }

      /*
       * The bye-week advisory. ADDITIVE AND NEVER PART OF THE VERDICT — the
       * console's own value maths decides whether a trade is fair; this says
       * what the maths cannot see, which is that the quarterback coming back is
       * off the same week as the one already on the roster.
       *
       * Best-effort by design. If anything it needs is missing the notes are
       * simply absent, because a trade screen that guesses at bye collisions
       * trains managers to ignore the warning.
       */
      /*
       * Which side receives the most valuable PLAYER, by the console's own
       * market prices. Null when neither side has a priced player or the two
       * are level — a tie is not a star arriving anywhere.
       */
      const topOf = (lines: typeof out.players.give) =>
        lines.reduce<number | null>(
          (best, l) =>
            typeof l.marketValue === 'number' && (best == null || l.marketValue > best)
              ? l.marketValue
              : best,
          null,
        )
      const topGive = topOf(out.players.give)
      const topGet = topOf(out.players.get)
      const bestPlayerSide: 'me' | 'them' | null =
        topGive == null && topGet == null
          ? null
          : (topGive ?? -1) > (topGet ?? -1)
            ? 'them'
            : (topGet ?? -1) > (topGive ?? -1)
              ? 'me'
              : null

      /*
       * Competitive Edge (lib/competitive-edge/): the other manager's own trade record, bound to THIS
       * deal — what they would receive is what the viewer gives. Started beside the context notes, and
       * only for a viewer whose plan has it: a locked viewer's analysis never reads the history.
       */
      const paywall = await paywallRead
      const edgePartner = parsed.data.opponentTeamExternalId?.trim() || null
      const competitiveEdgeRead =
        parsed.data.leagueId && userId && edgePartner && paywall.competitive_edge.unlocked
          ? loadTradeEdge({
              leagueId: parsed.data.leagueId,
              userId,
              opponentTeamExternalId: edgePartner,
              deal: { theyGet: edgeAssets(out.players.give), theySend: edgeAssets(out.players.get) },
            }).catch((error: unknown) => {
              console.error('[trade-value/analyze] competitive edge read failed', error)
              return { available: false as const, reason: 'Competitive Edge could not be read just now.' }
            })
          : null

      const context =
        parsed.data.leagueId && userId
          ? await buildTradeContextNotes({
              leagueId: parsed.data.leagueId,
              userId,
              give: out.players.give.map((l) => ({
                name: l.name,
                position: l.position,
                team: l.team,
              })),
              get: out.players.get.map((l) => ({
                name: l.name,
                position: l.position,
                team: l.team,
              })),
              opponentTeamExternalId: parsed.data.opponentTeamExternalId ?? null,
              /*
               * Picks, so each can be priced against the record of the team it
               * comes FROM. A first from the side acquiring the best player in
               * the deal is a late first, and pricing it off a round average
               * hands that side a discount on every pick they send out.
               */
              picksToMe: parsed.data.sideGet
                .filter((a) => a.kind === 'pick')
                .map((a) => ({ season: a.year, round: a.round })),
              picksToThem: parsed.data.sideGive
                .filter((a) => a.kind === 'pick')
                .map((a) => ({ season: a.year, round: a.round })),
              bestPlayerGoesTo: bestPlayerSide,
              /* The console's own prices, so unpriced exposure is measured
                 against what it actually managed to value rather than a guess
                 about which positions the feed covers.
                 ⚠ An `unpriced` line's 0 is a placeholder, not a price: passed
                 through, the unpriced note never counted him and the
                 concentration check weighed him as a worthless asset. */
              pricedGive: out.players.give.map((l) => ({
                name: l.name,
                marketValue: l.unpriced ? null : l.marketValue,
                /* A prospect the grade priced: Chimmy's devy note quotes that same number. */
                devy: l.dataSource === 'devy-option',
              })),
              pricedGet: out.players.get.map((l) => ({
                name: l.name,
                marketValue: l.unpriced ? null : l.marketValue,
                /* A prospect the grade priced: Chimmy's devy note quotes that same number. */
                devy: l.dataSource === 'devy-option',
              })),
              /* Only used for the Zombie veto warning: a lopsided deal there
                 goes to an 8-hour poll and two thirds can reverse it. */
              percentDiff: out.percentDiff ?? null,
            }).catch(() => EMPTY_CONTEXT)
          : EMPTY_CONTEXT

      /*
       * ⚠ A LEDGER THAT COULD NOT RUN IS NOT A LEDGER THAT FOUND NOTHING, AND
       * BOTH RENDER AS NO NOTES. When the viewer's own team could not be
       * resolved in this league, every note group comes back empty — byes,
       * roster need, league scale, format rules, all of it — and the screen
       * would show that as a quiet blank the manager cannot act on. The reason
       * joins `dataGaps`, which the Trade Center already prints under "what we
       * couldn't see".
       */
      const { contextGap, ...notes } = context
      const analysis = contextGap
        ? { ...out, dataGaps: [...(out.dataGaps ?? []), contextGap] }
        : out

      const hasContext =
        context.byeNotes.length > 0 ||
        context.needNotes.length > 0 ||
        context.leverageNotes.length > 0 ||
        context.postureNotes.length > 0 ||
        context.pickNotes.length > 0 ||
        context.scaleNotes.length > 0 ||
        context.formatNotes.length > 0

      /*
       * Phase 3B (alongside) — the canonical grade the shadow path ALREADY computed above,
       * surfaced next to the console verdict instead of being thrown away after telemetry.
       *
       * 🛑 IT REPLACES NOTHING. `analysis` is untouched: the console's own value maths still
       * decides the verdict, the percentages and every label. This adds a second opinion and
       * the client is free to ignore it.
       *
       * ABSENT rather than empty when the flag is off or the engine produced no comparison. A
       * missing field reads as "no second opinion"; a present-but-null object reads as an
       * opinion with nothing in it, which is the shape that has already caused one wrong
       * reading on this surface.
       */
      const decisionOs = toTradeCanonicalOpinion(comparison)
      /* `responseBody`, not `payload` — `payload` is already taken at the top of this same
       * try block by the parsed REQUEST. Two `const payload` in one block is an ECMAScript
       * early error, so the module would not parse and every request to this route would
       * 500. ignoreBuildErrors:true means the build would not have stopped it. */
      /*
       * The receipt for the grade this response shows (Trade OS, design step 5). The Trade Center
       * already graded the deal through the one grader (`gradePricedSides`); this records that grade
       * rather than pricing the deal twice. Null until the receipts migration is applied.
       */
      const receiptId = await receiptIdForGrade({
        surface: 'trade-center',
        leagueId: parsed.data.leagueId ?? null,
        userId,
        give: { assets: parsed.data.sideGive, unpriceable: [] },
        get: { assets: parsed.data.sideGet, unpriceable: [] },
        // Roster need is priced only for a signed-in viewer in a league (`runTradeConsoleAnalysis`).
        viewerSide: Boolean(parsed.data.leagueId && userId),
        grade: out.grade,
      })
      const perspective = parsed.data.advicePerspective
      const adviceGrade = perspective === 'get' ? mirrorTradeGrade(out.grade) : out.grade
      const tradeAdvice = perspective && parsed.data.leagueId && userId
        ? await import('@/lib/decision-os/trade/loadTradeAdvice').then(({ loadTradeAdvice }) => loadTradeAdvice({
            leagueId: parsed.data.leagueId!,
            userId,
            give: perspective === 'give' ? parsed.data.sideGive : parsed.data.sideGet,
            get: perspective === 'give' ? parsed.data.sideGet : parsed.data.sideGive,
            grade: adviceGrade,
            alternatives: {},
            // Counter targets are part of the paid breakdown here (owner, 2026-11-22), so a locked plan never pays for them.
            counters: paywall.trade_depth.unlocked ? 'build' : 'none',
            opponentTeamExternalId: parsed.data.opponentTeamExternalId,
            capApplicable: Boolean(out.salaryCap && out.salaryCap.status !== 'not_applicable'),
            capLegal: perspective === 'give' && out.salaryCap?.status === 'evaluated' ? out.salaryCap.legal : null,
          })).catch(() => tradeAdviceFor({ grade: adviceGrade, you: null, partner: null, canBuild: false,
            blockers: ['League and roster evidence could not be loaded just now.'] }))
        : undefined
      const responseBody = { ...(hasContext ? { ...analysis, ...notes } : analysis), receiptId, tradeAdvice }

      /*
       * Phase attribution for this request.
       *
       * 🛑 WHY IT IS RECORDED AT ALL: this endpoint's p95 is 15–24s (measured from
       * `ApiUsageRollup`, ~50x this app's median endpoint), and nothing on the path said where the
       * seconds went. Six candidates were identified by reading the code; ranking them without
       * measuring is how two earlier estimates in this workstream went wrong.
       *
       * ⚠ SEPARATE `scope`, DELIBERATELY. `withApiUsage` already writes a `scope: 'api'` event and
       * rollup for this endpoint; the rollup's unique key includes scope, so a distinct one cannot
       * pollute the existing counts or the p95 that motivated this. It also means the wrapper —
       * shared by every route in the app — is untouched.
       *
       * ⚠ `unattributed` IS THE HONESTY FIELD. If the phases sum to far less than the total, a mark
       * is missing and the attribution is incomplete. Folding that gap into the nearest phase would
       * produce a plausible answer that is confidently wrong.
       *
       * Awaited, not fire-and-forget: one indexed insert on a route whose p95 is fifteen seconds is
       * not a latency question, and awaiting guarantees the row rather than racing a shutdown.
       * `.catch` because telemetry must never turn a good analysis into a 500.
       */
      phase.mark('context_notes')
      await logUsageEvent({
        scope: 'api_phase',
        tool: 'TradeValueConsole',
        endpoint: '/api/trade-value/analyze',
        method: 'POST',
        status: 200,
        ok: true,
        durationMs: phase.totalMs(),
        userId: userId ?? undefined,
        leagueId: parsed.data.leagueId ?? '',
        meta: {
          phases: phase.phases(),
          unattributedMs: unattributedMs(phase),
          assetsGive: parsed.data.sideGive.length,
          assetsGet: parsed.data.sideGet.length,
          // The EFFECTIVE skip — a capped or plan-withheld call reads as skipped, with the reason.
          skipAi,
          aiLimit: aiLimit?.reason ?? null,
        },
      }).catch(() => {})

      const withAiLimit = aiLimit ? { ...responseBody, aiLimit } : responseBody
      /*
       * Trade depth (AF Pro): the verdict above is free, the breakdown is not —
       * lib/trade-value-console/tradeAnalysisDepth.ts. Withheld HERE, because every client that
       * posts to this route (the Trade Center, the league trades tab, the value modal) is a
       * browser component and would otherwise receive it.
       */
      const competitiveEdge = competitiveEdgeRead ? await competitiveEdgeRead : null
      const withOpinion = decisionOs ? { ...withAiLimit, decisionOs } : withAiLimit
      // Its own depth, so the trade-depth filter below keeps it (tradeAnalysisDepth.ts, SEPARATELY_GATED).
      const withEdge = competitiveEdge ? { ...withOpinion, competitiveEdge } : withOpinion
      // Preserve this exact result. A failed receipt write must not erase a valid
      // evaluation or tell the manager that it was saved when it was not.
      const saved = await captureConsoleEvaluation(payload, analysis, { ...notes, tradeAdvice, advicePerspective: perspective }).catch(() => null)
      const evaluationReceipt = saved ? { status: 'saved' as const, ...saved }
        : out.league ? { status: 'unavailable' as const } : null
      return NextResponse.json(applyTradeAnalysisDepth({ ...withEdge, evaluationReceipt }, paywall.trade_depth))
    } catch (e) {
      console.error('[trade-value/analyze]', e)
      return NextResponse.json({ error: 'Analysis failed.' }, { status: 500 })
    }
  },
)

/** Read an original evaluation. Account ownership and current league access are both required. */
export async function GET(req: Request) {
  const headers = { 'Cache-Control': 'private, no-store' }
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Sign in to view your saved evaluation.' }, { status: 401, headers })
  const id = new URL(req.url).searchParams.get('evaluation')
  if (!id || id.length > 128) return NextResponse.json({ error: 'Evaluation not found.' }, { status: 404, headers })
  try {
    const receipt = await readTradeEvaluationReceipt(userId, id)
    if (!receipt) return NextResponse.json({ error: 'Evaluation not found.' }, { status: 404, headers })
    return NextResponse.json({ receipt }, { headers })
  } catch {
    return NextResponse.json({ error: 'Saved evaluations are temporarily unavailable.' }, { status: 503, headers })
  }
}
