'use client'

import { useEffect, useState } from 'react'
import { oddPlayoffFieldNeedsAfCommissioner } from '@/lib/league/oddTeamLeagues'
import { upgradePathForPlan } from '@/lib/monetization/upgradeDestination'
import { AutosaveStatus } from '@/components/league-settings/AutosaveStatus'
import { useLeagueSettingsSectionAutosave } from '@/hooks/useLeagueSettingsSectionAutosave'
import { PlayoffSettingsEditor } from '@/components/league-settings/PlayoffSettingsEditor'
import { PlayoffBracketFormatCard } from '@/components/league-settings/PlayoffBracketFormatCard'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import { maxPlayoffStartWeekFor } from '@/lib/redraft/regularSeasonCap'
import { resolvePlayoffStartWeek } from '@/lib/playoff-settings/resolvePlayoffStartWeek'
import { tryGetSportConfig } from '@/lib/sportConfig'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { MAX_PLAYOFF_TEAMS, maxPlayoffTeamsThatFit } from '@/lib/playoff-runtime/playoffFit'
import { readChampionshipLength } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { playoffSeriesSportSupported, readPlayoffSeriesLengths } from '@/lib/playoff-runtime/playoffSeries'
import { PlayoffSeriesLengthsCard } from '@/components/league-settings/PlayoffSeriesLengthsCard'
import { readMedianGameInPlayoffs } from '@/lib/redraft/medianGame'
import { readPreLeagueWeeksCount, readPreLeagueWeeksLoaded } from '@/lib/redraft/preLeagueWeeksRules'
import { savedOr } from '@/lib/league-settings/savedLeagueOverrides'
import { readThirdPlaceGameEnabled } from '@/lib/playoff-runtime/thirdPlaceGame'
import {
  CONSOLATION_PICK_GOES_TO_VALUES,
  CONSOLATION_PLAYS_FOR_VALUES,
  consolationPlaysForAppliesToDraftOrder,
  leagueDraftOrderCarriesOver,
  readConsolationPickGoesTo,
  readConsolationPlaysFor,
} from '@/lib/playoff-runtime/consolationPlaysFor'
import type { LeagueSettingsTabProps } from '../league-settings-tabs-types'
import { TournamentPlayoffsNote, tournamentRunsPlayoffs } from '../TournamentLeagueNotes'
import { TiebreakerOrderEditor } from '../TiebreakerOrderEditor'
import { leagueHasNoPlayoffs, type NoPlayoffLeagueShape } from '@/lib/playoff-settings/noPlayoffFormats'

/** `League.playoffLowerBracket` — the values the bracket generator reads. */
const LOWER_BRACKET_VALUES = ['consolation', 'toilet', 'none'] as const

