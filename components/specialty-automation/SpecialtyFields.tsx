'use client'

import { useState } from 'react'
import type { SeasonChoices, SwapTeam } from '@/lib/specialty-automation/seasonChoices'
import type { SeasonAction } from '@/lib/specialty-automation/seasonActions'

type Choices = NonNullable<SeasonChoices>
export const field = 'mt-1 block min-w-0 w-full rounded-lg border border-slate-600 bg-slate-900 p-2 text-sm text-white'

function matchups(choices: Extract<Choices, { kind: 'vampire_swap' }>) {
  const teams = new Map(choices.teams.map(t => [t.id, t]))
  return choices.games.flatMap(({ week, a, b }) => [[a, b], [b, a]].flatMap(([one, two]) => {
    const vampire = teams.get(one!)
    const opponent = teams.get(two!)
    if (!vampire || !opponent) return []
    return [{ week, vampire, opponent, key: JSON.stringify([week, one, two]) }]
  }))
}

export function selectedAction(c: Choices, season: number, home: string, data: FormData): SeasonAction | null {
  if (!data.has('confirm')) return null
  if (c.kind === 'crown_release') {
    const week = Number(data.get('week'))
    return c.weeks.includes(week) ? { kind: c.kind, season, week, rule: 'top_three_to_waivers' } : null
  }
  if (c.kind === 'royal_standings') {
    const chosen = c.leagues.filter(l => l.id === home || data.has('include-' + l.id))
    if (!chosen.some(l => l.id === home) || chosen.length < 2 || chosen.length > 7 ||
        new Set(chosen.map(l => l.sport)).size !== chosen.length) return null
    const legs = chosen.map(l => ({ leagueId: l.id, weight: Number(data.get('weight-' + l.id)) }))
    if (legs.some(l => !Number.isInteger(l.weight) || l.weight < 1 || l.weight > 100)) return null
    return { kind: c.kind, season, rule: 'weighted_finish', legs }
  }
  const game = matchups(c).find(g => g.key === data.get('game'))
  const give = game?.vampire.players.find(p => p.playerId === data.get('give'))
  const take = game?.opponent.players.find(p => p.playerId === data.get('take'))
  if (!game || !give || !take || give.position !== take.position || give.playerId === take.playerId) return null
  return { kind: c.kind, season, rule: 'same_position_on_win', week: game.week,
    vampireRosterId: game.vampire.id, opponentRosterId: game.opponent.id,
    givePlayerId: give.playerId, takePlayerId: take.playerId }
}

function SwapFields({ choices, es }: { choices: Extract<Choices, { kind: 'vampire_swap' }>; es: boolean }) {
  const [pick, setPick] = useState('')
  const [give, setGive] = useState('')
  const games = matchups(choices)
  const game = games.find(g => g.key === pick)
  const position = game?.vampire.players.find(p => p.playerId === give)?.position
  const prompt = <option value="">{es ? 'Selecciona' : 'Select'}</option>
  const option = (p: SwapTeam['players'][number]) =>
    <option key={p.playerId} value={p.playerId}>{p.playerName} · {p.position} {p.team}</option>
  const eligible = game?.opponent.players.filter(p => p.position === position && p.playerId !== give) ?? []
  return <>
    <p>{es ? 'El intercambio solo se hará si gana el Vampiro. Ambos jugadores deben estar disponibles y jugar en la misma posición.' :
      'Swap only after a final Vampire win. Both players must be unlocked and play the same position.'}</p>
    <label className="block">{es ? 'Semana y equipo Vampiro' : 'Week and Vampire team'}
      <select required className={field} name="game" value={pick} onChange={e => { setPick(e.target.value); setGive('') }}>
        {prompt}
        {games.map(({ week, vampire, opponent, key }) =>
          <option key={key} value={key}>{es ? 'Semana' : 'Week'} {week} · {vampire.name} ({es ? 'Vampiro' : 'Vampire'}) vs {opponent.name}</option>)}
      </select>
    </label>
    {game && <>
      <label className="block">{es ? 'Entrega de' : 'Give from'} {game.vampire.name}
        <select name="give" className={field} required value={give} onChange={e => setGive(e.target.value)}>
          {prompt}{game.vampire.players.map(option)}
        </select>
      </label>
      <label className="block">{es ? 'Recibe de' : 'Take from'} {game.opponent.name}
        <select key={pick + give} name="take" className={field} required disabled={!position}>
          {prompt}{eligible.map(option)}
        </select>
      </label>
      {position && !eligible.length && <p>{es ? 'Sin jugadores compatibles.' : 'No matching players available.'}</p>}
    </>}
  </>
}

