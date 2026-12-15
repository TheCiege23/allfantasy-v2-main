import { computeRookieOrder } from './rookieOrderEngine'
import { playoffGamesFromSleeperBracket } from './playoffGameAdapters'
import type { SleeperBracketGame } from '@/lib/league-import/sleeper/bracketPlacements'

type Roster = {
  roster_id: number
  owner_id: string | null
  settings: {
    wins: number; losses: number; ties: number
    fpts: number; fpts_decimal?: number; ppts?: number; ppts_decimal?: number
  }
}
type User = {
  user_id: string
  display_name: string
  avatar?: string
  metadata?: { avatar?: string; team_name?: string }
}
type League = {
  avatar?: string; league_id?: string; previous_league_id?: string; draft_id?: string
  season: string; name: string; total_rosters: number
  settings: { playoff_teams: number; type: number }
}

type History = {
  rosters?: Roster[]
  slots?: Record<string, number | null>
}

function seasonStats(rosters: Roster[], id: number) {
  const row = rosters.find(r => r.roster_id === id)
  if (!row) return null
  const s = row.settings
  const value = (t: Roster) => typeof t.settings.ppts === 'number'
    ? t.settings.ppts * 100 + (t.settings.ppts_decimal ?? 0) : null
  const max = value(row)
  if (max == null) return null
  const scored = s.fpts * 100 + (s.fpts_decimal ?? 0)
  const totals = rosters.map(value)
  return {
    record: [s.wins, s.losses, ...(s.ties ? [s.ties] : [])].join('–'),
    wins: s.wins, max: max / 100, scored: scored / 100,
    efficiency: max > 0 ? scored / max * 100 : null,
    rank: totals.includes(null) ? null : 1 + totals.filter(t => t != null && t < max).length,
  }
}

type Trade = { season: string | number; round: number; roster_id: number; owner_id: number }

