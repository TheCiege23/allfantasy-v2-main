/**
 * Canonical full-screen Sleeper-style live draft route.
 *
 * Phase 2A — Commit 9: stand up the new URL without retiring legacy routes.
 *   - Resolves draftId via the existing canonical resolver.
 *   - Mock / auction / lottery delegate to existing routes (do not reimplement here).
 *   - Live snake builds the initial snapshot server-side and seeds the
 *     existing canonical client (`DraftBoard` → `DraftRoomPageClient`) to
 *     eliminate the empty-flash on first paint.
 *
 * Legacy routes (`/draft/[draftId]/snake`, `/draft/room/[draftId]`,
 * dashboard overlay iframe) remain untouched in this commit.
 */

import { getServerSession } from 'next-auth'
import { redirect, notFound } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { resolveDraftRouteContext } from '@/lib/draft/resolve-draft-context'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { buildSessionSnapshot } from '@/lib/live-draft-engine/DraftSessionService'
import { DraftBoard } from '@/components/draft/DraftBoard'
import { loadDraftRoomLeagueFacts } from '@/lib/draft-room/loadDraftRoomLeagueFacts'
import { normalizeLeagueConcept } from '@/lib/draft-room/leagueAccent'
import { SeasonDraftAssistant } from '@/components/tournament/SeasonDraftAssistant'
import { Suspense } from 'react'
import { checkDraftPoolCacheFast, triggerDraftPoolPrewarmBackground } from '@/lib/draft-room/ensureDraftPoolReady'

export const dynamic = 'force-dynamic'

export default async function DraftsByIdPage({
  params,
}: {
  params: Promise<{ draftId: string }>
}) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  const { draftId } = await params

  if (!userId) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/drafts/${draftId}`)}`)
  }

  console.warn('[drafts:page] start', {
    draftId,
    userId_present: !!userId,
    userId,
  })

  const context = await resolveDraftRouteContext(draftId, userId)

  console.warn('[drafts:context]', {
    draftId,
    context_null: context === null,
    kind: (context as any)?.kind ?? null,
    leagueId: (context as any)?.leagueId ?? null,
    routeType: (context as any)?.routeType ?? null,
    draftType: (context as any)?.draftType ?? null,
    status: (context as any)?.status ?? null,
  })

  if (!context) {
    console.warn('[drafts:notFound] branch=context_null', { draftId, userId })
    notFound()
  }

  // Mock drafts ride a different engine — keep them on their existing URL family.
  if (context.kind === 'mock') {
    redirect(`/mock-draft?draftId=${encodeURIComponent(context.draftId)}`)
  }

  // Auction / lottery have their own dedicated UIs — preserve the existing routes.
  if (context.routeType === 'auction') {
    redirect(`/draft/${encodeURIComponent(context.draftId)}/auction`)
  }
  if (context.routeType === 'lottery') {
    redirect(`/draft/${encodeURIComponent(context.draftId)}/lottery`)
  }

  // Live snake — gate non-members with notFound (do not reveal existence).
  const allowed = await canAccessLeagueDraft(context.leagueId, userId)

  console.warn('[drafts:access]', {
    draftId,
    leagueId: context.leagueId,
    userId,
    allowed,
  })

  if (!allowed) {
    console.warn('[drafts:notFound] branch=access_denied', { draftId, leagueId: context.leagueId, userId })
    notFound()
  }

  // Run pool cache check concurrently with session snapshot build.
  // Triggers a background prewarm if cold so the pool has a head start
  // before the client fetches GET /draft/pool.
  const [poolCacheResult, initialSnapshot, leagueFacts] = await Promise.all([
    checkDraftPoolCacheFast(context.leagueId).catch(() => ({
      warm: false as const,
      source: 'missing' as const,
      entryCount: 0,
      syncedAt: null,
      cacheKey: null,
    })),
    buildSessionSnapshot(context.leagueId, new Date(), userId).catch((err) => {
      console.warn('[drafts:snapshot:error]', {
        draftId,
        leagueId: context.leagueId,
        error: (err as Error)?.message ?? String(err),
      })
      return null
    }),
    // Room v2 league note + snake salary-cap slot salaries. Never fails the page.
    loadDraftRoomLeagueFacts({
      leagueId: context.leagueId,
      concept: normalizeLeagueConcept(context.leagueType, { isDynasty: context.isDynasty }),
      draftType: context.draftType,
      rounds: context.rounds,
      teamCount: context.teamCount,
      rookieDraft: context.rookieDraft,
    }).catch(() => null),
  ])

  console.warn('[drafts:snapshot]', {
    draftId,
    leagueId: context.leagueId,
    snapshot_null: initialSnapshot === null,
    pool_warm: poolCacheResult.warm,
    pool_source: poolCacheResult.source,
    pool_entry_count: poolCacheResult.entryCount,
  })

  console.info('[drafts:page] initial pool warm/cold', {
    draftId,
    leagueId: context.leagueId,
    warm: poolCacheResult.warm,
    source: poolCacheResult.source,
    entryCount: poolCacheResult.entryCount,
  })

  if (!poolCacheResult.warm) {
    console.info('[drafts:page] pool cache cold — firing background prewarm', { leagueId: context.leagueId })
    triggerDraftPoolPrewarmBackground(context.leagueId)
  }

  return (
    <div
      className={
        !context.isDynasty &&
        context.routeType === 'snake' &&
        String(context.draftType).toLowerCase() !== 'auction'
          ? 'min-h-screen bg-[radial-gradient(ellipse_100%_60%_at_50%_0%,rgba(34,211,238,0.08),transparent_50%)]'
          : 'min-h-screen'
      }
    >
      <Suspense fallback={null}>
        <SeasonDraftAssistant leagueId={context.leagueId} userId={userId} />
      </Suspense>
      <DraftBoard
        kind="live"
        draftId={context.draftId}
        leagueId={context.leagueId}
        leagueName={context.leagueName}
        sport={context.sport}
        isDynasty={context.isDynasty}
        isCommissioner={context.isCommissioner}
        formatType={context.formatType}
        leagueType={context.leagueType}
        leagueFacts={leagueFacts}
        draftType={context.draftType}
        presentationVariant={
          !context.isDynasty &&
          context.routeType === 'snake' &&
          String(context.draftType).toLowerCase() !== 'auction'
            ? 'redraft_snake'
            : 'default'
        }
        initialSnapshot={initialSnapshot}
        initialPoolReadiness={{
          ready: poolCacheResult.warm,
          entryCount: poolCacheResult.entryCount,
          syncedAt: poolCacheResult.syncedAt,
          source: poolCacheResult.source,
        }}
      />
    </div>
  )
}
