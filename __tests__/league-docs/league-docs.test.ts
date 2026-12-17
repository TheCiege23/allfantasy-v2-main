// @vitest-environment node
/**
 * League docs and lore (2026-12-15): what may be saved, where it is stored, and who may do what.
 *
 * The storage is an in-memory `leagueStoryline` table that honours `where`, so "a commissioner of one
 * league cannot touch another league's doc" and "this never touches a constitution or a recap row"
 * are checked against rows, not against the calls made.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = {
  id: string
  leagueId: string
  storyType: string
  source: string
  title: string
  summary: string
  body: string | null
  metadata: Record<string, unknown> | null
  createdAt: Date
  updatedAt: Date
}

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
  seq: 0,
  session: vi.fn(),
  membership: vi.fn(),
  commish: vi.fn(),
}))

const rows = () => h.rows as Row[]
const matches = (r: Row, where: Partial<Row>) => Object.entries(where).every(([k, v]) => (r as Record<string, unknown>)[k] === v)

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    leagueStoryline: {
      findMany: vi.fn(async ({ where, take }: { where: Partial<Row>; take?: number }) =>
        rows()
          .filter((r) => matches(r, where))
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1))
          .slice(0, take ?? 1000),
      ),
      findFirst: vi.fn(async ({ where }: { where: Partial<Row> }) => rows().find((r) => matches(r, where)) ?? null),
      count: vi.fn(async ({ where }: { where: Partial<Row> }) => rows().filter((r) => matches(r, where)).length),
      create: vi.fn(async ({ data }: { data: Omit<Row, 'id' | 'createdAt' | 'updatedAt'> }) => {
        h.seq += 1
        const at = new Date(Date.UTC(2026, 11, 15, 12, 0, h.seq))
        const row: Row = { ...data, id: `row-${h.seq}`, createdAt: at, updatedAt: at }
        rows().push(row)
        return row
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Partial<Row>; data: Partial<Row> }) => {
        const hit = rows().filter((r) => matches(r, where))
        for (const r of hit) Object.assign(r, data, { updatedAt: new Date(r.updatedAt.getTime() + 60_000) })
        return { count: hit.length }
      }),
      deleteMany: vi.fn(async ({ where }: { where: Partial<Row> }) => {
        const before = rows().length
        h.rows = rows().filter((r) => !matches(r, where))
        return { count: before - rows().length }
      }),
    },
  },
}))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: h.membership }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: h.commish }))

import { NextRequest } from 'next/server'
import { DELETE, GET, PATCH, POST } from '@/app/api/leagues/[leagueId]/docs/route'
import {
  LEAGUE_DOCS_MAX,
  LEAGUE_DOC_BODY_MAX,
  LEAGUE_DOC_EXCERPT_MAX,
  LEAGUE_DOC_TITLE_MAX,
  leagueDocExcerpt,
  parseLeagueDocInput,
} from '@/lib/league-docs/leagueDocs'
import { LEAGUE_DOC_STORY_TYPE, createLeagueDoc, deleteLeagueDoc, listLeagueDocs, updateLeagueDoc } from '@/lib/league-docs/leagueDocsService'
import { AF_OWNED_LEAGUE_SETTINGS_KEYS, carryAfOwnedLeagueSettings } from '@/lib/league/afOwnedLeagueSettings'

const LEAGUE = 'lg-docs-41'
const OTHER = 'lg-other-77'
const ctx = (leagueId = LEAGUE) => ({ params: Promise.resolve({ leagueId }) })
const req = (method: string, body?: unknown, qs = '') =>
  new NextRequest(`https://allfantasy.test/api/leagues/${LEAGUE}/docs${qs}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  })

/** A row that is NOT a league doc, in the same league: a constitution version. */
function seedConstitution(): Row {
  const at = new Date('2026-01-01T00:00:00Z')
  const row: Row = { id: 'const-1', leagueId: LEAGUE, storyType: 'constitution', source: 'commissioner', title: 'Constitution v1', summary: 's', body: 'b', metadata: null, createdAt: at, updatedAt: at }
  rows().push(row)
  return row
}

beforeEach(() => {
  h.rows = []
  h.seq = 0
  for (const f of [h.session, h.membership, h.commish]) f.mockReset()
  h.session.mockResolvedValue({ user: { id: 'usr-commish-9' } })
  h.membership.mockResolvedValue({ ok: true, access: {} })
  h.commish.mockResolvedValue(true)
})