export function sleeperBoard({ league, rosters, users, games, history, trades }: {
  trades?: Trade[] | null; history?: History; league: League; rosters: Roster[]; users: User[]; games: SleeperBracketGame[] | null
}) {
  const count = league.settings.playoff_teams
  const ids = new Set(rosters.map(r => r.roster_id))
  if (ids.size !== league.total_rosters || ids.size !== rosters.length || !count)
    throw new Error('Waiting for complete Sleeper rosters and playoff settings.')
  const field = new Set((games ?? []).flatMap(g => [g.t1, g.t2]).filter((id): id is number => !!id))
  if (!field.size && count === ids.size) ids.forEach(id => field.add(id))
  if (field.size !== count || [...field].some(id => !ids.has(id)))
    throw new Error('Waiting for the full Sleeper playoff field, including byes.')

  const teams = rosters.map(({ roster_id, owner_id, settings: s }) => {
    const user = users.find(u => u.user_id === owner_id)
    const logo = user?.metadata?.avatar
    const image = logo && /^https:\/\/(?:[\w-]+\.)*sleepercdn\.com\//i.test(logo)
      ? logo : user?.avatar ? 'https://sleepercdn.com/avatars/thumbs/' + encodeURIComponent(user.avatar) : null
    if (typeof s.ppts !== 'number') throw new Error('Waiting for Sleeper Max PF. No points-for substitution.')
    return {
      teamId: String(roster_id), image,
      name: (user?.metadata?.team_name?.trim() || user?.display_name || 'Roster ' + roster_id).replace(/\s+/g, ' '),
      wins: s.wins, losses: s.losses, ties: s.ties,
      pointsFor: (s.fpts * 100 + (s.fpts_decimal ?? 0)) / 100,
      maxPf: (s.ppts * 100 + (s.ppts_decimal ?? 0)) / 100,
      playoffSeed: null as number | null,
    }
  })
  // Use actual qualifiers (including byes), then Sleeper's standard standings.
  teams.filter(t => field.has(Number(t.teamId)))
    .sort((a,b) => 2 * (b.wins - a.wins) + b.ties - a.ties || b.pointsFor - a.pointsFor)
    .forEach((t,i) => { t.playoffSeed = i + 1 })

  const playoffGames = playoffGamesFromSleeperBracket(games ?? [], String)
  const result = computeRookieOrder({ teams, playoffGames, regularSeasonComplete: true })
  const title = league.name.trim() + ' · ' + (Number(league.season) + 1) + ' rookie order'
  const season = Number(league.season)
  const owners = new Map(teams.map(t => [Number(t.teamId),Number(t.teamId)]))
  let ownershipKnown = Array.isArray(trades)
  const seen = new Set<number>()
  for (const t of trades ?? []) {
    if (Number(t.season) !== season+1 || t.round !== 1) continue
    if (!ids.has(t.owner_id) || !ids.has(t.roster_id) || seen.has(t.roster_id)) ownershipKnown = false
    seen.add(t.roster_id)
    owners.set(t.roster_id, t.owner_id)
  }
  const slots = result.slots.map(slot => {
    const team = teams.find(t => t.teamId === slot.teamId)!
    const seed = team.playoffSeed
    const finish = slot.finish?.startsWith('Alive') ? '' : slot.finish
    const id = Number(team.teamId)
    const current = seasonStats(rosters, id)!
    const prior = history?.rosters ?? []
    const previous = seasonStats(prior, id)
    const oldOwner = prior.find(r => r.roster_id === id)?.owner_id
    const newOwner = rosters.find(r => r.roster_id === id)?.owner_id
    const matches = Object.entries(history?.slots ?? {}).filter(([key,value]) =>
      value === id && Number(key) > 0 && Number(key) <= rosters.length)
    const oldSlot = matches.length === 1 ? Number(matches[0][0]) : null
    const movement = oldSlot == null ? null : oldSlot - slot.slot
    const change = previous ? Math.round((current.max - previous.max) * 100) / 100 : null
    return {
      id, current, previous, change, movement,
      ownerId: ownershipKnown ? owners.get(id)! : null,
      playoff: seed != null,
      managerChanged: !!previous && oldOwner !== newOwner,
      oldPick: oldSlot ? '1.' + String(oldSlot).padStart(2, '0') : null,
      pick: '1.' + String(slot.slot).padStart(2, '0'), name: team.name, image: team.image,
      max: team.maxPf.toFixed(2), pending: slot.status !== 'locked',
      detail: seed ? ['Seed ' + seed, finish].filter(Boolean).join(' · ') : 'Non-playoff',
    }
  })
  const rows = slots.map(row => ({
    ...row,
    tradedTo: row.ownerId && row.ownerId !== row.id ? slots.find(s=>s.id===row.ownerId)!.name : null,
    held: ownershipKnown ? slots.filter(s=>s.ownerId===row.id).map(s=>s.pick+(s.pending?'*':'')) : null,
  }))
  const chat = [title, ownershipKnown ? '' : 'Pick ownership unavailable.', 'Original slots • Max PF low to high, then elimination round (worse seed first).',
    ...rows.map(r => [r.pick + (r.pending ? '* ' : ' ') + r.name + (r.tradedTo ? ' → ' + r.tradedTo : ''), r.max + ' Max PF',
      r.detail === 'Non-playoff' ? '' : r.detail].filter(Boolean).join(' | ')),
    rows.some(r => r.pending) ? '* Projected • Runner-up second last, champion last.' : '',
  ].filter(Boolean).join('\n')
  return {
    title, rows, chat, season, leagueName: league.name.trim(), ownershipKnown,
    logo: league.avatar ? 'https://sleepercdn.com/avatars/' + encodeURIComponent(league.avatar) : null,
  }
}

export type SleeperBoard = ReturnType<typeof sleeperBoard>

// Historical reads are optional. Only a completed rookie draft supplies original slots.
const cache = new Map<string, History>()
async function readHistory(id: string, league: League): Promise<History> {
  const cached = cache.get(id)
  if (cached) return cached
  const read = async (path: string) => {
    const res = await fetch('https://api.sleeper.app/v1/' + path, { signal: AbortSignal.timeout(7000) })
    if (!res.ok) throw new Error('Sleeper history unavailable')
    return res.json()
  }
  const prev = league.previous_league_id
  const draftId = league.draft_id
  const [rosters, draft] = await Promise.all([
    prev && /^\d+$/.test(prev) ? read('league/' + prev + '/rosters').catch(() => null) : null,
    draftId && /^\d+$/.test(draftId) ? read('draft/' + draftId).catch(() => null) : null,
  ])
  const history: History = {}
  if (Array.isArray(rosters) && rosters.length && rosters.every(r => r?.settings && r.league_id === prev))
    history.rosters = rosters
  if (draft?.status === 'complete' && draft.league_id === id && draft.season === league.season &&
      draft.settings?.player_type === 1 && draft.slot_to_roster_id)
    history.slots = draft.slot_to_roster_id
  if (history.rosters && history.slots) cache.set(id, history)
  return history
}

