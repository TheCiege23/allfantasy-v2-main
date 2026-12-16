// @vitest-environment node
/**
 * One award from a POSTED weekly recap as a share card, `/api/share/rivalry-card?kind=recap_award`
 * (2026-12-13): signed-in league members only, read from that recap's own chat message and never
 * recomputed, and a card only for an award the recap actually names.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  session: vi.fn(),
  membership: vi.fn(),
  messageFind: vi.fn(),
  leagueFind: vi.fn(),
  images: [] as unknown[],
}))

vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: { leagueChatMessage: { findFirst: h.messageFind }, league: { findUnique: h.leagueFind } },
}))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: h.membership }))
vi.mock('@/lib/league-history/sleeperH2HService', () => ({ getLeagueH2H: vi.fn() }))
vi.mock('@/lib/league-history/importedFactsH2HService', () => ({ getImportedLeagueH2H: vi.fn() }))
vi.mock('next/og', () => ({
  ImageResponse: class {
    status = 200
    constructor(element: unknown, opts: unknown) {
      h.images.push({ element, opts })
    }
  },
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/share/rivalry-card/route'

const req = (qs: string) => new NextRequest(`https://allfantasy.test/api/share/rivalry-card?${qs}`)
const status = async (qs: string) => ((await GET(req(qs))) as { status: number }).status
const text = (node: unknown): string => {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  const el = node as { type?: unknown; props?: { children?: unknown } & Record<string, unknown> }
  if (typeof el.type === 'function') return text((el.type as (p: unknown) => unknown)(el.props))
  return text(el.props?.children)
}

const RECAP = [
  '📺 Week 3 recap — Ice Kings (2026)',
  '',
  '🏆 Weekly awards',
  '  🚀 Boom of the week: TheCiege, 162.4',
  '  😅 Narrow escape: TheCiege over Gooby by 0.8',
].join('\n')
const RECAP_META = { chimmy: true, chimmyMoment: { v: 1, kind: 'weekly_awards' }, weeklyRecap: true, season: '2026', week: 3 }

beforeEach(() => {
  for (const f of [h.session, h.membership, h.messageFind, h.leagueFind]) f.mockReset()
  h.images.length = 0
  h.session.mockResolvedValue({ user: { id: 'u1' } })
  h.membership.mockResolvedValue({ ok: true, access: {} })
  h.messageFind.mockResolvedValue({ message: RECAP, metadata: RECAP_META })
  h.leagueFind.mockResolvedValue({ name: 'Ice Kings' })
})

describe('/api/share/rivalry-card?kind=recap_award', () => {
  it('🛑 draws the award as THAT recap printed it, for a member of the league', async () => {
    expect(await status('kind=recap_award&leagueId=af-ice&messageId=m3&award=escape')).toBe(200)
    expect(h.membership).toHaveBeenCalledWith('af-ice', 'u1')
    // The message is looked up INSIDE the league the member was checked against, and never a private row.
    expect(h.messageFind.mock.calls[0][0].where).toEqual({ id: 'm3', leagueId: 'af-ice', isPrivate: false })
    const card = text((h.images[0] as { element: unknown }).element)
    expect(card).toContain('WEEK 3 AWARD')
    expect(card).toContain('2026 season · week 3')
    expect(card).toContain('NARROW ESCAPE')
    expect(card).toContain('0.8')
    expect(card).toContain('point margin over Gooby')
    expect(card).toContain('TheCiege')
    expect(card).toContain('Ice Kings')
    expect((h.images[0] as { opts: unknown }).opts).toEqual({
      width: 1200, height: 630,
      fonts: expect.arrayContaining([
        expect.objectContaining({ name: 'Anton', weight: 400 }),
        expect.objectContaining({ name: 'Archivo', weight: 700 }),
      ]),
    })
  })

  it('draws a score award with points', async () => {
    expect(await status('kind=recap_award&leagueId=af-ice&messageId=m3&award=boom')).toBe(200)
    const card = text((h.images[0] as { element: unknown }).element)
    expect(card).toContain('BOOM OF THE WEEK')
    expect(card).toContain('162.4')
    expect(card).toContain('points')
  })

  it('draws a move award as places with where the team finished, not as a decimal score', async () => {
    h.messageFind.mockResolvedValue({
      message: [RECAP, '  📈 Biggest jump: Gooby, up 3 places to 2nd', '  📉 Biggest slide: TheCiege, down 1 place to 11th'].join('\n'),
      metadata: RECAP_META,
    })
    expect(await status('kind=recap_award&leagueId=af-ice&messageId=m3&award=jump')).toBe(200)
    const jump = text((h.images[0] as { element: unknown }).element)
    expect(jump).toContain('BIGGEST JUMP')
    expect(jump).toContain('Gooby')
    expect(jump).toContain('places up, now 2nd')
    expect(jump).not.toContain('3.0')
    expect(jump).not.toContain('point margin')
    expect(await status('kind=recap_award&leagueId=af-ice&messageId=m3&award=slide')).toBe(200)
    expect(text((h.images[1] as { element: unknown }).element)).toContain('place down, now 11th')
  })

  it('draws a tough-luck loss with points', async () => {
    h.messageFind.mockResolvedValue({ message: [RECAP, '  💔 Tough-luck loss: Gooby, 141.9'].join('\n'), metadata: RECAP_META })
    expect(await status('kind=recap_award&leagueId=af-ice&messageId=m3&award=toughLuck')).toBe(200)
    const card = text((h.images[0] as { element: unknown }).element)
    expect(card).toContain('TOUGH-LUCK LOSS')
    expect(card).toContain('141.9')
    expect(card).toContain('points')
  })

  it('🛑 401 signed out, and a non-member gets the membership status before any message is read', async () => {
    h.session.mockResolvedValueOnce(null)
    expect(await status('kind=recap_award&leagueId=af-ice&messageId=m3&award=boom')).toBe(401)
    h.membership.mockResolvedValueOnce({ ok: false, reason: 'not_member', status: 403 })
    expect(await status('kind=recap_award&leagueId=af-ice&messageId=m3&award=boom')).toBe(403)
    expect(h.messageFind).not.toHaveBeenCalled()
    expect(h.images).toHaveLength(0)
  })

  it('400 without a league, a message or a real award', async () => {
    for (const qs of [
      'kind=recap_award&messageId=m3&award=boom',
      'kind=recap_award&leagueId=af-ice&award=boom',
      'kind=recap_award&leagueId=af-ice&messageId=m3&award=topScore',
      'kind=recap_award&leagueId=af-ice&messageId=m3',
    ]) {
      expect(await status(qs)).toBe(400)
    }
    expect(h.membership).not.toHaveBeenCalled()
  })

  it('🛑 404 for a message that is not Chimmy’s weekly recap, even if its text looks like one', async () => {
    const qs = 'kind=recap_award&leagueId=af-ice&messageId=m3&award=boom'
    h.messageFind.mockResolvedValueOnce({ message: RECAP, metadata: null })
    expect(await status(qs)).toBe(404)
    h.messageFind.mockResolvedValueOnce({ message: RECAP, metadata: { ...RECAP_META, chimmyMoment: { v: 1, kind: 'trade' } } })
    expect(await status(qs)).toBe(404)
    h.messageFind.mockResolvedValueOnce({ message: RECAP, metadata: { ...RECAP_META, deletedAt: '2026-10-01T00:00:00Z' } })
    expect(await status(qs)).toBe(404)
    h.messageFind.mockResolvedValueOnce(null)
    expect(await status(qs)).toBe(404)
    expect(h.images).toHaveLength(0)
  })

  it('404 for an award this recap does not name', async () => {
    expect(await status('kind=recap_award&leagueId=af-ice&messageId=m3&award=hammer')).toBe(404)
    expect(h.images).toHaveLength(0)
  })
})
