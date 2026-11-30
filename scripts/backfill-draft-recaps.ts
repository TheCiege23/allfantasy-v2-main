/**
 * Write the draft recap — and post it to the league chat — for AllFantasy leagues whose draft finished before
 * recaps existed (owner, 2026-11-30). A draft that finishes now gets both from the draft finalizer
 * (`ensureDraftRecapArtifact`); this covers the drafts that came before it.
 *
 *   node --conditions=react-server --import tsx scripts/backfill-draft-recaps.ts            # dry run: lists leagues
 *   node --conditions=react-server --import tsx scripts/backfill-draft-recaps.ts --apply    # writes
 *
 * Idempotent: a league that already has a recap for its current draft is skipped, and a recap's chat post is
 * keyed on the recap, so a second run posts nothing.
 *
 * ⚠ It writes to whatever DATABASE_URL resolves to — and with none exported, Prisma loads `.env`, which is
 * production in this repo (CLAUDE.md, "A local-looking test is not a local test").
 */
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { ensureDraftRecapArtifact } from '@/lib/league/format-artifact-service'

async function main() {
  const apply = process.argv.includes('--apply')
  const leagues = await prisma.league.findMany({ select: { id: true, name: true, platform: true } })
  let written = 0
  for (const league of leagues.filter((l) => isNativePlatform(l.platform))) {
    const session = await prisma.draftSession.findFirst({
      where: { leagueId: league.id },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: { id: true, status: true },
    })
    if (session?.status !== 'completed') continue
    const has = await (prisma as unknown as { draftRecap: { findFirst: (a: unknown) => Promise<unknown> } }).draftRecap.findFirst({
      where: { leagueId: league.id, draftSessionId: session.id },
      select: { id: true },
    })
    if (has) {
      console.log(`skip   ${league.name} — already has a recap`)
      continue
    }
    if (!apply) {
      console.log(`would  ${league.name}`)
      continue
    }
    const ok = await ensureDraftRecapArtifact(league.id, session.id)
    console.log(`${ok ? 'wrote ' : 'FAILED'} ${league.name}`)
    if (ok) written += 1
  }
  console.log(apply ? `${written} recap(s) written and posted to league chat.` : 'Dry run. Add --apply to write.')
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