describe('parseLeagueDocInput', () => {
  it('accepts a title and text, tidies whitespace, and defaults to a doc', () => {
    expect(parseLeagueDocInput({ title: '  League   bylaws ', body: 'One.  \r\nTwo.\r\n\r\n' })).toEqual({
      ok: true,
      value: { kind: 'doc', title: 'League bylaws', body: 'One.\nTwo.' },
    })
    expect(parseLeagueDocInput({ kind: 'lore', title: 'T', body: 'B' })).toMatchObject({ ok: true, value: { kind: 'lore' } })
  })

  it('🛑 refuses rather than cuts: a title or text over the limit is an error, never silently shortened', () => {
    expect(parseLeagueDocInput({ title: 'x'.repeat(LEAGUE_DOC_TITLE_MAX), body: 'b' }).ok).toBe(true)
    expect(parseLeagueDocInput({ title: 'x'.repeat(LEAGUE_DOC_TITLE_MAX + 1), body: 'b' })).toEqual({ ok: false, error: 'title_too_long' })
    expect(parseLeagueDocInput({ title: 't', body: 'x'.repeat(LEAGUE_DOC_BODY_MAX) }).ok).toBe(true)
    expect(parseLeagueDocInput({ title: 't', body: 'x'.repeat(LEAGUE_DOC_BODY_MAX + 1) })).toEqual({ ok: false, error: 'body_too_long' })
  })

  it('refuses an empty title, empty text, an unknown type, and anything that is not an object', () => {
    expect(parseLeagueDocInput({ title: '   ', body: 'b' })).toEqual({ ok: false, error: 'title_required' })
    expect(parseLeagueDocInput({ title: 't', body: ' \n ' })).toEqual({ ok: false, error: 'body_required' })
    expect(parseLeagueDocInput({ kind: 'memo', title: 't', body: 'b' })).toEqual({ ok: false, error: 'invalid_kind' })
    expect(parseLeagueDocInput(null)).toEqual({ ok: false, error: 'title_required' })
    expect(parseLeagueDocInput({ title: 7, body: ['x'] })).toEqual({ ok: false, error: 'title_required' })
  })

  it('keeps markup as the text it is: nothing is interpreted', () => {
    const typed = '<script>alert(1)</script> **bold**'
    expect(parseLeagueDocInput({ title: 't', body: typed })).toMatchObject({ ok: true, value: { body: typed } })
  })
})

describe('leagueDocExcerpt', () => {
  it('is the text itself when short, and cuts a long one at a word with an ellipsis', () => {
    expect(leagueDocExcerpt('Dues are $50.\nPaid before the draft.')).toBe('Dues are $50. Paid before the draft.')
    const long = leagueDocExcerpt('word '.repeat(100))
    expect(long.length).toBeLessThanOrEqual(LEAGUE_DOC_EXCERPT_MAX + 1)
    expect(long.endsWith('word…')).toBe(true)
  })
})

