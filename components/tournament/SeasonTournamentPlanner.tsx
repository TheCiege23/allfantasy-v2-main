'use client'
import { SeasonRuleLabels, SeasonRosterPresetPicker } from './SeasonRuleLabels'

import { useState } from 'react'
import { SeasonIdentityHero, SeasonCrest } from './SeasonIdentity'
import { SeasonTournamentMoments } from './SeasonTournamentMoments'
import { SeasonFormatPreview } from './SeasonFormatPreview'
import { SeasonIdentityEditor } from './SeasonIdentityEditor'
import { identityArt, defaultSeasonArt } from '@/lib/tournament/seasonArtwork'
import { SeasonRegistrationManager } from './SeasonRegistrationManager'
import { SeasonRulesPublication } from './SeasonRulesPublication'
import { SeasonPlayingRulesEditor } from './SeasonPlayingRulesEditor'
import Link from 'next/link'
import { buildSeasonLeagueLayout } from '@/lib/tournament/seasonLeagueLayout'
import { useRouter } from 'next/navigation'
import { buildSeasonBlueprint, defaultKbiSeasonBlueprint, defaultSeasonBlueprint, defaultSeasonCompetition, seasonFieldShape, playableSeasonDefaults, withFishBowlSeasonPreset, type PlayableSeasonSelection, type SeasonBlueprint, type SavedSeasonBlueprint, type BlueprintStaffRole } from '@/lib/tournament/seasonBlueprint'

import { isFullKingBuffaloField, KBI_FORMAT, seededRoomFieldSizes } from '@/lib/tournament/seasonKbi'

type SavedPlan = SavedSeasonBlueprint
const field = 'min-h-11 w-full rounded-xl border border-white/20 bg-slate-900 px-3 py-2 text-white'
const newPlan = (sport?: 'NFL' | 'NBA') => ({ ...defaultSeasonBlueprint(sport), competition: defaultSeasonCompetition() })
const panel = 'min-w-0 rounded-2xl border border-white/15 bg-slate-900/70 p-4 sm:p-6'

