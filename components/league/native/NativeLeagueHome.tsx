'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { LeagueSection, CustomizeLeagueLink } from '@/components/league/LeagueDisplayPreferences'
import { ArrowRight, PlayCircle, Shield } from 'lucide-react'
import type { UserLeague, UserLeagueTeam } from '@/app/dashboard/types'
import { CommissionerSetupChecklist } from '@/components/league/CommissionerSetupChecklist'
import { GuillotineAutopilotCard } from '@/components/guillotine/GuillotineAutopilotCard'
import { LeagueActivityFeedCard } from '@/components/league/native/LeagueActivityFeedCard'
import { LeagueSeatTracker } from '@/components/league/native/LeagueSeatTracker'
import { LeagueStakesCard, stakesFormatFor } from '@/components/league/native/LeagueStakesCard'
import { LeagueYourWeekStrip } from '@/components/league/native/LeagueYourWeekStrip'
import { LeagueRulesHomeHost } from '@/components/league/native/LeagueRulesHomeHost'
import { readSurvivorFullSeasonPlan } from '@/lib/survivor/survivorFullSeasonPlan'
import { describeEliminationSchedule } from '@/lib/survivor/survivorEliminationSchedule'
import { normalizeSurvivorFoundationSettings } from '@/lib/survivor/survivorSettings'
import { nativeLeaguePhase } from '@/lib/league/nativeLeagueNavigation'
import { parseTournamentChampion } from '@/lib/tournament/seasonRenewalRecords'
import { isLeagueEligibleForDispersalDraft } from '@/lib/league/dispersal-draft-eligibility'
import { sortTeamsForManagerListing, type LeagueSeasonSnapshot } from '@/lib/league/sort-teams-standings'
import { resolveRedraftIdentity } from '@/lib/league-media/redraftIdentity'
import { buildPlayoffRace, draftCountdown } from '@/lib/league-media/redraftLeagueHome'
import { formatScoringMode } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { RedraftPlayoffRace } from '@/components/league/native/redraft/RedraftPlayoffRace'
import { RedraftLastWeekRecap } from '@/components/league/native/redraft/RedraftLastWeekRecap'
import '@/components/league/native/redraft-home.css'

