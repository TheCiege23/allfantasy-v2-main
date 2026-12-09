'use client'

import { useEffect, useState } from 'react'
import { buildSGSchedule } from '@/lib/survivor-guillotine/config'
import { sgTribeArt } from '@/lib/survivor-guillotine/visual-model'
import type { SGMode } from '@/lib/survivor-guillotine/types'
import type { Data } from './SurvivorGuillotineLeague'
import styles from './seasonBoards.module.css'

const formats: Record<SGMode, { name: string; detail: string }> = {
  match_play: { name: 'Matchup elimination', detail: 'Tribes submit head-to-head matchups. The winning tribe earns immunity. The lowest eligible team is chopped.' },
  tribe_champion: { name: 'Tribe champion elimination', detail: 'Each tribe submits a champion. The winning champion earns immunity for their tribe. The lowest eligible team is chopped.' },
  tribe_score: { name: 'Tribe score elimination', detail: 'The tribe with the highest average fantasy score earns immunity. The lowest eligible scorers are chopped.' },
  gauntlet: { name: 'The Gauntlet', detail: 'The lowest eligible scorer on each tribe is chopped.' },
  merged: { name: 'Individual elimination', detail: 'The lowest eligible scorer is chopped.' },
  final_three: { name: 'Final Three', detail: 'Final scores determine the finishing order.' },
  off: { name: 'No elimination', detail: 'The field carries over to the next scoring period.' },
}

const eastern = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})

function deadline(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return null
  return <time dateTime={value}>{eastern.format(new Date(value))}</time>
}

function rewardText(kind: string, amount: number) {
  if (kind === 'tribe_blowout_faab') return `${amount} FAAB per member of the tribe with the biggest matchup blowout.`
  if (kind === 'tribe_top_scorer_faab') return `${amount} FAAB to the highest scorer on each tribe.`
  if (kind === 'highest_score_swap') return 'A Swap Token goes to the highest weekly scorer.'
  if (kind === 'highest_score_idol') return 'An Immunity Idol goes to the highest weekly scorer.'
  return null
}

function displayTribe(id: string, labels?: Record<string, string>) {
  return labels?.[id] ?? (/^(tribe|gauntlet)-\d+$|^merged$/.test(id) ? sgTribeArt(id).name : id)
}