export function SeasonTournamentPlanner({ saved, initial, kbiPilot = false, selection }: { saved?: SavedPlan; selection?: PlayableSeasonSelection; initial?: { sport: 'NFL' | 'NBA'; participants: number }; kbiPilot?: boolean }) {
  const router = useRouter()
  const [config, setConfig] = useState<SeasonBlueprint>(saved?.config ?? (selection ? playableSeasonDefaults(selection) : kbiPilot ? defaultKbiSeasonBlueprint() : initial ? { ...newPlan(initial.sport), participants: initial.participants } : newPlan()))
  const [divisionText, setDivisionText] = useState(config.divisions.join('\n'))
  const [leagueText, setLeagueText] = useState(config.leagueNames.join('\n'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [staffName, setStaffName] = useState('')
  const [staffRole, setStaffRole] = useState<BlueprintStaffRole>('viewer')
  const [editing, setEditing] = useState(!saved)
  const canEdit = !saved || saved.canEditSettings
  const needsCalendar = !!saved && !saved.publication && !saved.config.rules
  const openRulesEditor = () => { setEditing(true); setNotice('') }
  const kbi = config.competition?.format === KBI_FORMAT
  const [notice, setNotice] = useState('')
  const change = <K extends keyof SeasonBlueprint>(key: K, value: SeasonBlueprint[K]) => setConfig(c => {
    const next = { ...c, [key]: value }
    if (key === 'participants' || key === 'competition') {
      const before = seasonFieldShape(c.participants, c.competition)
      const after = seasonFieldShape(next.participants, next.competition)
      if (after.bracketWeeks > 0 && before.bracketWeeks !== after.bracketWeeks && c.finalWeek === c.secondCutWeek + before.bracketWeeks) next.finalWeek = next.secondCutWeek + after.bracketWeeks
      const count = Math.max(1, Math.min(24, after.leagueCounts[0]))
      if (next.artwork && count !== before.leagueCounts[0]) next.artwork = { ...next.artwork, leagues: Array.from({ length: count }, (_, i) => identityArt(c, i)) }
    }
    if (next.rules && ['startWeek', 'firstCutWeek', 'secondCutWeek', 'finalWeek', 'redraftBufferHours', 'participants', 'competition'].includes(key)) {
      next.rules = { ...next.rules, calendar: { ...next.rules.calendar, scheduleReviewed: false } }
    }
    return next
  })
  let plan: ReturnType<typeof buildSeasonBlueprint> | null = null
  let issues: string[] = []
  try { plan = buildSeasonBlueprint({ ...config, divisions: divisionText.split('\n').map(s => s.trim()).filter(Boolean), leagueNames: leagueText.split('\n').map(s => s.trim()).filter(Boolean) }) } catch (e) {
    issues = (e as { issues?: { message: string }[] }).issues?.map(i => i.message) ?? ['Check the tournament settings.']
  }
  const leagueLayout = plan ? buildSeasonLeagueLayout(plan.config) : []
  async function save() {
    if (!plan || busy) return
    setBusy(true); setError('')
    try {
      const response = await fetch('/api/tournament/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(saved ? { action: 'blueprint_update', tournamentId: saved.tournamentId, revision: saved.revision, config: plan.config } : { action: 'save_blueprint', config: plan.config }) })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Could not save tournament plan.')
      if (saved) {
        setEditing(false)
        setNotice('Tournament rules saved.'); router.refresh()
      } else { router.push('/tournament-hub/' + body.tournamentId) }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save plan.') }
    finally { setBusy(false) }
  }
  function cancelEditing() {
    if (!saved) return
    setConfig(saved.config)
    setDivisionText(saved.config.divisions.join('\n'))
    setLeagueText(saved.config.leagueNames.join('\n'))
    setEditing(false); setError('')
  }
  async function manageStaff(action: 'blueprint_add_staff' | 'blueprint_remove_staff', details: Record<string, string>) {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch('/api/tournament/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, tournamentId: saved?.tournamentId, ...details }) })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Could not update staff access.')
      setNotice(action === 'blueprint_remove_staff' ? 'Staff access removed.' : 'Staff access saved.')
      setStaffName(''); router.refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update staff access.') }
    finally { setBusy(false) }
  }
  return <main className="af-draft-dark mx-auto min-h-screen max-w-6xl space-y-6 bg-slate-950 px-4 py-6 text-white sm:px-6">
    <nav aria-label="Tournament navigation" className="flex flex-wrap gap-x-4 text-sm text-cyan-300"><Link className="inline-flex min-h-11 items-center" href="/core/commissioner">Commissioner Home</Link><Link className="inline-flex min-h-11 items-center" href="/tournament-hub">All tournaments</Link></nav>
    <SeasonIdentityHero config={plan?.config ?? config}>
      <p className="text-sm font-semibold uppercase tracking-widest text-amber-300">{saved ? 'Tournament Commissioner Hub' : 'Plan a tournament'} · {config.sport}</p>
      <h1 className="mt-2 text-2xl font-bold sm:text-4xl">{saved ? config.name : 'One field. Three drafts. One champion.'}</h1>
      <p className="mt-3 max-w-3xl text-slate-300">{kbi ? 'Two qualifiers, two draft byes and one 12-manager ' + (config.mlbRoto ? 'roto' : 'points') + ' final.' : 'Two points-based qualifiers narrow the field. Survivors enter balanced new leagues and redraft. The final stage is a weekly head-to-head bracket.'}</p>
      <p className="mt-3 rounded-lg border border-amber-400/30 p-3 text-sm text-amber-200">{saved?.publication ? 'Rules are frozen. AllFantasy prepares the rooms after the owner freezes the field. Approve the opening drafts after reviewing the schedule and player pools. Released drafts start on the published schedule.' : saved
        ? needsCalendar
          ? 'Your plan is saved. Add the playing rules and calendar to prepare for registration.'
          : 'Your plan is saved. Verify the calendar and publish the rules before opening registration.'
        : 'Save your plan to continue in the Tournament Commissioner Hub.'}</p>
      {needsCalendar && canEdit && !editing && <a href="#commissioner-playing-rules" onClick={openRulesEditor}
        className="inline-flex min-h-11 items-center rounded-xl bg-cyan-300 px-4 font-semibold text-slate-950">Set up playing rules and calendar</a>}
    </SeasonIdentityHero>
    {saved && !saved.publication && !needsCalendar && !editing && <SeasonRulesPublication saved={saved} />}
    {saved?.isOwner && saved.publication && !saved.currentStage && <SeasonRegistrationManager tournamentId={saved.tournamentId} publicationId={saved.publication.id} />}
    {saved?.championName ? <p role="status">Champion · {saved.championName}</p> : saved?.currentStage ? <p role="status">Tournament round {saved.currentStage} of 3</p> : null}
    {!!saved?.missedDrafts?.length && <section role="alert" className="rounded-xl border border-amber-300/40 p-4 text-amber-200">
      <h2 className="font-semibold">Stage scoring is held for draft review</h2>
      <ul className="mt-2 space-y-1 text-sm">{saved.missedDrafts.map(draft => {
        const name = leagueLayout.find(stage => stage.stage === draft.stage)?.leagues.find(league => league.key === draft.key)?.name ?? draft.key
        const timezone = saved.config.rules!.calendar.timezone
        const deadline = new Intl.DateTimeFormat('en', { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(draft.completeBy))
        return <li key={draft.key}>{name} missed its Stage {draft.stage} draft deadline at {deadline} ({timezone}).</li>
      })}</ul>
    </section>}
    {error && <div role="alert" className="rounded-xl border border-red-400/50 p-4 text-red-200"><p>{error}</p>{saved && <button className="mt-2 min-h-11 rounded-xl border border-white/20 px-3" onClick={() => router.refresh()} disabled={busy}>Reload latest plan</button>}</div>}
    <p role="status" className="text-sm text-cyan-200">{notice}</p>
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <section className={panel}>
        <h2 className="mb-4 text-xl font-semibold">{saved ? 'Commissioner rules' : 'Set the rules before inviting anyone'}</h2>
        {saved && canEdit && !editing && <button className="mb-4 min-h-11 rounded-xl border border-cyan-300/40 px-4 text-cyan-200" onClick={openRulesEditor}>Edit tournament rules</button>}
        <fieldset disabled={!canEdit || !editing || busy} className="min-w-0 space-y-4">
          <label className="block">Tournament name<input className={field} value={config.name} maxLength={120} onChange={e => change('name', e.target.value)} /></label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label>Sport<select className={field} disabled={kbi} value={config.sport} onChange={e => setConfig({ ...newPlan(e.target.value as 'NFL' | 'NBA'), name: config.name })}><option>NBA</option><option>NFL</option>{(config.sport === 'MLB' || config.sport === 'NHL' || config.sport === 'NCAAB' || config.sport === 'NCAAF' || config.sport === 'SOCCER') && <option value={config.sport}>{config.sport === 'NCAAB' ? 'College basketball' : config.sport === 'NCAAF' ? 'College football' : config.sport === 'SOCCER' ? 'Soccer' : config.sport}</option>}</select></label>
            <label>Participants{kbi ? <select className={field} value={config.participants} onChange={event => {
              const participants = Number(event.target.value)
              if (isFullKingBuffaloField(config.sport, participants) && divisionText.split('\n').filter(name => name.trim()).length !== 2) {
                setDivisionText('Black\nGold')
                setConfig(current => ({ ...current, divisions: ['Black', 'Gold'], artwork: undefined }))
              }
              change('participants', participants)
            }}>{seededRoomFieldSizes(config.sport).map(size => <option key={size} value={size}>{size} managers</option>)}</select>
              : <input className={field} type="number" min={64} max={192} step={config.competition ? 1 : 4} value={config.participants} onChange={e => change('participants', Number(e.target.value))} />}</label>
          </div>
          {kbi ? <p className="text-sm text-slate-300">12 managers per room. The commissioner schedules both draft bye weeks. Trading stays off.</p> : config.competition ? (
            <div className="space-y-3 rounded-xl border border-white/15 p-3">
              <h3 className="font-semibold">League sizes and qualification</h3>
              <p className="text-sm text-slate-400">64–192 entrants and 8–14 per league. League counts are balanced automatically unless you set them here.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                {(['openingLeagues', 'qualifierLeagues', 'finalLeagues'] as const).map((key, index) => (
                  <label key={key}>{['Opening leagues', 'Qualifier leagues', 'Final leagues'][index]}<input className={field} type="number" min={1} max={24} placeholder="Auto" value={config.competition![key] ?? ''} onChange={e => change('competition', { ...config.competition!, [key]: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {(['firstCut', 'secondCut'] as const).map((key, index) => (
                  <div key={key} className="space-y-2">
                    <label>Cut {index + 1} advancing teams<input className={field} type="number" min={8} max={191} placeholder="Half, rounded down" value={config.competition![key].advance ?? ''} onChange={e => change('competition', { ...config.competition!, [key]: { ...config.competition![key], advance: e.target.value === '' ? undefined : Number(e.target.value) } })} /></label>
                    <label>Cut {index + 1} automatic berths per league<input className={field} type="number" min={0} max={14} value={config.competition![key].automaticPerLeague} onChange={e => change('competition', { ...config.competition!, [key]: { ...config.competition![key], automaticPerLeague: Number(e.target.value) } })} /></label>
                  </div>
                ))}
              </div>
              <p className="text-sm text-slate-400">The remaining spots are tournament-wide wildcards. Qualifiers are reseeded by stage points and the published tiebreakers.</p>
              <label className="block">Redraft order within each league<select className={field} value={config.competition.draftOrder} onChange={e => change('competition', { ...config.competition!, draftOrder: e.target.value as NonNullable<SeasonBlueprint['competition']>['draftOrder'] })}><option value="best_seed_first">Best seed first</option><option value="best_seed_last">Best seed last</option></select></label>
              <p className="text-sm text-slate-400">If all published tiebreakers are exhausted, a repeatable draw from the frozen field decides the order.</p>
            </div>
          ) : (
            <div><p className="text-sm text-slate-400">This plan uses two exact half-field cuts.</p>{canEdit && <button type="button" className="mt-2 min-h-11 rounded-xl border border-white/20 px-3" onClick={() => change('competition', defaultSeasonCompetition())}>Use configurable qualification</button>}</div>
          )}
          <div className="grid grid-cols-2 gap-4">
            {(['startWeek', 'firstCutWeek', 'secondCutWeek', 'finalWeek'] as const).map((key, i) => <label key={key}>{['First scoring period', 'First cut after period', 'Second cut after period', 'Championship period'][i]}<input className={field} type="number" min={1} max={config.sport === 'NFL' ? 18 : 30} value={config[key]} onChange={e => change(key, Number(e.target.value))} /></label>)}
          </div>
          <p className="text-sm text-slate-400">Period numbers are a planning grid, not verified season dates. Redrafts must finish between the prior score lock and the next lineup lock.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <label>Draft format<select className={field} value={config.draftType} onChange={e => change('draftType', e.target.value as SeasonBlueprint['draftType'])}><option value="snake">Snake</option><option value="auction">Auction</option><option value="offline">Offline</option><option value="auto">Auto-draft</option></select></label>
            <label>Scoring<select className={field} value={config.mlbRoto ?? config.scoring} onChange={e => {
              if (config.sport === 'MLB') change('mlbRoto', e.target.value === 'standard' ? undefined : e.target.value as SeasonBlueprint['mlbRoto'])
              else change('scoring', e.target.value as SeasonBlueprint['scoring'])
            }}>{config.sport === 'MLB' ? <><option value="standard">MLB points</option><option value="mlb_5x5_roto">MLB 5×5 roto</option><option value="mlb_6x6_roto">MLB 6×6 roto</option></> : config.sport === 'NBA' ? <option value="nba_points">NBA points</option> : config.scoring === 'standard' && config.sport !== 'NFL' ? <option value="standard">{config.sport === 'NCAAB' ? 'College basketball' : config.sport === 'SOCCER' ? 'Soccer' : config.sport} points</option> : <><option value="ppr">PPR</option>{config.sport !== 'NCAAF' && <><option value="half_ppr">Half PPR</option><option value="standard">Standard</option></> }</>}</select></label>
            <label>Total roster slots<input className={field} type="number" min={5} max={20} value={config.rosterSize} onChange={e => change('rosterSize', Number(e.target.value))} /></label>
            <label>Redraft buffer (hours)<input className={field} type="number" min={1} max={168} value={config.redraftBufferHours} onChange={e => change('redraftBufferHours', Number(e.target.value))} /></label>
          </div>
          <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={config.trades} onChange={e => change('trades', e.target.checked)} />Allow trading during qualifiers</label>
          <label className="block">Division names, one per line (optional)<textarea className={field} rows={3} value={divisionText} onChange={e => { setDivisionText(e.target.value); const names = e.target.value.split('\n').map(s => s.trim()).filter(Boolean); setConfig(c => ({ ...c, divisions: names, ...(c.artwork ? { artwork: { ...c.artwork, divisions: names.map((_, i) => c.artwork!.divisions[i] ?? defaultSeasonArt(i % 2 ? 'gold' : 'black')) } } : {}) })) }} /></label>
          <label className="block">Opening league names, one per line (optional)<textarea className={field} rows={4} value={leagueText} onChange={e => setLeagueText(e.target.value)} /></label>
          {!config.mlbRoto && <label className="block">First tiebreaker after stage points<select className={field} disabled={kbi} value={config.tiebreakers[0]} onChange={e => { const first = e.target.value as SeasonBlueprint['tiebreakers'][number]; change('tiebreakers', [first, ...config.tiebreakers.filter(t => t !== first)]) }}>{(['best_week', 'wins', 'previous_seed'] as const).map(t => <option key={t} value={t}>{t === 'wins' && config.competition ? 'win rate' : t.replaceAll('_', ' ')}</option>)}</select></label>}
          <SeasonIdentityEditor tournamentId={saved?.isOwner && !saved.publication ? saved.tournamentId : undefined} config={{ ...config, divisions: divisionText.split('\n').map(s => s.trim()).filter(Boolean), leagueNames: leagueText.split('\n').map(s => s.trim()).filter(Boolean) }} onChange={next => { setConfig(next); setDivisionText(next.divisions.join('\n')); setLeagueText(next.leagueNames.join('\n')) }} />
          <SeasonRuleLabels config={config} />
          <SeasonRosterPresetPicker config={config} onChange={setConfig} />
          {kbi && config.sport === 'NFL' && !saved?.publication && <details className="rounded-xl border border-white/15 p-3">
            <summary className="min-h-11 cursor-pointer content-center">Scott Fish Bowl–inspired settings</summary>
            <p className="text-sm text-slate-300">Apply 10 starters, 10 bench spots, a $100 waiver budget and a weekly game against your league median.</p>
            <button type="button" className="mt-2 min-h-11 rounded-lg border border-cyan-300/40 px-3" onClick={() => setConfig(withFishBowlSeasonPreset(config))}>Apply inspired settings</button>
          </details>}
          <div id="commissioner-playing-rules" tabIndex={-1} className="scroll-mt-4">
            <SeasonPlayingRulesEditor config={{ ...config, leagueNames: leagueText.split('\n').map(s => s.trim()).filter(Boolean) }} onChange={rules => change('rules', rules)} />
          </div>
        </fieldset>
        <p className="mt-4 text-sm text-slate-300">{config.mlbRoto ? 'Category totals accumulate within each round and reset after each redraft. Round roto points determine advancement and the champion. Ties use the published tournament draw.' : <>{kbi ? 'The qualifiers rank managers by win rate, points for and higher points against. The final ranks managers by total points, win rate and higher points against. ' : 'Stage points → ' } {!kbi && config.tiebreakers.map(t => t === 'wins' && config.competition ? 'win rate' : t.replaceAll('_', ' ')).join(' → ') + ' → '}{config.competition?.finalTiebreaker === 'frozen_draw' ? 'repeatable draw from the frozen field' : 'hold for commissioner review'}. {kbi ? ' Draft bye weeks have no scoring.' : config.competition && ' Matchup byes count for points and are excluded from win rate.'}</>}</p>
        {canEdit && editing && <button className="mt-5 min-h-12 w-full rounded-xl bg-amber-400 px-4 font-bold text-slate-950 disabled:opacity-40" onClick={save} disabled={!plan || busy}>{busy ? 'Saving…' : saved ? 'Save rule changes' : 'Save tournament plan'}</button>}
        {saved && editing && <button className="mt-3 min-h-11 w-full rounded-xl border border-white/20 px-4" onClick={cancelEditing} disabled={busy}>Cancel changes</button>}
      </section>
      <div className="min-w-0 space-y-6">
        {saved?.publication && !editing && <SeasonRulesPublication saved={saved} />}
        <section className={panel} aria-live="polite">
          <h2 className="text-xl font-semibold">Your path to a champion</h2><div className="mt-3"><SeasonRuleLabels config={config} compact /></div>
          {issues.length > 0 && <ul className="mt-4 list-disc space-y-2 pl-5 text-amber-200">{issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>}
          {plan && <><div className="mt-4 space-y-4">{plan.stages.map(stage => <article key={stage.number} className="rounded-xl border border-cyan-400/20 bg-cyan-950/20 p-4">
            <p className="text-sm text-cyan-300">Stage {stage.number} · periods {stage.startWeek}–{stage.endWeek} · fresh draft</p>
            <h3 className="mt-1 text-lg font-semibold">{stage.name}</h3>
            <p>{stage.participants} teams · {stage.leagueCount} leagues · {Math.min(...stage.sizes)}{Math.min(...stage.sizes) !== Math.max(...stage.sizes) ? '–' + Math.max(...stage.sizes) : ''} teams per league</p>
            <p className="mt-2 text-sm text-slate-300">{stage.qualification?.advance === stage.participants ? 'All managers advance to the next draft.' : stage.qualification ? stage.qualification.advance + ' advance · ' + stage.qualification.automaticPerLeague * stage.leagueCount + ' automatic · ' + stage.qualification.wildcards + ' wildcards.' : stage.number < 3 ? stage.participants / 2 + ' advance by global seed. League count halves.' : kbi ? (config.mlbRoto ? 'Championship roto points decide the winner.' : 'Total championship points decide the winner.') : plan.bracketWeeks + ' bracket weeks; ' + plan.byes + ' first-week byes awarded to top seeds. Eliminated rosters stay locked.'}</p>
            <details className="mt-3 rounded-lg border border-white/15 p-3">
              <summary className="min-h-11 cursor-pointer py-2 text-sm text-cyan-200">Preview league names and seed slots</summary>
              <ul className="space-y-3 text-sm">{leagueLayout.find(layout => layout.stage === stage.number)?.leagues.map(league => <li key={league.key} className="border-t border-white/10 pt-3">
                <SeasonCrest art={identityArt(plan.config, Number(league.key.split('-').at(-1)) - 1)} division={league.division ?? ''} className="float-left mr-3 w-16" /><p className="break-words font-medium">{league.name} · {league.slots} teams</p>
                {league.division && <p className="text-slate-300">Division: {league.division}</p>}
                {league.seeds.length > 0 && <p className="mt-1 text-slate-300">Seed slots: {league.seeds.join(', ')}</p>}
              </li>)}</ul>
              <p className="mt-3 text-xs text-slate-400">Structure preview. Leagues and drafts have not been created.</p>
            </details>
          </article>)}</div><ul className="mt-4 list-disc space-y-2 pl-5 text-sm text-slate-300">{plan.warnings.map(w => <li key={w}>{w}</li>)}</ul></>}
        </section>
        {saved?.isOwner && <section className={panel}>
          <h2 className="text-xl font-semibold">Commissioner team</h2>
          <p className="my-3 text-sm text-slate-300">{saved.publication ? 'Live co-commissioners can post reports and open score correction reviews. The owner resolves cases.' : 'Staff can review the plan. You control the rules and staff access.'}</p>
          <label className="block">AllFantasy username<input className={field} value={staffName} maxLength={80} onChange={e => setStaffName(e.target.value)} disabled={busy} /></label>
          <label className="mt-3 block">New staff access<select className={field} value={staffRole} onChange={e => setStaffRole(e.target.value as BlueprintStaffRole)} disabled={busy}><option value="viewer">Reviewer — view only</option><option value="co_commissioner">Co-commissioner — review rules</option><option value="live_co_commissioner">Live co-commissioner — reports and correction review</option></select></label>
          <button className="mt-3 min-h-11 rounded-xl border border-cyan-300/40 px-4 text-cyan-200 disabled:opacity-40" onClick={() => manageStaff('blueprint_add_staff', { username: staffName.trim(), role: staffRole })} disabled={busy || !staffName.trim()}>Add staff member</button>
          {saved.staff.length === 0 ? <p className="mt-4 text-sm text-slate-400">No co-commissioners or reviewers yet.</p> : <ul className="mt-4 space-y-3" aria-label="Tournament staff">{saved.staff.map(member => <li key={member.userId} className="rounded-xl border border-white/15 p-3">
            <p className="break-words font-medium">{member.displayName}</p>
            {member.username && <p className="mb-2 text-sm text-slate-400">@{member.username}</p>}
            <label className="block">Access for {member.displayName}<select className={field} value={member.role} disabled={busy || !member.username} onChange={e => manageStaff('blueprint_add_staff', { username: member.username, role: e.target.value })}><option value="viewer">Reviewer — view only</option><option value="co_commissioner">Co-commissioner — review rules</option><option value="live_co_commissioner">Live co-commissioner — reports and correction review</option></select></label>
            <button className="mt-2 min-h-11 rounded-xl border border-red-300/30 px-3 text-red-200" disabled={busy} onClick={() => manageStaff('blueprint_remove_staff', { assigneeId: member.userId })}>Remove {member.displayName}</button>
          </li>)}</ul>}
        </section>}
        <SeasonTournamentMoments config={config} /><section className={panel}><h2 className="text-xl font-semibold">Make every cut an event</h2><p className="mt-3 text-slate-300">A live cut-line race, weekly seed movement cards, league rivalries, draft countdowns, and a champion’s season recap can keep the whole field involved. Eliminated managers can follow the bracket and cheer for their division.</p><p className="mt-3 text-sm text-slate-400">Planned features. Player-release elimination tournaments will be a separate format; final-stage rosters will never be released to waivers.</p></section>
      </div>
    </div>

    {saved?.isOwner && <details className={panel}>
      <summary className="min-h-11 cursor-pointer content-center text-cyan-200">Explore other tournament formats</summary>
      <SeasonFormatPreview initialSport={config.sport} />
    </details>}
  </main>
}