describe('the service', () => {
  const input = { kind: 'doc' as const, title: 'Bylaws', body: 'Dues are $50.' }

  it('stores a doc as a league_doc row with its excerpt, type and author, and lists oldest first', async () => {
    const a = await createLeagueDoc(LEAGUE, 'usr-1', input)
    const b = await createLeagueDoc(LEAGUE, 'usr-1', { kind: 'lore', title: 'The punishment', body: 'Last place sat the SAT.' })
    expect(a.ok && b.ok).toBe(true)
    expect(rows()[0]).toMatchObject({ leagueId: LEAGUE, storyType: LEAGUE_DOC_STORY_TYPE, source: 'commissioner', title: 'Bylaws', summary: 'Dues are $50.', body: 'Dues are $50.', metadata: { kind: 'doc', authorUserId: 'usr-1' } })
    expect((await listLeagueDocs(LEAGUE)).map((d) => [d.kind, d.title])).toEqual([['doc', 'Bylaws'], ['lore', 'The punishment']])
  })

  it('🛑 lists only this league’s docs, and never a constitution or recap row', async () => {
    seedConstitution()
    await createLeagueDoc(LEAGUE, 'u', input)
    await createLeagueDoc(OTHER, 'u', { ...input, title: 'Other league' })
    expect((await listLeagueDocs(LEAGUE)).map((d) => d.title)).toEqual(['Bylaws'])
  })

  it('🛑 an edit or delete with another league’s id, or aimed at a row that is not a doc, changes nothing', async () => {
    const constitution = seedConstitution()
    const made = await createLeagueDoc(LEAGUE, 'u', input)
    const id = made.ok ? made.doc.id : ''
    // Right id, wrong league.
    expect(await updateLeagueDoc(OTHER, 'u2', id, { ...input, title: 'Hijacked' })).toEqual({ ok: false, error: 'not_found' })
    expect(await deleteLeagueDoc(OTHER, id)).toBe(false)
    // Right league, a row that is not a doc.
    expect(await updateLeagueDoc(LEAGUE, 'u2', constitution.id, { ...input, title: 'Hijacked' })).toEqual({ ok: false, error: 'not_found' })
    expect(await deleteLeagueDoc(LEAGUE, constitution.id)).toBe(false)
    expect(rows().map((r) => r.title).sort()).toEqual(['Bylaws', 'Constitution v1'])
  })

  it('an edit replaces the words, keeps who first wrote it and records who changed it', async () => {
    const made = await createLeagueDoc(LEAGUE, 'usr-author', input)
    const id = made.ok ? made.doc.id : ''
    const saved = await updateLeagueDoc(LEAGUE, 'usr-editor', id, { kind: 'lore', title: 'Bylaws v2', body: 'Dues are $60.' })
    expect(saved).toMatchObject({ ok: true, doc: { id, kind: 'lore', title: 'Bylaws v2', body: 'Dues are $60.' } })
    expect(rows()[0]).toMatchObject({ summary: 'Dues are $60.', metadata: { kind: 'lore', authorUserId: 'usr-author', editedByUserId: 'usr-editor' } })
  })

  it('stops at the league’s limit', async () => {
    for (let i = 0; i < LEAGUE_DOCS_MAX; i += 1) expect((await createLeagueDoc(LEAGUE, 'u', { ...input, title: `Doc ${i}` })).ok).toBe(true)
    expect(await createLeagueDoc(LEAGUE, 'u', input)).toEqual({ ok: false, error: 'limit_reached' })
    // Another league's docs do not count against this one.
    expect((await createLeagueDoc(OTHER, 'u', input)).ok).toBe(true)
  })

  it('deletes a doc', async () => {
    const made = await createLeagueDoc(LEAGUE, 'u', input)
    expect(await deleteLeagueDoc(LEAGUE, made.ok ? made.doc.id : '')).toBe(true)
    expect(await listLeagueDocs(LEAGUE)).toEqual([])
  })
})

