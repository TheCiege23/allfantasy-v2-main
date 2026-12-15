'use client'

import { useRef, useState, type ReactNode } from 'react'
import { Anchor, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, Shield } from 'lucide-react'
import type { MirrorSide, PirateMirror } from '@/lib/pirate/sleeperMirror'
import { PirateActionLauncher } from './PirateActionLauncher'
import './pirate-season.css'

function points(value: number | null) {
  return value == null || !Number.isFinite(value) ? '—' : value.toFixed(2)
}

function Portrait({ team }: { team: MirrorSide }) {
  const [failed, setFailed] = useState('')
  return <span className="ps-face" aria-hidden>
    {team.avatar && failed !== team.avatar
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={team.avatar} alt="" loading="lazy" onError={() => setFailed(team.avatar!)} />
      : team.name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase()}
  </span>
}

type Panel = 'Matchups' | 'Starters' | 'Standings'
type Props = {
  leagueId: string; data: PirateMirror; onWeek: (week: number) => void
  pending?: boolean; onRefresh?: () => void; demoActions?: ReactNode
}

export function PirateSeason({ leagueId, data, onWeek, onRefresh, pending, demoActions }: Props) {
  const [panel, setPanel] = useState<Panel>('Matchups')
  const [selection, setSelection] = useState<string | null>(null)
  const top = useRef<HTMLDivElement>(null)
  const practice = useRef<HTMLDivElement>(null)
  const { week, season, current, weeks, games, teams } = data
  const index = weeks.indexOf(week)
  const mine = teams.find(t => t.mine)
  const byId = new Map(teams.map(team => [team.id, team]))
  const selected = byId.get(selection ?? '') ?? mine ?? byId.get(games[0]?.[0] ?? '') ?? teams[0]
  const pair = games.find(game => selected && game.includes(selected.id))
  const opponent = byId.get(pair?.find(id => id !== selected?.id) ?? '')
  const scoresKnown = selected?.points != null || opponent?.points != null
  const future = current != null && week > current
  const syncTime = data.syncedAt ? new Date(data.syncedAt) : null
  function show(id: string) {
    setSelection(id)
    setPanel('Starters')
    top.current?.focus({ preventScroll: true })
    if ((top.current?.getBoundingClientRect().top ?? 0) < 0) top.current?.scrollIntoView({ block: 'start' })
  }
  function side(team: MirrorSide) {
    return <button type="button" className="ps-side" key={team.id} onClick={() => show(team.id)}
      aria-label={'View starters for ' + team.name}>
      <Portrait team={team} />
      <span className="ps-name">{team.name}</span>
      <span className="ps-record">{team.mine && <b>You · </b>}{team.record ?? 'No record yet'}</span>
      <strong>{points(team.points)}</strong>
    </button>
  }
  return <section className="ps" aria-label="Pirate League scores" aria-busy={pending}>
    <div className="ps-horizon" tabIndex={-1} ref={top}>
      <div className="ps-heading">
        <span><Anchor size={16} aria-hidden /> Pirate League · {demoActions ? 'Demo' : season}</span>
        <div className="ps-picker">
          <button type="button" aria-label="Previous week" disabled={pending || index <= 0} onClick={() => onWeek(weeks[index - 1]!)}><ChevronLeft size={18} /></button>
          <label>Week {week}<ChevronDown size={14} aria-hidden />
            <select aria-label="Scoreboard week" value={week} disabled={pending} onChange={event => onWeek(Number(event.target.value))}>
              {weeks.map(w => <option value={w} key={w}>Week {w}{w === current ? ' · current' : ''}</option>)}
            </select>
          </label>
          <button type="button" aria-label="Next week" disabled={pending || index === weeks.length - 1} onClick={() => onWeek(weeks[index + 1]!)}><ChevronRight size={18} /></button>
        </div>
      </div>
      <div className="ps-versus" aria-live="polite">
        {selected && side(selected)}
        {opponent ? <><span className="ps-vs">VS</span>{side(opponent)}</> : <span className="ps-bye">No paired matchup on file</span>}
      </div>
      <div className="ps-source">
        <span>{demoActions ? 'Week ' + week + ' · Final · Sample scores' : pending ? 'Updating…' : future ? 'Scheduled' : scoresKnown ? 'Sleeper scores' : 'Scores pending'}
          {syncTime && !future && !pending && <time dateTime={syncTime.toISOString()} suppressHydrationWarning> · {syncTime.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>}
        </span>
        {onRefresh && <button type="button" disabled={pending} aria-label="Refresh synced scores" onClick={onRefresh}><RefreshCw size={15} /></button>}
      </div>
    </div>
    {demoActions && week === current && mine && !pair?.includes(mine.id)
      ? <div className="pirate-play"><button type="button" onClick={() => setSelection(null)}>Back to my matchup</button></div>
      : demoActions}
    <nav aria-label="Explore the league" className="ps-tabs">
      {(['Matchups', 'Starters', 'Standings'] as const).map(name =>
        <button type="button" key={name} aria-pressed={panel === name} onClick={() => setPanel(name)}>{name}</button>)}
    </nav>
    <div className="ps-body">
      <div className="ps-meta">
        <span>{panel === 'Standings' ? 'Season record · Points for' : panel === 'Matchups' ? 'Week ' + week + ' · All matchups' : 'Week ' + week + ' · Starter points'}</span>
        {mine && selected !== mine ? <button type="button" onClick={() => setSelection(null)}>My team</button>
          : !demoActions && <button type="button" aria-haspopup="dialog" onClick={() => practice.current?.querySelector('button')?.click()}>Try Pirate</button>}
      </div>
      {panel === 'Matchups' && <>
        {games.map(([a,b]) => {
          const left = byId.get(a)!
          const right = byId.get(b)!
          return <button type="button" className="ps-game" key={a} onClick={() => show(left.id)} data-active={pair?.includes(a)}>
            <span className="ps-team"><Portrait team={left} /><span>{left.name}</span></span>
            <span className="ps-score"><b>{points(left.points)}</b><i>·</i><b>{points(right.points)}</b></span>
            <span className="ps-team"><span>{right.name}</span><Portrait team={right} /></span>
          </button>
        })}
        {teams.filter(t => !games.some(game => game.includes(t.id))).map(t =>
          <button type="button" className="ps-alone" key={t.id} onClick={() => show(t.id)}>{t.name} · No paired matchup</button>)}
      </>}
      {panel === 'Standings' && teams.map(t =>
        <button type="button" className="ps-standing" data-active={selected === t} key={t.id} onClick={() => show(t.id)}>
          <span>{t.rank ?? '—'}</span><Portrait team={t} /><b>{t.name}{t.mine ? ' (you)' : ''}</b>
          <span>{t.record ?? '—'}</span><strong>{points(t.seasonPoints)}</strong><ChevronRight size={14} aria-hidden />
        </button>)}
      {panel === 'Starters' && <div className="ps-lineups">
        {[selected, opponent].map(team => team && <div key={team.id}>
          <h3>{team.name}</h3>
          {team.starters.length ? team.starters.map((player, i) =>
            <div className="ps-player" key={i}><small>{player.position ?? '—'}</small><span>{player.name}</span><b>{points(player.points)}</b></div>)
            : <p>{future ? 'Upcoming matchup' : 'No starter scores on file for this week.'}</p>}
        </div>)}
      </div>}
    </div>
    {!demoActions && <div className="ps-practice" ref={practice}>
      <div><strong><Shield size={16} aria-hidden />Try a Pirate week</strong><span>Sample teams only. Sleeper stays unchanged.</span></div>
      <PirateActionLauncher leagueId={leagueId} primary="protections" live={false} />
    </div>}
  </section>
}
