'use client'

import { useEffect, useRef, useState } from 'react'
import type { DrumBall, DrumDraw, DrumTeam, LotteryScene } from './rookieLotteryScene'

export type { DrumBall, DrumDraw, DrumTeam }

/**
 * The glass drum. Decoration only: every pick is also written out beside it, so the drum is hidden
 * from screen readers, stands still for anyone who asked for less motion, and falls back to a plain
 * picture while the glass one loads or where WebGL is off.
 */
export function RookieLotteryDrum({ teams, balls, mixing, out, draw, still }: {
  teams: readonly DrumTeam[]
  balls: readonly DrumBall[]
  mixing: boolean
  /** Teams that already have their pick: their balls leave the drum. */
  out: ReadonlySet<string>
  /** The ball coming out now. A new `key` starts a new reveal. */
  draw: (DrumDraw & { key: string }) | null
  still: boolean
}) {
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<LotteryScene | null>(null)
  const [flat, setFlat] = useState(false)
  const [ready, setReady] = useState(false)
  const contents = JSON.stringify([teams, balls])

  useEffect(() => {
    let gone = false
    setReady(false)
    const load = () => import('./rookieLotteryScene')
    // A dropped connection gets a second try before the plain picture.
    void load().catch(load).then(({ createLotteryScene }) => {
      if (gone || !host.current) return
      const [sceneTeams, sceneBalls] = JSON.parse(contents) as [DrumTeam[], DrumBall[]]
      scene.current = createLotteryScene(host.current, { teams: sceneTeams, balls: sceneBalls, still })
      setFlat(false)
      setReady(true)
    }).catch(() => { if (!gone) setFlat(true) })
    return () => {
      gone = true
      scene.current?.dispose()
      scene.current = null
    }
  }, [contents, still])

  useEffect(() => { if (ready) scene.current?.setMixing(mixing) }, [mixing, ready])
  useEffect(() => { if (ready) scene.current?.setOut(out) }, [out, ready])
  const drawn = useRef(draw)
  drawn.current = draw
  const drawKey = draw?.key ?? null
  useEffect(() => {
    if (!ready) return
    if (drawn.current) scene.current?.draw(drawn.current)
    else scene.current?.clearDraw()
  }, [drawKey, ready])

  const colors = new Map(teams.map((team) => [team.id, team.color]))
  return (
    <div ref={host} className="drum" aria-hidden data-testid="lottery-drum">
      {(flat || !ready) && (
        <div className={flat ? 'flat-drum' : 'flat-drum waiting'}>
          {balls.filter((ball) => !ball.teamId || !out.has(ball.teamId)).slice(0, 40).map((ball) => (
            <span key={ball.number} style={{ background: colors.get(ball.teamId ?? '') ?? '#e9f3fa' }}><b>{ball.number}</b></span>
          ))}
        </div>
      )}
    </div>
  )
}
