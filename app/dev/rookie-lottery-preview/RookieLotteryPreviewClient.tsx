'use client'

import { useEffect, useState } from 'react'
import { RookieLotteryBoard } from '@/components/draft/RookieLotteryBoard'
import type { WeightedLotteryResult } from '@/lib/draft-lottery/types'
import { drawRookieBalls, rookieBallOdds, rookieLotteryPlan, rookieLotteryRevealEnd } from '@/lib/rookie-order/rookieBallLottery'
import { rookieLotteryBroadcast } from '@/lib/rookie-order/rookieLotteryBroadcast'

const SAMPLE = [
  ['Gridiron Ghosts', 'nyg'], ['The Waiver Wire Wizards of Westchester', ''], ['Fourth & Forever', 'chi'], ['Rebuild Mode', 'car'],
  ['Max PF Merchants', 'no'], ['Taco Tuesday', ''], ['Bench Mob', 'lv'], ['Touchdown Syndicate', 'atl'], ['Hail Mary Poppins', ''],
  ['Kicker Truthers', 'ari'], ['Cold Takes FC', 'gb'], ['Dynasty Dads', 'dal'], ['Red Zone Rangers', ''], ['Two Minute Thrill', 'mia'],
  ['Punt Intended', 'sea'], ['Garbage Time Gods', 'cin'],
] as const

export function RookieLotteryPreviewClient({ options }: { options: Record<string, string | undefined> }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const count = Math.max(1, Number(options.teams) || 6)
    const format = options.format === 'weighted' ? 'weighted' as const : 'nba_2027' as const
    const ranking = options.ranking === 'max_pf' ? 'max_pf' as const : 'record' as const
    const phase = options.phase ?? 'ready'
    const commish = options.role !== 'member'
    const eligible = Array.from({ length: count }, (_, i) => ({ rosterId: `t${i}`, displayName: SAMPLE[i]?.[0] ?? `Franchise ${i + 1}` }))
    const playoff = Array.from({ length: 6 }, (_, i) => ({ rosterId: `p${i}`, displayName: ['Wild Card Willies', 'Bubble Boys', 'Semi Tough', 'Almost Famous', 'Silver Medalists', 'The Champs'][i] }))
    const plan = rookieLotteryPlan(format, count)
    const odds = (phase === 'early' ? [] : rookieBallOdds(eligible, format)).map((row, i) => ({
      ...row, displayName: eligible[i].displayName, limit: null,
      avatarUrl: SAMPLE[i]?.[1] ? `https://sleepercdn.com/images/team_logos/nfl/${SAMPLE[i][1]}.png` : null,
      record: `${2 + Math.floor(i / 2)}-${12 - Math.floor(i / 2)}`, pointsFor: 1288.4 + i * 37.3, maxPf: 1702.6 + i * 41.9,
    }))
    const draw = (runAt: string) => drawRookieBalls({ eligible, playoff, format, runAt, randomIndex: (max) => Math.floor(Math.random() * max) })
    let lottery: WeightedLotteryResult | null = phase === 'done' ? draw(new Date(Date.now() - 600_000).toISOString()) : null
    let scheduledAt = phase === 'scheduled' ? new Date(Date.now() + 2 * 86_400_000 + 5_400_000).toISOString() : null

    const real = window.fetch
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      if (!url.includes('/rookie-draft-order')) return real(input, init)
      const answer = (body: object) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
      if (init?.method === 'POST') { lottery = draw(new Date().toISOString()); return answer({ broadcast: rookieLotteryBroadcast(lottery) }) }
      if (init?.method === 'PATCH') { scheduledAt = JSON.parse(String(init.body)).scheduledAt ?? null; return answer({ ok: true }) }
      const broadcast = rookieLotteryBroadcast(lottery)
      if (url.includes('liveSeason')) return answer({ scheduledAt, broadcast })
      return answer({
        season: 2027, activeSpecialMode: phase === 'none' ? null : 'nba_lottery', supportsSpecialOrders: true, isCommissioner: commish, scheduledAt, ballCount: plan.ballCount, odds,
        viewerRosterIds: [`t${Math.min(1, count - 1)}`], pickOwners: count > 3 ? { t3: { rosterId: 't1', name: SAMPLE[1][0] } } : {},
        finishBalls: phase === 'early' ? plan.balls : [], finishOdds: phase === 'early' ? plan.odds : [], ready: phase !== 'projected' && phase !== 'early', projected: phase === 'projected', warning: null,
        chatPosted: Boolean(lottery && Date.now() > rookieLotteryRevealEnd(lottery)), format, ranking, rankedByPointsFor: false,
        protectedTeams: plan.protectedTeams, protectedFloor: plan.protectedFloor, drawCount: plan.drawCount, broadcast,
      })
    }
    setReady(true)
    return () => { window.fetch = real }
  }, [options])
  return <main className="mx-auto min-w-0 max-w-6xl px-2 py-4 sm:px-4 sm:py-10">{ready && <RookieLotteryBoard leagueId="sample" />}</main>
}