function LeagueWeight({ id, name, home, es }: { id: string; name: string; home: boolean; es: boolean }) {
  const [included, setIncluded] = useState(home)
  return <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-700 py-2">
    <label className="break-words"><input type="checkbox" disabled={home} checked={included} name={'include-' + id}
      onChange={e => setIncluded(e.target.checked)} /> {name} {home && (es ? '(actual)' : '(home)')}</label>
    {included && <label className="flex items-center gap-2">{es ? 'Peso' : 'Weight'}
      <input aria-label={(es ? 'Peso ' : 'Weight ') + name} name={'weight-' + id} type="number"
        className="w-20 rounded-lg border border-slate-600 bg-slate-900 p-2" required min={1} max={100} defaultValue={1} />
    </label>}
  </div>
}

export function hasOptions(choices: SeasonChoices, home: string) {
  if (!choices) return false
  if (choices.kind === 'vampire_swap') return choices.games.length > 0
  if (choices.kind === 'crown_release') return choices.weeks.length > 0
  return choices.leagues.some(l => l.id === home) && new Set(choices.leagues.map(l => l.sport)).size > 1
}

export default function SpecialtyFields({ choices, home, es }: { choices: Choices; home: string; es: boolean }) {
  const [confirmed, setConfirmed] = useState(false)
  if (!hasOptions(choices, home)) return <p>{choices.kind === 'royal_standings'
    ? (es ? 'Finaliza esta liga y otra de un deporte distinto.' : 'Finish this league and another sport under the same owner first.')
    : (es ? 'No hay semanas elegibles de temporada regular.' : 'No eligible regular-season weeks are available.')}</p>
  return <>
    <div className="space-y-3" onChange={() => setConfirmed(false)}>
      {choices.kind === 'vampire_swap' && <SwapFields choices={choices} es={es} />}
      {choices.kind === 'crown_release' && <>
        <p>{es ? 'Si el campeón pierde incluso con la ventaja de 10 puntos, sus tres mejores anotadores, incluidos los suplentes, quedan disponibles para reclamos. Si hay un empate por el tercer puesto, el comisionado debe revisarlo.' :
          'If the crown holder loses with the 10-point bonus, the three highest scorers go to waivers, including bench players. Ties at the cutoff require review.'}</p>
        <label className="block">{es ? 'Semana' : 'Week'}
          <select name="week" required className={field} defaultValue="">
            <option value="">{es ? 'Selecciona' : 'Select'}</option>
            {choices.weeks.map(w => <option key={w} value={w}>{w}</option>)}
          </select>
        </label>
      </>}
      {choices.kind === 'royal_standings' && <>
        <p>{es ? 'Elige de 2 a 7 deportes con los mismos participantes. Asigna un peso de 1 a 100. El último recibe un punto y cada puesto superior suma uno antes de aplicar el peso.' :
          'Choose 2–7 distinct sports with the same managers. Set weights from 1 to 100. Last place earns one point, each higher place earns one more, then the weight applies.'}</p>
        {choices.leagues.map(l => <LeagueWeight id={l.id} key={l.id} home={l.id === home} name={l.name + ' · ' + l.sport} es={es} />)}
      </>}
    </div>
    <label className="block"><input name="confirm" required type="checkbox" checked={confirmed}
      onChange={e => setConfirmed(e.target.checked)} /> {es ? 'Confirmo la regla y las selecciones.' : 'I confirm the rule and selections.'}</label>
  </>
}