export async function fetchSleeperBoard(id: string) {
  if (!/^\d+$/.test(id)) throw new Error('Missing Sleeper league ID.')
  const [league, rosters, users, games, trades] = await Promise.all(
    ['', '/rosters', '/users', '/winners_bracket','/traded_picks'].map(async path => {
      try {
      const response = await fetch('https://api.sleeper.app/v1/league/' + id + path,
        { cache: 'no-store', signal: AbortSignal.timeout(12000) })
      if (!response.ok) throw new Error('Sleeper unavailable.')
      return await response.json()
      } catch (e) {
        if (path === '/traded_picks') return null
        throw e
      }
    }),
  )
  if (!league || !rosters || !users) throw new Error('Sleeper league unavailable.')
  return sleeperBoard({ league, rosters, users, games, trades: Array.isArray(trades) ? trades : null, history: await readHistory(id, league) })
}
export type TeamRow = SleeperBoard['rows'][number]
export const signed = (n: number, digits = 2) => (n > 0 ? '+' : '') + n.toFixed(digits)
export const direction = (m: number | null) => m == null ? '—' : !m ? 'Same' :
  Math.abs(m) + (m > 0 ? ' earlier' : ' later')

export function boardHighlights(rows: TeamRow[]) {
  function leader(label: string, metric: (r:TeamRow)=>number|null, format:(v:number)=>string) {
    const values = rows.map(metric)
    const max = Math.max(...values.map(v=>v ?? -Infinity))
    const winners = rows.filter((_,i)=>values[i]===max)
    return { label, value: winners.length ? format(max) : '—',
      name: winners.length > 1 ? winners.length+' teams tied' : winners[0]?.name ?? 'Unavailable' }
  }
  return [
    leader(rows.some(r=>(r.change ?? 0)>0) ? 'Biggest Max PF gain' : 'Top Max PF change',r=>r.change, v=>signed(v)),
    leader('Best lineup efficiency',r=>r.current.efficiency,v=>v.toFixed(1)+'%'),
    leader('Most first-rounders',r=>r.held?.length ?? null,v=>v+(v===1?' pick':' picks')),
  ]
}

export function reviewMetrics(r: TeamRow) {
  const {previous:p,current:c}=r
  return [
    ['Record', p?.record, c.record, p ? signed(c.wins-p.wins,0)+' W' : null],
    ['Max PF', p?.max.toFixed(2), r.max, r.change == null ? null : signed(r.change)],
    ['Reverse rank', p?.rank, c.rank, p?.rank && c.rank ? signed(c.rank-p.rank,0) : null],
    ['Points scored', p?.scored.toFixed(2), c.scored.toFixed(2), p ? signed(c.scored-p.scored) : null],
    ['Efficiency', p?.efficiency!=null ? p.efficiency.toFixed(1)+'%' : null,
      c.efficiency!=null ? c.efficiency.toFixed(1)+'%' : null,
      p?.efficiency!=null && c.efficiency!=null ? signed(c.efficiency-p.efficiency,1)+' pp' : null],
    ['Next draft', r.oldPick, r.pick+(r.pending?'*':''), direction(r.movement)],
  ].map(line=>line.map(value=>String(value ?? '—')))
}

export function reviewSummary(r: TeamRow) {
  const {current:c,previous:p}=r
  const wins=p ? c.wins-p.wins : 0
  const record = (r.managerChanged?'Manager changed. ':'') + (p ?
    'Max PF ' + (r.change === 0 ? 'held steady' : (r.change! > 0 ? 'rose ' : 'fell ') + Math.abs(r.change!).toFixed(2)) +
    (wins===0 ? ' with the same win total.' : ' and the team won ' + Math.abs(wins) +
    (wins>0?' more':' fewer') + (Math.abs(wins)===1?' game.':' games.')) : 'Previous season unavailable.')
  return record + (r.tradedTo ? ' '+r.tradedTo+' owns this team’s '+(r.pending?'projected ':'')+r.pick+' pick.' : '')
}