export function SGSeasonBoards({ data, canOpenDecisions = false }: { data: Data; canOpenDecisions?: boolean }) {
  const { season, teams, chops, rundown } = data
  const viewerRosterId = data.viewerRosterId ?? data.ownRoster?.id
  const { config, currentPeriod, tribes, tribeDraftState } = season
  const schedule = buildSGSchedule(config).periods
  const [requestedPeriod, setRequestedPeriod] = useState<number | null>(null)
  const [requestedSnapshot, setRequestedSnapshot] = useState<number | null>(null)
  useEffect(() => { setRequestedPeriod(null); setRequestedSnapshot(null) }, [season.leagueId])
  const period = schedule.find(row => row.period === (requestedPeriod ?? Math.max(1, currentPeriod))) ?? schedule[0]
  const calendar = period ? rundown?.[period.period] : undefined
  const inProgress = period?.period === currentPeriod ? season.periodState : null
  const stages = inProgress?.selectionStages?.length ? inProgress.selectionStages : calendar?.selectionStages ?? []
  const history = Object.entries(season.periodHistory).filter(([, entry]) => entry.teams?.length && (!entry.hostedCeremony || entry.hostedCeremony.stage >= 3))
  const archived = history.find(([number]) => Number(number) === requestedSnapshot)?.[1]
  const members = archived?.teams?.map(({ id, tribeId }) => ({ rosterId: id, tribeId, captain: false })) ?? tribes
  const tribesById = new Map<string, typeof members>()
  for (const member of members) {
    const group = tribesById.get(member.tribeId) ?? []
    group.push(member)
    tribesById.set(member.tribeId, group)
  }
  const teamsById = new Map(teams.map(team => [team.legacyRosterId, team]))
  const liveScores = new Map(data.scores.map(score => [score.rosterId, score.totalPoints]))
  const assigned = new Set(members.map(member => member.rosterId))
  const unassigned = teams.filter(team => {
    if (!team.legacyRosterId || assigned.has(team.legacyRosterId)) return false
    return !archived && !team.eliminatedAt
  })
  const rewards = config.rewardChallenges?.filter(challenge => challenge.period === period?.period) ?? []
  const expansion = config.rosterExpansion?.enabled ? config.rosterExpansion.steps.filter(step => step.period === period?.period) : []
  const scoringLabel = config.sport === 'NFL' ? 'Week' : 'Period'

  return <div className={styles.boards}>
    <section id="sg-tribes" className={styles.board} aria-labelledby="sg-tribes-title">
      <div className={styles.heading}>
        <div><span className={styles.kicker}>League directory</span><h2 id="sg-tribes-title">Tribes &amp; managers</h2></div>
        {history.length > 0 && <label>Roster snapshot<select value={archived ? requestedSnapshot! : ''} onChange={event => setRequestedSnapshot(event.target.value ? Number(event.target.value) : null)}>
          <option value="">Current tribes</option>
          {history.sort((a, b) => Number(b[0]) - Number(a[0])).map(([number]) => <option key={number} value={number}>{scoringLabel} {number} · at the chop</option>)}
        </select></label>}
      </div>
      {!archived && tribeDraftState?.phase === 'gauntlet' && <p>Gauntlet captains earn their drafting order from the previous scoring period. {tribeDraftState.status === 'active' ? 'The draft is open.' : 'The draft is complete.'}</p>}
      <div className={styles.cards}>
        {[...tribesById].map(([id, group]) => {
          const leader = group.find(member => member.captain && !teamsById.get(member.rosterId)?.eliminatedAt)
          const captain = !archived && tribeDraftState?.phase === 'gauntlet' ? tribeDraftState.leaders.find(pick => pick.tribeId === id) : null
          const out = (rosterId: string) => archived ? archived.choppedTeamIds.includes(rosterId) : Boolean(teamsById.get(rosterId)?.eliminatedAt)
          return <article className={styles.tribe} key={id}>
            <div className={styles.tribeTitle}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={sgTribeArt(id).buffSrc} alt="" width={56} height={36} />
              <div><h3>{displayTribe(id, config.tribeNames)}</h3><p>{group.filter(member => !out(member.rosterId)).length} remaining</p></div>
            </div>
            <ul className={styles.rosters}>
              {[...group].sort((a, b) => Number(out(a.rosterId)) - Number(out(b.rosterId)) || Number(Boolean(leader?.rosterId === b.rosterId)) - Number(Boolean(leader?.rosterId === a.rosterId))).map(member => {
                const team = teamsById.get(member.rosterId)
                const eligibleLeader = leader?.rosterId === member.rosterId
                const isCaptain = captain?.rosterId === member.rosterId
                const score = archived ? archived.scores[member.rosterId] : liveScores.get(member.rosterId)
                const sittingOut = !archived && season.periodState?.sitOuts.includes(member.rosterId)
                return <li key={member.rosterId}>
                  <div><strong>{team?.ownerName || team?.teamName || 'Manager name unavailable'}{member.rosterId === viewerRosterId ? ' (you)' : ''}</strong>
                    {team?.ownerName && team.teamName && team.ownerName !== team.teamName && <small>{team.teamName}</small>}</div>
                  <div className={styles.managerStatus}>
                    {out(member.rosterId) ? <span className={styles.badge}>Chopped</span> : isCaptain ? <span className={styles.badge}>Gauntlet captain</span>
                      : eligibleLeader ? <span className={styles.badge}>Tribe leader</span> : null}
                    {sittingOut && <span className={styles.badge}>Sitting out</span>}
                    {currentPeriod > 0 && typeof score === 'number' && <span aria-label="Fantasy points">{score.toFixed(1)} pts</span>}
                  </div>
                </li>
              })}
            </ul>
            {!leader && !captain && !archived && id !== 'merged' && <p className={styles.muted}>Tribe leader pending.</p>}
          </article>
        })}
      </div>
      {!tribesById.size && <p>Tribe assignments will appear once they’re published.</p>}
      {unassigned.length > 0 && <details className={styles.reserve}><summary>Awaiting tribe assignment ({unassigned.length})</summary>
        <ul className={styles.rosters}>{unassigned.map(team => <li key={team.legacyRosterId}>{team.ownerName || team.teamName}</li>)}</ul>
      </details>}
      {!archived && chops.length > 0 && <a className={styles.textLink} href="#sg-chop">See the published chops</a>}
    </section>

    <section id="sg-challenges" className={styles.board} aria-labelledby="sg-challenges-title">
      <div className={styles.heading}>
        <div><span className={styles.kicker}>Weekly rundown</span><h2 id="sg-challenges-title">Challenges &amp; rewards</h2></div>
        {period && <label>Scoring {scoringLabel.toLowerCase()}<select value={period.period} onChange={event => setRequestedPeriod(Number(event.target.value))}>
          {schedule.map(item => <option key={item.period} value={item.period}>{scoringLabel} {item.period}</option>)}
        </select></label>}
      </div>
      {period ? <>
        <div className={styles.rundown}>
          <span className={styles.kicker}>{scoringLabel} {period.period} · {period.teamsEntering} entering</span>
          <h3>{formats[period.mode].name}</h3><p>{period.mode === 'gauntlet' && (config.gauntletTribeImmunity || config.gauntletElimination === 'league_lowest_two')
            ? `The two lowest eligible teams are chopped.${config.gauntletTribeImmunity ? ' The tribe awarded immunity is safe.' : ''}` : formats[period.mode].detail}</p>
        </div>
        <div className={styles.cards}>
          <article className={styles.tribe}><h3>Schedule</h3>
            {stages.length ? <ol className={styles.stages}>{stages.map((stage, index) => <li key={index}>
              <strong>{displayTribe(stage.tribeId, config.tribeNames)}</strong>
              <span>{period.mode === 'tribe_champion' ? 'Champion submission' : `${stage.count} ${stage.count === 1 ? 'matchup' : 'matchups'}`}</span>
              {deadline(stage.deadlineAt)}
            </li>)}</ol> : inProgress?.selectionDeadlineAt || calendar?.selectionDeadlineAt ? <p>Submissions close {deadline(inProgress?.selectionDeadlineAt ?? calendar?.selectionDeadlineAt)}.</p> : null}
            {deadline(inProgress?.ceremonyAt ?? calendar?.ceremonyAt) ? <p>Chop Night {deadline(inProgress?.ceremonyAt ?? calendar?.ceremonyAt)}</p> : <p>Ceremony date pending.</p>}
          </article>
          <article className={styles.tribe}><h3>Rewards &amp; roster</h3>
            {rewards.length ? rewards.map(reward => <p key={reward.kind}>{rewardText(reward.kind, reward.amount)}</p>) : <p>No reward challenge scheduled for this {scoringLabel.toLowerCase()}.</p>}
            {config.shufflePeriods.includes(period.period + 1) && <p>Tribes shuffle after this {scoringLabel.toLowerCase()}.</p>}
            {expansion.length > 0 && <p>Roster expansion: {expansion.map(step => `+${step.count} ${step.slot}`).join(', ')} and +{config.rosterExpansion!.benchPerExpansion} bench.</p>}
          </article>
        </div>
        {canOpenDecisions && inProgress && !inProgress.ceremonyStarted && ['match_play', 'tribe_champion'].includes(period.mode) &&
          <a className={styles.textLink} href="#sg-choose">Open this week’s tribe decisions</a>}
      </> : <p>The schedule will appear once the league rules are saved.</p>}
    </section>
  </div>
}
