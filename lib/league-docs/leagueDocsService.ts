import 'server-only'

/**
 * League docs and lore: storage.
 *
 * Each doc is one `LeagueStoryline` row with `storyType = 'league_doc'`, the table the constitution
 * and the season recap already use for league-owned writing. No new table. Every reader of that
 * table filters by `storyType`, so these rows are invisible to the storyline, recap and constitution
 * readers, and theirs are invisible here.
 *
 * ⚠ EVERY WRITE IS SCOPED TO THE LEAGUE *AND* THE STORY TYPE. An id alone is never enough to edit or
 * delete: `{ id, leagueId, storyType }` together, so a commissioner of one league cannot touch
 * another league's doc, and this code cannot touch a constitution version or a recap.
 *
 * The caller checks who the viewer is (the route); nothing here decides permissions.
 */
import { prisma } from '@/lib/prisma'
import {
  LEAGUE_DOCS_MAX,
  isLeagueDocKind,
  leagueDocExcerpt,
  type LeagueDoc,
  type LeagueDocInput,
} from './leagueDocs'

export const LEAGUE_DOC_STORY_TYPE = 'league_doc'
/** `LeagueStoryline.source` is VarChar(24). */
const SOURCE = 'commissioner'

type Row = { id: string; title: string; body: string | null; summary: string; metadata: unknown; createdAt: Date; updatedAt: Date }

const SELECT = { id: true, title: true, body: true, summary: true, metadata: true, createdAt: true, updatedAt: true } as const

function toDoc(row: Row): LeagueDoc {
  const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Record<string, unknown>
  return {
    id: row.id,
    kind: isLeagueDocKind(meta.kind) ? meta.kind : 'doc',
    title: row.title,
    body: row.body ?? row.summary,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** The league's docs, oldest first: the order they were written is the table of contents. */
export async function listLeagueDocs(leagueId: string): Promise<LeagueDoc[]> {
  const rows = await prisma.leagueStoryline.findMany({
    where: { leagueId, storyType: LEAGUE_DOC_STORY_TYPE },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: LEAGUE_DOCS_MAX,
    select: SELECT,
  })
  return rows.map(toDoc)
}

export type LeagueDocWriteError = 'limit_reached' | 'not_found'

export async function createLeagueDoc(
  leagueId: string,
  userId: string,
  input: LeagueDocInput,
): Promise<{ ok: true; doc: LeagueDoc } | { ok: false; error: LeagueDocWriteError }> {
  const count = await prisma.leagueStoryline.count({ where: { leagueId, storyType: LEAGUE_DOC_STORY_TYPE } })
  if (count >= LEAGUE_DOCS_MAX) return { ok: false, error: 'limit_reached' }
  const row = await prisma.leagueStoryline.create({
    data: {
      leagueId,
      storyType: LEAGUE_DOC_STORY_TYPE,
      source: SOURCE,
      title: input.title,
      summary: leagueDocExcerpt(input.body),
      body: input.body,
      metadata: { kind: input.kind, authorUserId: userId },
    },
    select: SELECT,
  })
  return { ok: true, doc: toDoc(row) }
}

export async function updateLeagueDoc(
  leagueId: string,
  userId: string,
  id: string,
  input: LeagueDocInput,
): Promise<{ ok: true; doc: LeagueDoc } | { ok: false; error: LeagueDocWriteError }> {
  const existing = await prisma.leagueStoryline.findFirst({
    where: { id, leagueId, storyType: LEAGUE_DOC_STORY_TYPE },
    select: { id: true, metadata: true },
  })
  if (!existing) return { ok: false, error: 'not_found' }
  const before = (existing.metadata && typeof existing.metadata === 'object' ? existing.metadata : {}) as Record<string, unknown>
  await prisma.leagueStoryline.updateMany({
    where: { id, leagueId, storyType: LEAGUE_DOC_STORY_TYPE },
    data: {
      title: input.title,
      summary: leagueDocExcerpt(input.body),
      body: input.body,
      // Who first wrote it is kept; who last changed it is added.
      metadata: { ...before, kind: input.kind, editedByUserId: userId },
    },
  })
  const row = await prisma.leagueStoryline.findFirst({ where: { id, leagueId, storyType: LEAGUE_DOC_STORY_TYPE }, select: SELECT })
  return row ? { ok: true, doc: toDoc(row) } : { ok: false, error: 'not_found' }
}

/** True when a doc was deleted. A wrong league, a wrong id, or a row that is not a doc deletes nothing. */
export async function deleteLeagueDoc(leagueId: string, id: string): Promise<boolean> {
  const done = await prisma.leagueStoryline.deleteMany({ where: { id, leagueId, storyType: LEAGUE_DOC_STORY_TYPE } })
  return done.count > 0
}