export function PlayoffsTab({ ctx, canEdit, hasAfCommissionerSub }: LeagueSettingsTabProps) {
  const { t, tInterpolate } = useLanguage()
  const leagueId = ctx.league.id
  const { queuePatch, saving, savedAt, lastError } = useLeagueSettingsSectionAutosave(leagueId, 'playoffs', { enabled: canEdit })

  const [playoffTeams, setPlayoffTeams] = useState(ctx.league.playoffTeams ?? 6)
  // Native leagues: the quick field is the source of truth for the start week (column, then its JSON
  // copies, then the sport default) and the stage editor below shows it read-only. Imported leagues
  // keep the original seed.
  const native = isNativePlatform(ctx.league.platform)
  const chosenStartWeek = native ? resolvePlayoffStartWeek(ctx.league).week : (ctx.league.playoffStartWeek ?? 14)
  const [playoffStartWeek, setPlayoffStartWeek] = useState(chosenStartWeek)

  // The league median game itself. Its own save, so a refusal (the server locks it once the season's
  // first week is final, lib/redraft/medianGameSwitch.ts) puts back only this switch.
  const medianSave = useLeagueSettingsSectionAutosave(leagueId, 'playoffs', { enabled: canEdit })
  const storedMedianGame = savedOr(leagueId, 'medianGame', ctx.league.medianGame === true) === true
  const [medianGame, setMedianGame] = useState(storedMedianGame)
  useEffect(() => setMedianGame(storedMedianGame), [storedMedianGame])
  useEffect(() => {
    if (medianSave.lastError && !medianSave.manual) setMedianGame(storedMedianGame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [medianSave.lastError])
  // A median of category results means nothing, so it is offered to points leagues (and to any league
  // that already has it on, so it can be turned off).
  const settingsObj = (ctx.league.settings ?? {}) as Record<string, unknown>
  const pointsLeague = String(settingsObj.scoring_mode ?? settingsObj.scoringMode ?? 'points').toLowerCase() === 'points'
  const offerMedianGame = pointsLeague || storedMedianGame

  // Off unless the commissioner turned it on (lib/redraft/medianGame.ts); only offered with the median game on.
  const storedMedianInPlayoffs = readMedianGameInPlayoffs(ctx.league.settings)
  const [medianInPlayoffs, setMedianInPlayoffs] = useState(storedMedianInPlayoffs)

  // On unless stored off (lib/playoff-runtime/thirdPlaceGame.ts); read when the bracket is generated.
  const storedThirdPlace = readThirdPlaceGameEnabled(ctx.league.settings, ctx.league.sport)
  const [thirdPlace, setThirdPlace] = useState(storedThirdPlace)

  /*
   * The lower bracket's TYPE (owner, 2026-11-30: "everything should be unified"). The main Settings
   * screen's "Consolation Bracket" row writes this same `League.playoffLowerBracket` column, the one the
   * bracket generator reads (PlayoffBracketConfigResolver), so the two screens can no longer disagree.
   * "Plays for" below is the separate prize, and is hidden when there is no lower bracket to play.
   */
  const storedLowerBracket = String(ctx.league.playoffLowerBracket ?? '').trim().toLowerCase() || 'consolation'
  const savedLowerBracket = savedOr<string>(leagueId, 'playoffLowerBracket', storedLowerBracket)
  const [lowerBracket, setLowerBracket] = useState(savedLowerBracket)
  useEffect(() => setLowerBracket(savedLowerBracket), [savedLowerBracket])

  // What the lower bracket plays for (lib/playoff-runtime/consolationPlaysFor.ts). A league created
  // before it moved the draft order shows "Not set" until the commissioner picks one — saving it is
  // what opts that league in, so the stored sport default is not shown as a choice already made.
  const storedPlaysFor = consolationPlaysForAppliesToDraftOrder(ctx.league.settings)
    ? readConsolationPlaysFor(ctx.league.settings, ctx.league.sport, ctx.league.leagueVariant)
    : ''
  const savedPlaysFor = savedOr<string>(leagueId, 'consolationPlaysFor', storedPlaysFor)
  const [playsFor, setPlaysFor] = useState(savedPlaysFor)
  useEffect(() => setPlaysFor(savedPlaysFor), [savedPlaysFor])
  // A redraft league starts fresh: "Draft pick" has no effect there, so it is offered only while it
  // is the stored value, marked as having no effect. Dynasty, devy, C2C and keeper leagues get the
  // toilet bowl choice of which finalist takes pick 1.
  const carriesOver = leagueDraftOrderCarriesOver({ leagueType: ctx.league.leagueType, isDynasty: ctx.league.isDynasty })
  const savedPickGoesTo = savedOr<string>(leagueId, 'consolationPickGoesTo', readConsolationPickGoesTo(ctx.league.settings))
  const [pickGoesTo, setPickGoesTo] = useState(savedPickGoesTo)
  useEffect(() => setPickGoesTo(savedPickGoesTo), [savedPickGoesTo])

  useEffect(() => {
    setPlayoffTeams(ctx.league.playoffTeams ?? 6)
    setPlayoffStartWeek(chosenStartWeek)
  }, [ctx.league.playoffTeams, chosenStartWeek])
  useEffect(() => setMedianInPlayoffs(storedMedianInPlayoffs), [storedMedianInPlayoffs])

  // A league drafted mid-season: do the weeks played before the draft count? (lib/redraft/preLeagueWeeksRules.ts)
  // Offered only once those weeks are loaded; off unless the commissioner turned it on.
  const preLeagueWeeks = readPreLeagueWeeksLoaded(ctx.league.settings)
  const storedPreLeagueCounts = readPreLeagueWeeksCount(ctx.league.settings)
  const [preLeagueCounts, setPreLeagueCounts] = useState(storedPreLeagueCounts)
  useEffect(() => setPreLeagueCounts(storedPreLeagueCounts), [storedPreLeagueCounts])
  useEffect(() => setThirdPlace(storedThirdPlace), [storedThirdPlace])

  const seasonWeeks = tryGetSportConfig(String(ctx.league.sport ?? 'NFL'))?.defaultSeasonWeeks ?? 52
  // A redraft or keeper regular season is at most 24 weeks (lib/redraft/regularSeasonCap.ts), so the
  // playoffs start by week 25 there; the server refuses a later week.
  const startWeekCap = maxPlayoffStartWeekFor({ leagueType: ctx.league.leagueType, sport: ctx.league.sport })
  const startWeekMax = startWeekCap ?? Math.max(18, seasonWeeks, chosenStartWeek)
  const leagueCap = Math.min(ctx.league.leagueSize ?? ctx.league.teams?.length ?? 12, MAX_PLAYOFF_TEAMS)
  // A field whose final would land after the season's last week never completes, and the server refuses
  // it (lib/playoff-runtime/championshipLengthFit.ts) — so it is not offered. A dynasty season is sized
  // to its bracket instead, so only the league and the engine's 16 bound it.
  const fitCap = ctx.league.isDynasty
    ? leagueCap
    : maxPlayoffTeamsThatFit({
        seasonWeeks,
        playoffStartWeek,
        weeksPerRound: ctx.league.playoffWeeksPerRound,
        championshipLength: readChampionshipLength(ctx.league.settings),
        seriesLengths: readPlayoffSeriesLengths(ctx.league.settings),
        leagueSize: leagueCap,
      })
  // Best-of-N series (lib/playoff-runtime/playoffSeries.ts): native NBA / NHL / MLB redraft leagues only.
  const offerSeries =
    native &&
    playoffSeriesSportSupported(ctx.league.sport) &&
    String(ctx.league.leagueType ?? 'redraft').trim().toLowerCase() === 'redraft'
  const teamCap = Math.max(2, Math.min(leagueCap, fitCap))

  // A tournament conference league has no league playoffs; its fields would do nothing.
  if (tournamentRunsPlayoffs(ctx.league.settings)) return <TournamentPlayoffsNote settings={ctx.league.settings} />
  // Guillotine, Survivor and Big Brother have no playoffs, and the server refuses a change to these fields.
  if (leagueHasNoPlayoffs(ctx.league as NoPlayoffLeagueShape)) {
    return (
      <div className="rounded-2xl border border-white/[0.08] bg-[#0a1228]/90 p-4 text-sm text-white/70" data-testid="playoffs-none-note">
        This league has no playoffs. Teams are knocked out through the season, and the last team standing wins.
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <div className="rounded-2xl border border-white/[0.08] bg-[#0a1228]/90 p-4">
        <h4 className="mb-3 text-[12px] font-bold uppercase tracking-wide text-white/55">{t('lsHub.po.quick')}</h4>
        <p className="mb-2"><AutosaveStatus saving={saving} savedAt={savedAt} error={lastError} /></p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
          <label className="block">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-white/40">
              {t('lsHub.po.teams')}
            </span>
            <input
              type="number"
              min={2}
              max={teamCap}
              value={playoffTeams}
              disabled={!canEdit}
              onChange={(e) => {
                const v = Number(e.target.value)
                setPlayoffTeams(v)
                const locked = !hasAfCommissionerSub && v !== ctx.league.playoffTeams && oddPlayoffFieldNeedsAfCommissioner(ctx.league.leagueType, v, ctx.league.leagueVariant)
                if (!locked && e.target.value !== '' && e.target.validity.valid && Number.isInteger(v)) queuePatch({ playoffTeams: v })
              }}
              className="w-full rounded-xl border border-white/[0.10] bg-black/25 px-3 py-2 text-sm text-white disabled:opacity-50"
            />
          </label>
          {!hasAfCommissionerSub && playoffTeams !== ctx.league.playoffTeams && oddPlayoffFieldNeedsAfCommissioner(ctx.league.leagueType, playoffTeams, ctx.league.leagueVariant) ? (
            <p className="mt-1 text-[11px] text-amber-200" data-testid="playoff-teams-odd-locked">
              {`A ${playoffTeams}-team playoff field is part of AF Commissioner. Not saved — choose an even number, or `}
              <a href={upgradePathForPlan('af_commissioner')} className="font-bold underline">upgrade</a>.
            </p>
          ) : null}
          {fitCap < leagueCap ? (
            <p className="mt-1 text-[11px] text-white/45" data-testid="playoff-teams-fit-note">
              {fitCap >= 2
                ? `At most ${fitCap} fit with playoffs starting in week ${playoffStartWeek}.`
                : `No bracket fits with playoffs starting in week ${playoffStartWeek}.`}
            </p>
          ) : null}
          </div>
          <label className="block">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-white/40">
              {t('lsHub.po.start')}
            </span>
            <input
              type="number"
              min={1}
              max={startWeekMax}
              value={playoffStartWeek}
              disabled={!canEdit}
              onChange={(e) => {
                const v = Number(e.target.value)
                setPlayoffStartWeek(v)
                if (e.target.value !== '' && e.target.validity.valid && Number.isInteger(v)) queuePatch({ playoffStartWeek: v })
              }}
              className="w-full rounded-xl border border-white/[0.10] bg-black/25 px-3 py-2 text-sm text-white disabled:opacity-50"
            />
          </label>
        </div>
        {offerMedianGame ? (
          <label
            className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-black/20 px-3 py-3"
            data-testid="median-game-toggle"
          >
            <span className="min-w-0">
              <span className="block text-[13px] text-white/85">{t('lsHub.po.medianGame')}</span>
              <span className="mt-0.5 block text-[11px] text-white/45">{t('lsHub.po.medianGameHelp')}</span>
              {medianSave.lastError ? (
                <span role="alert" className="mt-1 block text-[11px] text-red-300">{medianSave.lastError}</span>
              ) : null}
            </span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-cyan-400"
              checked={medianGame}
              disabled={!canEdit}
              onChange={(e) => {
                const v = e.target.checked
                setMedianGame(v)
                medianSave.queuePatch({ medianGame: v })
              }}
            />
          </label>
        ) : null}
        {medianGame ? (
          <label
            className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-black/20 px-3 py-3"
            data-testid="median-in-playoffs-toggle"
          >
            <span className="min-w-0">
              <span className="block text-[13px] text-white/85">{t('lsHub.po.medianPlayoffs')}</span>
              <span className="mt-0.5 block text-[11px] text-white/45">{t('lsHub.po.medianPlayoffsHelp')}</span>
            </span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-cyan-400"
              checked={medianInPlayoffs}
              disabled={!canEdit}
              onChange={(e) => {
                const v = e.target.checked
                setMedianInPlayoffs(v)
                queuePatch({ medianGameInPlayoffs: v })
              }}
            />
          </label>
        ) : null}
        {preLeagueWeeks > 0 ? (
          <label
            className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-black/20 px-3 py-3"
            data-testid="pre-league-weeks-toggle"
          >
            <span className="min-w-0">
              <span className="block text-[13px] text-white/85">{t('lsHub.po.preLeague')}</span>
              <span className="mt-0.5 block text-[11px] text-white/45">
                {tInterpolate('lsHub.po.preLeagueHelp', { weeks: preLeagueWeeks })}
              </span>
            </span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-cyan-400"
              checked={preLeagueCounts}
              disabled={!canEdit}
              onChange={(e) => {
                const v = e.target.checked
                setPreLeagueCounts(v)
                queuePatch({ preLeagueWeeksCount: v })
              }}
            />
          </label>
        ) : null}
        {native ? (
          <label
            className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-black/20 px-3 py-3"
            data-testid="third-place-game-toggle"
          >
            <span className="min-w-0">
              <span className="block text-[13px] text-white/85">{t('lsHub.po.thirdPlace')}</span>
              <span className="mt-0.5 block text-[11px] text-white/45">{t('lsHub.po.thirdPlaceHelp')}</span>
            </span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-cyan-400"
              checked={thirdPlace}
              disabled={!canEdit}
              onChange={(e) => {
                const v = e.target.checked
                setThirdPlace(v)
                queuePatch({ thirdPlaceGameEnabled: v })
              }}
            />
          </label>
        ) : null}
      </div>

      {native ? (
        <label className="block rounded-2xl border border-white/[0.08] bg-[#0a1228]/90 p-4" data-testid="playoff-lower-bracket">
          <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-white/40">{t('lsHub.po.lowerBracket')}</span>
          <select
            aria-label={t('lsHub.po.lowerBracket')}
            value={lowerBracket}
            disabled={!canEdit}
            onChange={(e) => {
              const v = e.target.value
              setLowerBracket(v)
              queuePatch({ playoffLowerBracket: v })
            }}
            className="w-full rounded-xl border border-white/[0.10] bg-black/25 px-3 py-2 text-sm text-white disabled:opacity-50"
          >
            {LOWER_BRACKET_VALUES.map((v) => (
              <option key={v} value={v}>{t(`lsHub.po.lowerBracket.${v}`)}</option>
            ))}
          </select>
          <span className="mt-1 block text-[11px] text-white/45">{t('lsHub.po.lowerBracketHelp')}</span>
        </label>
      ) : null}
      {native && lowerBracket !== 'none' ? (
        <label className="block rounded-2xl border border-white/[0.08] bg-[#0a1228]/90 p-4" data-testid="consolation-plays-for">
          <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-white/40">{t('lsHub.po.playsFor')}</span>
          <select
            aria-label={t('lsHub.po.playsFor')}
            value={playsFor}
            disabled={!canEdit}
            onChange={(e) => {
              const v = e.target.value
              if (!v) return
              setPlaysFor(v)
              queuePatch({ consolationPlaysFor: v })
            }}
            className="w-full rounded-xl border border-white/[0.10] bg-black/25 px-3 py-2 text-sm text-white disabled:opacity-50"
          >
            {playsFor === '' ? <option value="">{t('lsHub.po.playsForUnset')}</option> : null}
            {CONSOLATION_PLAYS_FOR_VALUES.filter((v) => carriesOver || v !== 'pick' || playsFor === 'pick').map((v) => (
              <option key={v} value={v}>{t(v === 'pick' && !carriesOver ? 'lsHub.po.playsFor.pickRedraft' : `lsHub.po.playsFor.${v}`)}</option>
            ))}
          </select>
          <span className="mt-1 block text-[11px] text-white/45" data-testid={carriesOver ? undefined : 'consolation-plays-for-redraft'}>
            {t(carriesOver ? 'lsHub.po.playsForHelp' : 'lsHub.po.playsForRedraftHelp')}
          </span>
          {playsFor === '' && carriesOver ? (
            <span className="mt-1 block text-[11px] text-white/45" data-testid="consolation-plays-for-unset">{t('lsHub.po.playsForUnsetHelp')}</span>
          ) : null}
        </label>
      ) : null}
      {native && lowerBracket !== 'none' && carriesOver && playsFor === 'pick' ? (
        <label className="block rounded-2xl border border-white/[0.08] bg-[#0a1228]/90 p-4" data-testid="consolation-pick-goes-to">
          <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-white/40">{t('lsHub.po.pickGoesTo')}</span>
          <select
            aria-label={t('lsHub.po.pickGoesTo')}
            value={pickGoesTo}
            disabled={!canEdit}
            onChange={(e) => {
              const v = e.target.value
              setPickGoesTo(v)
              queuePatch({ consolationPickGoesTo: v })
            }}
            className="w-full rounded-xl border border-white/[0.10] bg-black/25 px-3 py-2 text-sm text-white disabled:opacity-50"
          >
            {CONSOLATION_PICK_GOES_TO_VALUES.map((v) => (
              <option key={v} value={v}>{t(`lsHub.po.pickGoesTo.${v}`)}</option>
            ))}
          </select>
          <span className="mt-1 block text-[11px] text-white/45">{t('lsHub.po.pickGoesToHelp')}</span>
        </label>
      ) : null}
      {native ? <PlayoffBracketFormatCard leagueId={leagueId} playoffTeams={playoffTeams} canEdit={canEdit} /> : null}
      {offerSeries ? (
        <PlayoffSeriesLengthsCard
          leagueId={leagueId}
          settings={ctx.league.settings}
          playoffTeams={playoffTeams}
          playoffStartWeek={playoffStartWeek}
          seasonWeeks={ctx.league.isDynasty ? null : seasonWeeks}
          canEdit={canEdit}
          hasPlan={hasAfCommissionerSub || Boolean(ctx.hasAfCommissionerSub)}
          queuePatch={queuePatch}
        />
      ) : null}
      {native ? (
        <TiebreakerOrderEditor
          leagueId={leagueId}
          settings={ctx.league.settings}
          canEdit={canEdit}
          hasPlan={hasAfCommissionerSub || Boolean(ctx.hasAfCommissionerSub)}
          queuePatch={queuePatch}
        />
      ) : null}

      <div>
        <h4 className="mb-2 text-[12px] font-bold uppercase tracking-wide text-white/55">{t('lsHub.po.stages')}</h4>
        <PlayoffSettingsEditor leagueId={leagueId} playoffStartWeek={native ? playoffStartWeek : undefined} />
      </div>
    </div>
  )
}
