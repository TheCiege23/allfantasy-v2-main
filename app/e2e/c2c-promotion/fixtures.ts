/** Invented players for the C2C promotion harness (/e2e/c2c-promotion). Harness-only: app/e2e is 404 in production. */
import type { C2CPromotionData, C2CPromotionRow } from '@/components/merged-devy-c2c/C2CPromotionPanel'
import { dynastyMyTeamFixture } from '../dynasty-core/myteam/fixture'

export const LEAGUE_ID = 'e2e-c2c-promotion'
export const C2C_PROMOTION_MOODS = ['manager', 'blocked', 'commissioner'] as const
export type C2CPromotionMood = (typeof C2C_PROMOTION_MOODS)[number]

const row = (rightsId: string, name: string, position: string, school: string, over: Partial<C2CPromotionRow> = {}): C2CPromotionRow => ({
  rightsId, teamName: 'Saturday Scholars', mine: true, blocked: null,
  college: { name, position, school },
  pro: { id: `pro-${rightsId}`, name, position, team: 'DAL' }, ...over,
})

const ROWS: Record<C2CPromotionMood, C2CPromotionRow[]> = {
  manager: [
    row('r1', 'Reggie Miles', 'WR', 'Louisiana State'),
    // Long on purpose: the narrowest covers must wrap it, not clip it.
    row('r2', 'Christopher Featherstonehaugh-Washington III', 'TE', 'North Carolina Agricultural and Technical State'),
    row('r3', 'Omar Vance', 'RB', 'Oregon', { pro: null }),
  ],
  blocked: [
    row('r1', 'Reggie Miles', 'WR', 'Louisiana State', { blocked: 'full' }),
    row('r2', 'Dante Cole', 'QB', 'Penn State', { blocked: 'full' }),
  ],
  commissioner: [
    row('r1', 'Reggie Miles', 'WR', 'Louisiana State'),
    row('r3', 'Omar Vance', 'RB', 'Oregon', { mine: false, teamName: 'Gridiron Graduates', pro: null }),
    row('r4', 'Marcus Tate', 'WR', 'Texas', { mine: false, teamName: 'Campus Legends', pro: { id: 'pro-r4', name: 'Marcus Tate Jr.', position: 'WR', team: 'SEA' } }),
  ],
}
const FOUND = [
  { id: 'n1', name: 'Omar Vance', position: 'RB', team: 'GB' },
  { id: 'n2', name: 'Omar Vancel', position: 'LB', team: 'NYJ' },
]

const json = (body: unknown, status = 200) => Response.json(body, { status })

/** Installed during the first render, so it is in place before any child effect fetches. Promotions and matches stick. */
export function installC2CPromotionFetch(mood: C2CPromotionMood) {
  if (typeof window === 'undefined') return
  const w = window as typeof window & { __c2cPromotionFetch?: boolean }
  if (w.__c2cPromotionFetch) return
  w.__c2cPromotionFetch = true
  const real = window.fetch.bind(window)
  let rows = ROWS[mood]
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href)
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return real(input, init)
    const base = `/api/leagues/${LEAGUE_ID}`
    if (url.pathname === `${base}/dynasty-team`) return json({ leagueId: LEAGUE_ID, data: dynastyMyTeamFixture({ markers: true }) })
    if (url.pathname === `${base}/merged-devy-c2c/promotion`) {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (method === 'POST') { rows = rows.filter((r) => r.rightsId !== body.rightsId); return json({ ok: true }) }
      if (method === 'PATCH') {
        rows = rows.map((r) => (r.rightsId === body.rightsId ? { ...r, pro: FOUND.find((p) => p.id === body.proPlayerId) ?? null } : r))
        return json({ ok: true })
      }
      if (url.searchParams.has('search')) return json({ players: FOUND })
      return json({ sport: 'NFL', commissioner: mood === 'commissioner', eligible: rows } satisfies C2CPromotionData)
    }
    if (url.pathname === `/api/commissioner/leagues/${LEAGUE_ID}/nfl-scoring`) return json({ config: { presetLabel: 'Half PPR' } })
    return json({ error: 'Not part of this harness.' }, 503)
  }
}