function DraftCountdown({ dateIso }: { dateIso: string | null }) {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => { setNow(Date.now()); const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  const date = dateIso ? new Date(dateIso).getTime() : NaN
  const seconds = now != null && Number.isFinite(date) ? Math.max(0, Math.floor((date - now) / 1000)) : null
  const parts = seconds == null ? ['—', '—', '—', '—'] : [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0'))
  return <div className="nl-draft-countdown" aria-label={seconds == null ? 'Draft time not set' : 'Time until draft'}>{parts.map((value, i) => <div key={i}><strong>{value}</strong><span>{['Days', 'Hours', 'Minutes', 'Seconds'][i]}</span></div>)}</div>
}

/** A clock that moves every 30s — enough for a draft countdown, cheap for a page. Idle unless active. */
function useHalfMinuteClock(active: boolean): number | null {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [active])
  return now
}
import { usesDynastyBackground } from '@/lib/league-media/dynastyBackground'
import { DynastyPickCapitalCard, DynastyPipelineCard, DynastyRafters, useDynastyHubRead } from '@/components/league/native/DynastyLeagueHomeExtras'

export function NativeLeagueHome({ league, teams, userTeamId, isCommissioner, draftDateIso, snapshot, settingsOpen, onOpenSettings, onSelectTab, inviteCode = '', availableTabIds, imported = false }: {
  league: UserLeague
  teams: UserLeagueTeam[]
  userTeamId: string | null
  isCommissioner: boolean
  draftDateIso: string | null
  snapshot: LeagueSeasonSnapshot | null
  settingsOpen: boolean
  onOpenSettings: (panel?: string | null) => void
  onSelectTab: (id: string) => void
  /** The league's invite code (settings.inviteCode, else the newest active invite token). */
  inviteCode?: string
  /** The league's tab ids, so the dynasty extras link only to tabs this league actually has. */
  availableTabIds?: readonly string[]
  /**
   * Synced from another platform (Fantrax, Sleeper…). Since 2026-11-22 imported leagues share this home. Everything
   * that only an AllFantasy-hosted league has is left out: seats and invites (a 140-team Fantrax league read as
   * "1 of 140 joined"), the setup checklist, league health by claimed seats, the draft board, the AF engines
   * (stakes, Guilly autopilot, Survivor), the rules card and the lineup strip (lineups are set on the host — the
   * "What's next?" panel above says so and links there). What stays reads data an import has: your team, the
   * standings, recent activity, and League chat only when the league has a chat tab.
   */
  imported?: boolean
}) {
  const hosted = !imported
  /** Imported leagues only: is this tab in the league's list. A native league keeps every button it had. */
  const hasTab = (id: string) => hosted || !availableTabIds || availableTabIds.includes(id)
  const phase = nativeLeaguePhase(league)
  const previousChampion = league.leagueVariant === 'season_tournament'
    ? parseTournamentChampion(league.settings?.previousTournamentChampion)
    : null
  /* Dynasty extras (rafters, pick capital, pipeline) mount only for a dynasty league; for any other
     league this flag is false, nothing is fetched, and the markup below is unchanged. */
  const dynasty = hosted && usesDynastyBackground(league)
  const dynastyHub = useDynastyHubRead(league.id, dynasty)
  const predraft = phase === 'Setup' || phase === 'Draft'
  const inSeason = phase === 'Regular season' || phase === 'Playoffs'
  const survivor = league.leagueVariant === 'survivor' || league.format.toLowerCase() === 'survivor'
  const plan = readSurvivorFullSeasonPlan(league.settings)
  const survivorRules = survivor ? normalizeSurvivorFoundationSettings(league.settings as Record<string, unknown> | null) : null
  const hostOnly = isCommissioner && (league.settings as Record<string, unknown> | null)?.commissionerParticipationMode === 'non_participating_host'
  const team = teams.find(row => row.id === userTeamId)
  const claimedSeats = teams.filter(row => row.claimedByUserId).length
  // Seats matter until the league is full or drafted; after that the card would only take space.
  const showSeats = hosted && (predraft || claimedSeats < league.teamCount)
  const stakesFormat = hosted ? stakesFormatFor(league) : null
  const ordered = sortTeamsForManagerListing(teams, league, snapshot)
  const standings = ordered.slice(0, 6)
  /*
   * Redraft identity, batch A1 (docs/design/redraft-tab-inventory.md): a native redraft league gets the
   * season-race home — score bug, playoff race, last week's recap, a draft countdown. Every other format
   * renders exactly what it did. Each piece drops when its data does not exist
   * (lib/league-media/redraftLeagueHome.ts says what each one needs).
   */
  const redraft = hosted ? resolveRedraftIdentity(league) : null
  const race = redraft && inSeason ? buildPlayoffRace(ordered, league.settings, userTeamId) : null
  const currentWeek = typeof league.currentWeek === 'number' ? league.currentWeek : null
  const season = Number(league.season)
  const recapWeek = redraft && inSeason && formatScoringMode(league.settings) === 'Points' && currentWeek != null && currentWeek > 1 && Number.isFinite(season) ? currentWeek - 1 : null
  const now = useHalfMinuteClock(Boolean(redraft && predraft && draftDateIso))
  const countdown = redraft && predraft && now !== null ? draftCountdown(draftDateIso, now) : null
  const date = draftDateIso ? new Date(draftDateIso) : null
  /*
   * Handoff §3: the third pre-draft tile is the Supplemental draft — late joiners and dispersal
   * pools, commissioner-run. In this repo that is the dispersal draft (specs 02–05_SUPPLEMENTAL_DRAFT_*
   * named /supplemental-draft/setup; what shipped is /league/:id/dispersal-draft/setup, gated to
   * dynasty-style leagues by isLeagueEligibleForDispersalDraft). A redraft league cannot run one, so
   * its commissioner keeps the Draft settings tile rather than a link to a page that refuses them.
   */
  const supplementalEligible = isLeagueEligibleForDispersalDraft({ isDynasty: Boolean(league.isDynasty), leagueType: league.leagueType ?? null, leagueVariant: league.leagueVariant ?? null })
  const supplementalTile = supplementalEligible
    ? isCommissioner
      // It opens the DISPERSAL draft, so it says so (2026-11-30): it was labelled "Supplemental draft",
      // which did not exist. An orphaned team's players, picks and FAAB, drafted by the other teams.
      ? <><Link href={`/league/${encodeURIComponent(league.id)}/supplemental-draft/setup`} data-testid="native-home-supplemental"><h3>Supplemental draft</h3><p>An extra draft from free agents — rookies and prospects by default. Commissioner-run.</p></Link><Link href={`/league/${encodeURIComponent(league.id)}/dispersal-draft/setup`} data-testid="native-home-dispersal"><h3>Dispersal draft</h3><p>An orphaned team’s players and picks, drafted by the other teams.</p></Link></>
      : <div data-testid="native-home-supplemental"><h3>Supplemental &amp; dispersal drafts</h3><p>Extra drafts from free agents or an orphaned team. Your commissioner runs them.</p></div>
    : isCommissioner
      ? <button type="button" onClick={() => onOpenSettings('draft')}><h3>Draft settings</h3><p>Order, clock, and manager readiness.</p></button>
      : null
  const draftLabel = date && Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Schedule or start manually'
  return <div className="nl-home" data-testid="native-league-home">
    <div className="nl-home-primary">
      {previousChampion && <section className="nl-card border-amber-300/30 bg-amber-300/5" aria-label="Previous tournament champion" data-testid="previous-tournament-champion">
        <p className="text-sm font-semibold text-amber-200">{previousChampion.season} Tournament Champion</p>
        <h2 className="break-words">{previousChampion.name}</h2>
      </section>}
      {dynasty && <LeagueSection id="format"><DynastyRafters league={league} titles={dynastyHub?.titles ?? null} onSelectTab={onSelectTab} availableTabIds={availableTabIds} /></LeagueSection>}
      <CustomizeLeagueLink returnTo={`/league/${encodeURIComponent(league.id)}`} className="nl-text-link" />
      {/* League rules: the button, the first-time popup and the "What changed" card. League home only. */}
      {/* A redraft league in season leads with the score bug; its rules card follows the week. */}
      {hosted && !(redraft && inSeason) && <LeagueRulesHomeHost leagueId={league.id} blocked={settingsOpen} />}
      <LeagueSection id="week">{hosted && inSeason && <LeagueYourWeekStrip leagueId={league.id} week={currentWeek} onSelectTab={onSelectTab} scoreBug={redraft ? { sport: String(league.sport) } : undefined} />}</LeagueSection>
      <LeagueSection id="week">{recapWeek != null && <RedraftLastWeekRecap leagueId={league.id} season={season} week={recapWeek} />}</LeagueSection>
      {redraft && inSeason && <LeagueRulesHomeHost leagueId={league.id} blocked={settingsOpen} />}
      {/* In season the week strip above already carries the matchup, so "Next up · Week 9 · Open matchup"
          said it again (2026-11-24, the simplify pass). It stays for the draft, the offseason, Survivor and imports. */}
      {(imported && predraft) || (hosted && inSeason && !survivor) ? null : predraft && !redraft ? <section className="nl-card nl-draft-feature" data-testid="native-draft-feature">
        <div className="nl-card-label"><span>Draft board</span><span>AF Draft HQ</span></div>
        <h2>{date && Number.isFinite(date.getTime()) ? 'Your draft is scheduled' : 'Your draft is not scheduled yet'}</h2>
        <p>{date && Number.isFinite(date.getTime()) ? draftLabel : 'Get ready, set your rankings, and gather your league.'}</p>
        <DraftCountdown dateIso={draftDateIso} />
        <div className="nl-actions">
          <Link className="nl-button" href={`/mock-draft?leagueId=${encodeURIComponent(league.id)}&sport=${encodeURIComponent(league.sport)}&teams=${league.teamCount}`}>Mock drafts</Link>
          <button type="button" className="nl-button" onClick={() => onSelectTab('draft')}>Enter Draft HQ</button>
          <Link className="nl-button" href={`/league/${encodeURIComponent(league.id)}/draft`}>Draft board</Link>
          {isCommissioner && <button type="button" className="nl-button nl-primary" onClick={() => onOpenSettings('draft')}>{date && Number.isFinite(date.getTime()) ? 'Change draft time' : 'Set draft time'}</button>}
        </div>
        <LeagueSection id="draft"><div className="nl-quick-grid"><Link href={`/league/${encodeURIComponent(league.id)}/draft`}><h3>Queue & rankings</h3><p>Prepare your picks before the draft.</p></Link>{supplementalTile}</div></LeagueSection>
      </section> :       <section className="nl-card nl-next"><div className="nl-card-label"><span>Next up</span><span>{predraft ? 'Draft HQ' : survivor ? 'Survivor' : phase}</span></div>
        {countdown && <p className="rdh-next-countdown" data-testid="redraft-draft-countdown">Draft in <strong>{countdown.label}</strong></p>}
        <h2>{predraft ? `Draft · ${draftLabel}` : survivor ? 'Your island this week' : phase === 'Offseason' ? 'Your season archive' : `Week ${league.currentWeek ?? '—'}`}</h2>
        <p>{predraft ? `${league.teamCount}-team ${league.format}. Review your settings and queue before the draft.` : survivor ? 'Check the challenge, immunity, Elimination Council, and your private powers.' : phase === 'Offseason' ? 'Review final standings and prepare for the next season.' : imported ? 'Follow this week’s matchup scores.' : 'Set your lineup and follow the latest matchup scores.'}</p>
        {hasTab(survivor ? 'survivor' : phase === 'Offseason' ? 'standings' : 'matchups') || predraft ? <div className="nl-actions">{predraft ? <><button type="button" className="nl-button nl-primary" onClick={() => onSelectTab('draft')}>Enter Draft HQ <ArrowRight size={16} aria-hidden /></button><Link className="nl-button" href={`/league/${encodeURIComponent(league.id)}/draft`}>Draft board</Link></> : <button type="button" className="nl-button nl-primary" onClick={() => onSelectTab(survivor ? 'survivor' : phase === 'Offseason' ? 'standings' : 'matchups')}>{survivor ? 'Open Survivor' : phase === 'Offseason' ? 'Final standings' : 'Open matchup'}<ArrowRight size={16} aria-hidden /></button>}</div> : null}
        <LeagueSection id="draft">{predraft && <div className="nl-quick-grid"><Link href={`/mock-draft?leagueId=${encodeURIComponent(league.id)}&sport=${encodeURIComponent(league.sport)}&teams=${league.teamCount}`}><h3>Mock draft</h3><p>Practice with this league’s exact settings.</p></Link><Link href={`/league/${encodeURIComponent(league.id)}/draft`}><h3>Queue & rankings</h3><p>Rank players and build your queue before the draft.</p></Link>{supplementalTile}</div>}</LeagueSection>
      </section>
}
      <LeagueSection id="format">{stakesFormat && <LeagueStakesCard leagueId={league.id} format={stakesFormat} onSelectTab={onSelectTab} />}</LeagueSection>
      <LeagueSection id="format">{stakesFormat === 'guillotine' && <GuillotineAutopilotCard leagueId={league.id} sport={String(league.sport)} isCommissioner={isCommissioner} onOpenSettings={onOpenSettings} onSelectTab={onSelectTab} />}</LeagueSection>
      <LeagueSection id="managers">{showSeats && <LeagueSeatTracker teams={teams} teamCount={league.teamCount} userTeamId={userTeamId} leagueName={league.name} inviteCode={inviteCode} canInvite={isCommissioner} onOpenInviteSettings={() => onOpenSettings('invite')} />}</LeagueSection>
      <LeagueSection id="commissioner">{hosted && isCommissioner && predraft && <CommissionerSetupChecklist leagueId={league.id} settingsOpen={settingsOpen} onOpenSettings={onOpenSettings} />}</LeagueSection>
      {/* League health lives on the Settings hub's Commissioner Hub (hub/LeagueHealthCard) since 2026-12-02. */}
      <LeagueSection id="format">{hosted && survivor && <section className="nl-card"><div className="nl-card-label"><span>Survivor season</span><Shield size={16} aria-hidden /></div><h2>Outwit. Outplay. Outlast.</h2>{plan && <p>Full season · Weeks {plan.startWeek}–{plan.endWeek} · {describeEliminationSchedule(plan.eliminationWeeks)} · Final 3 in week {plan.finaleWeek}. Opening and non-elimination periods keep your season paced through the final week.</p>}<p>Your league’s saved rules govern tribes, challenges, private votes, elimination, and the finale.</p>{plan && <p>{survivorRules?.tieRule === 'rocks_immediately' ? 'A tied council goes straight to rocks: a recorded random draw among the tied managers.' : survivorRules?.tieRule === 'revote_then_season_points' ? 'A tied council opens a two-hour revote for managers outside the tie. Another tie goes to season points; an exact points tie needs a logged host decision.' : survivorRules?.tieRule === 'season_points_only' ? 'A tied council is resolved by season points under this league’s saved rule.' : 'A tied council opens a two-hour revote for managers outside the tie. Another tie goes to rocks: a recorded random draw among the tied managers.'} Chimmy announces the result at the Torch Ceremony.</p>}<div className="nl-actions"><button type="button" className="nl-button" onClick={() => onSelectTab('survivor_challenges')}>Challenges</button><button type="button" className="nl-button" onClick={() => onSelectTab('survivor_tribal')}>Elimination Council</button><button type="button" className="nl-button" onClick={() => onSelectTab('survivor_jury')}>Jury & finale</button></div></section>}</LeagueSection>
      <LeagueSection id="activity"><LeagueActivityFeedCard leagueId={league.id} imported={imported} onOpenChat={hasTab('league_chat') ? () => onSelectTab('league_chat') : undefined} /></LeagueSection>
      {/* The intro overlay promises "replay it from League Home"; this is the only place that could. */}
      {hosted && <button type="button" className="nl-text-link" onClick={() => window.dispatchEvent(new CustomEvent('af:replay-league-intro', { detail: { leagueId: league.id } }))} data-testid="native-home-replay-intro"><PlayCircle size={15} aria-hidden /> Watch the league intro</button>}
    </div>
    <aside className="nl-home-secondary" aria-label="League overview"><LeagueSection id="team"><section className="nl-card"><div className="nl-card-label">Your team</div><h2>{team?.teamName || (hostOnly ? 'Commissioner host' : 'Join a team')}</h2>{team ? <><dl className="nl-team-stats"><div><dt>Record</dt><dd>{team.wins}–{team.losses}{team.ties ? `–${team.ties}` : ''}</dd></div><div><dt>PF</dt><dd>{team.pointsFor.toFixed(1)}</dd></div><div><dt>FAAB</dt><dd>{team.faabRemaining ?? '—'}</dd></div></dl><div className="nl-actions">{hasTab('roster') && <button type="button" className="nl-button" onClick={() => onSelectTab('roster')}>My team</button>}{hasTab('players') && <button type="button" className="nl-button" onClick={() => onSelectTab('players')}>Players</button>}</div></> : <p>{imported ? 'Your team in this league is not linked to your account yet.' : hostOnly ? 'You are hosting this season without a playing team. Manage invitations, rules, and league readiness from Commissioner.' : 'Ask your commissioner for a team invitation.'}</p>}</section></LeagueSection>
      {dynasty && dynastyHub && <LeagueSection id="format"><DynastyPickCapitalCard picks={dynastyHub.picks} onSelectTab={onSelectTab} availableTabIds={availableTabIds} /><DynastyPipelineCard pipeline={dynastyHub.pipeline} onSelectTab={onSelectTab} availableTabIds={availableTabIds} /></LeagueSection>}
      {/* The "League chat · Your league, together" card went 2026-11-24: wherever it showed, League activity
          above already carries "Open league chat" and the tab bar has Chat. */}
      <LeagueSection id="standings">{race ? <RedraftPlayoffRace race={race} onOpenStandings={() => onSelectTab('standings')} /> : <section className="nl-card"><div className="nl-card-label"><span>Standings</span><button type="button" className="nl-text-link" onClick={() => onSelectTab('standings')}>Full table</button></div><ol className="nl-standings-preview">{standings.map((row, index) => <li key={row.id} data-own-team={row.id === userTeamId}><span>{index + 1}</span><strong>{row.teamName}</strong><span>{row.wins}–{row.losses}{row.ties ? `–${row.ties}` : ''}</span></li>)}</ol>{!standings.length && <p>Standings appear when teams are ready.</p>}</section>}</LeagueSection>
    </aside>
  </div>
}