describe('/api/leagues/[leagueId]/docs', () => {
  const doc = { title: 'Bylaws', body: 'Dues are $50.' }

  it('🛑 401 signed out, on every method, before the league is looked at', async () => {
    h.session.mockResolvedValue(null)
    expect((await GET(req('GET'), ctx())).status).toBe(401)
    expect((await POST(req('POST', doc), ctx())).status).toBe(401)
    expect((await PATCH(req('PATCH', { id: 'x', ...doc }), ctx())).status).toBe(401)
    expect((await DELETE(req('DELETE', undefined, '?id=x'), ctx())).status).toBe(401)
    expect(h.membership).not.toHaveBeenCalled()
    expect(rows()).toHaveLength(0)
  })

  it('🛑 a non-member gets the membership status and reads nothing', async () => {
    await createLeagueDoc(LEAGUE, 'u', { kind: 'doc', ...doc })
    h.membership.mockResolvedValue({ ok: false, reason: 'not_member', status: 403 })
    const res = await GET(req('GET'), ctx())
    expect(res.status).toBe(403)
    expect(JSON.stringify(await res.json())).not.toContain('Bylaws')
    h.membership.mockResolvedValue({ ok: false, reason: 'not_found', status: 404 })
    expect((await GET(req('GET'), ctx())).status).toBe(404)
  })

  it('a member who is not a commissioner reads the docs, told they cannot edit', async () => {
    await createLeagueDoc(LEAGUE, 'u', { kind: 'doc', ...doc })
    h.commish.mockResolvedValue(false)
    const res = await GET(req('GET'), ctx())
    expect(res.status).toBe(200)
    const view = await res.json()
    expect(view).toMatchObject({ canEdit: false, remaining: LEAGUE_DOCS_MAX - 1 })
    expect(view.docs.map((d: { title: string }) => d.title)).toEqual(['Bylaws'])
    expect(h.membership).toHaveBeenCalledWith(LEAGUE, 'usr-commish-9')
    expect(h.commish).toHaveBeenCalledWith(LEAGUE, 'usr-commish-9', 'league')
  })

  it('🛑 a member who is not a commissioner cannot write, edit or delete (403), and nothing changes', async () => {
    const made = await createLeagueDoc(LEAGUE, 'u', { kind: 'doc', ...doc })
    const id = made.ok ? made.doc.id : ''
    h.commish.mockResolvedValue(false)
    expect((await POST(req('POST', { title: 'Mine', body: 'x' }), ctx())).status).toBe(403)
    expect((await PATCH(req('PATCH', { id, title: 'Mine', body: 'x' }), ctx())).status).toBe(403)
    expect((await DELETE(req('DELETE', undefined, `?id=${id}`), ctx())).status).toBe(403)
    expect(rows().map((r) => r.title)).toEqual(['Bylaws'])
  })

  it('a commissioner writes, edits and deletes', async () => {
    const created = await POST(req('POST', { kind: 'lore', title: 'The punishment', body: 'Sat the SAT.' }), ctx())
    expect(created.status).toBe(201)
    const { doc: made } = await created.json()
    expect(made).toMatchObject({ kind: 'lore', title: 'The punishment' })
    expect(rows()[0]).toMatchObject({ leagueId: LEAGUE, metadata: { authorUserId: 'usr-commish-9' } })

    const edited = await PATCH(req('PATCH', { id: made.id, kind: 'lore', title: 'The 2025 punishment', body: 'Sat the SAT. Scored 1040.' }), ctx())
    expect(edited.status).toBe(200)
    expect((await edited.json()).doc.title).toBe('The 2025 punishment')

    expect((await DELETE(req('DELETE', undefined, `?id=${made.id}`), ctx())).status).toBe(200)
    expect(rows()).toHaveLength(0)
  })

  it('400 for words that cannot be saved, 404 for a doc that is not there, 409 at the limit', async () => {
    expect((await POST(req('POST', { title: '', body: 'x' }), ctx())).status).toBe(400)
    expect(await (await POST(req('POST', { title: 't', body: 'x'.repeat(LEAGUE_DOC_BODY_MAX + 1) }), ctx())).json()).toEqual({ error: 'body_too_long' })
    expect((await PATCH(req('PATCH', { title: 't', body: 'b' }), ctx())).status).toBe(400)
    expect((await PATCH(req('PATCH', { id: 'nope', title: 't', body: 'b' }), ctx())).status).toBe(404)
    expect((await DELETE(req('DELETE'), ctx())).status).toBe(400)
    expect((await DELETE(req('DELETE', undefined, '?id=nope'), ctx())).status).toBe(404)
    for (let i = 0; i < LEAGUE_DOCS_MAX; i += 1) await createLeagueDoc(LEAGUE, 'u', { kind: 'doc', title: `D${i}`, body: 'b' })
    const full = await POST(req('POST', doc), ctx())
    expect(full.status).toBe(409)
    expect(await full.json()).toEqual({ error: 'limit_reached' })
  })
})

describe('a re-import keeps the league constitution', () => {
  it('🛑 house rules and amendment history survive the platform’s fresh settings', () => {
    expect(AF_OWNED_LEAGUE_SETTINGS_KEYS).toContain('constitution_answers')
    expect(AF_OWNED_LEAGUE_SETTINGS_KEYS).toContain('constitution_amendments')
    const current = {
      scoring: 'old',
      constitution_answers: { houseRules: 'No tanking.' },
      constitution_amendments: [{ id: 'am-1', title: 'Raise dues', status: 'passed' }],
    }
    expect(carryAfOwnedLeagueSettings(current, { scoring: 'fresh' })).toEqual({
      scoring: 'fresh',
      constitution_answers: { houseRules: 'No tanking.' },
      constitution_amendments: [{ id: 'am-1', title: 'Raise dues', status: 'passed' }],
    })
  })
})
