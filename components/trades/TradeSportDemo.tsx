'use client'

import { useRef, useState } from 'react'
import { fillLineup } from '@/lib/decision-os/trade/rosterImpact'

const hockey = [
  { playerId: 'wing', name: 'First-line winger', position: 'LW', points: 12, shots: 14, goalieGames: 0 },
  { playerId: 'depth', name: 'Bench winger', position: 'LW', points: 8, shots: 9, goalieGames: 0 },
  { playerId: 'starting', name: 'Current goalie', position: 'G', points: 9, shots: 0, goalieGames: 1 },
  { playerId: 'target', name: 'Incoming goalie', position: 'G', points: 14, shots: 0, goalieGames: 2 },
]
const lineup = (mode: 'points' | 'categories', after: boolean) => {
  const players = hockey.filter((player) => after ? player.playerId !== 'wing' : player.playerId !== 'target')
  const selected = fillLineup(players.map((player) => ({ ...player, projectedPoints: mode === 'points' ? player.points : player.shots + player.goalieGames })),
    ['LW', 'G'], { LW: ['LW'], G: ['G'] })
  const starters = players.filter((player) => selected.starterIds.includes(player.playerId))
  return { points: starters.reduce((sum, player) => sum + player.points, 0),
    shots: starters.reduce((sum, player) => sum + player.shots, 0),
    goalieGames: starters.reduce((sum, player) => sum + player.goalieGames, 0) }
}

export function TradeSportDemo({ sport }: { sport: 'NHL' | 'MLB' }) {
  const [mode, setMode] = useState<'points' | 'categories'>('points')
  const [goal, setGoal] = useState<'now' | 'future'>('now')
  const completed = useRef(false)
  const recordExample = () => {
    if (completed.current) return
    completed.current = true
    void fetch('/api/analytics/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ event: 'product.trade.demo_completed', toolKey: 'trade_evaluator', meta: { sport } }) }).catch(() => {})
  }
  const before = lineup(mode, false)
  const after = lineup(mode, true)
  const button = 'rounded-full border border-white/25 px-4 py-2 text-sm font-medium aria-pressed:border-cyan-300 aria-pressed:bg-cyan-300/15'

  return <section className="my-8 rounded-2xl border border-white/15 bg-white/5 p-5 sm:p-7" id="example">
    <h2 className="text-2xl font-bold">{sport === 'NHL' ? 'Would you trade a winger for a goalie?' : 'Would you trade a veteran for a prospect and a pick?'}</h2>
    <p className="mt-2 text-sm text-white/75">Example with fictional assets and projections.</p>
    {sport === 'NHL' ? <>
      <div className="my-4 flex flex-wrap gap-2">
        <button type="button" className={button} aria-pressed={mode === 'points'} onClick={() => setMode('points')}>Points</button>
        <button type="button" className={button} aria-pressed={mode === 'categories'} onClick={() => { setMode('categories'); recordExample() }}>Categories</button>
      </div>
      <div className="space-y-1" aria-live="polite">{mode === 'points'
        ? <><p className="font-semibold">Consider accepting · {before.points} → {after.points} projected points</p>
            <p>Your bench winger starts. The goalie upgrade covers the lost scoring.</p></>
        : <><p className="font-semibold">Depends on the categories you need</p>
            <p>Shots {before.shots} → {after.shots} · Goalie games {before.goalieGames} → {after.goalieGames}</p>
            <p>If two goalie games are required, this deal reaches the minimum in this example.</p></>}</div>
    </> : <>
      <div className="my-4 flex flex-wrap gap-2">
        <button type="button" className={button} aria-pressed={goal === 'now'} onClick={() => setGoal('now')}>Contend this season</button>
        <button type="button" className={button} aria-pressed={goal === 'future'} onClick={() => { setGoal('future'); recordExample() }}>Build for next season</button>
      </div>
      <div className="space-y-1" aria-live="polite">{goal === 'now'
        ? <><p className="font-semibold">Counter for a hitter you can start</p><p>The veteran projects for 20 home runs. Your current replacement projects for 11.</p></>
        : <><p className="font-semibold">Consider accepting in a keeper league</p><p>You add a prospect with three eligible keeper seasons and a future first-round pick.</p></>}</div>
    </>}
  </section>
}
