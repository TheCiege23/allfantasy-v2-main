'use client'

import { useState } from 'react'
import { Anchor, RotateCcw } from 'lucide-react'
import { DEMO_WEEK, publicPirateWeek } from '@/lib/pirate/publicDemo'
import { PirateSeason } from './PirateSeason'
import { PirateActionLauncher } from './PirateActionLauncher'
import './public-pirate.css'

export function PublicPirateDemo() {
  const [week, setWeek] = useState(DEMO_WEEK)
  const [outcome, setOutcome] = useState('')
  const [round, setRound] = useState(0)
  const data = publicPirateWeek(week)
  const home = data.teams.find(t => t.mine)!
  const replay = () => {
    setWeek(DEMO_WEEK)
    setOutcome('')
    setRound(n => n + 1)
  }
  return (
    <section id="demo" className="pirate-public" aria-labelledby="pirate-demo-title">
      <h2 id="pirate-demo-title">Try a Pirate fantasy football matchup</h2>
      <p>You manage {home.name}. Replay Week 6 to protect up to three players, then choose a steal after your win. All teams and scores are examples. No sign-in required.</p>
      <PirateSeason key={round} data={data} leagueId="public-pirate-example" onWeek={setWeek}
        demoActions={<div className="pirate-play">
          {week !== DEMO_WEEK ? <>
            <span>Viewing Week {week} results</span>
            <button type="button" onClick={replay}><Anchor size={16} aria-hidden />Play Week 6</button>
          </> : outcome ? <>
            <span role="status">{outcome}</span>
            <button type="button" onClick={replay}><RotateCcw size={16} aria-hidden />Play again</button>
          </> : <PirateActionLauncher primary="protections" leagueId="public-pirate-example" live={false} onExampleComplete={setOutcome} />}
        </div>}
      />
    </section>
  )
}
