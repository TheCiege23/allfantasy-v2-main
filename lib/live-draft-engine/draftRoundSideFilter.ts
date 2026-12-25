/**
 * Keeps a pick made FOR somebody on the side of the draft its round takes.
 *
 * A Devy or C2C draft has pro-only and college-only rounds (`draftRoundSide`, lib/draft-defaults/startupCollegeDraft.ts),
 * and one merged draft shows both kinds of player on one board. A refused auto-pick is retried with the same player, so
 * best-available's favourite pro in a college round stopped the draft until a person picked. Every path that chooses for
 * an absent manager drops the players pick validation would refuse before it chooses.
 *
 * The test is the one pick validation applies: a basketball college player is known by his id, a football one by a
 * draft-eligible college player of the same name.
 */
import { prisma } from '@/lib/prisma'
import { ESPN_NCAAB_DEVY_ID_PREFIX } from '@/lib/devy/ncaabRosterEvidence'
import { draftRoundSide } from '@/lib/draft-defaults/startupCollegeDraft'

type Identity = { playerId?: string | null; playerName?: string | null }

async function collegeNames(names: string[]): Promise<Set<string>> {
  const wanted = [...new Set(names.map((name) => name.trim()).filter(Boolean))]
  const rows = await prisma.devyPlayer.findMany({
    where: {
      devyEligible: true,
      graduatedToNFL: false,
      OR: [{ normalizedName: { in: wanted.map((name) => name.toLowerCase()) } }, { name: { in: wanted } }],
    },
    select: { name: true, normalizedName: true },
  })
  return new Set(rows.flatMap((row) => [row.name.trim().toLowerCase(), row.normalizedName]))
}

/** The candidates this round accepts. All of them when the round takes any player, or when the lookup fails. */
export async function filterCandidatesForRound<T>(
  draft: { session: Parameters<typeof draftRoundSide>[0]; round: number; sport: string | null | undefined },
  candidates: readonly T[],
  identity: (candidate: T) => Identity,
): Promise<T[]> {
  const side = draftRoundSide(draft.session, draft.round)
  if (!side || candidates.length === 0) return [...candidates]
  if (String(draft.sport ?? '').toUpperCase() === 'NBA') {
    return candidates.filter((c) => String(identity(c).playerId ?? '').startsWith(ESPN_NCAAB_DEVY_ID_PREFIX) === (side === 'college'))
  }
  const names = await collegeNames(candidates.map((c) => String(identity(c).playerName ?? ''))).catch(() => null)
  if (!names) return [...candidates]
  return candidates.filter((c) => names.has(String(identity(c).playerName ?? '').trim().toLowerCase()) === (side === 'college'))
}
