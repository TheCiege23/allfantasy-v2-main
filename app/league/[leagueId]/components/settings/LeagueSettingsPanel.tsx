'use client'

import { useEffect, useState } from 'react'
import type { CommissionerSettingsFormData } from '@/lib/league/commissioner-league-patch'
import { COMMON_TIMEZONES } from '@/lib/timezone'
import { PremiumGate } from '@/components/subscription/PremiumGate'
import { SubscriptionGateBadge } from '@/components/subscription/SubscriptionGateBadge'
import { useEntitlements } from '@/hooks/useEntitlements'
import { useSubscriptionGateOptional } from '@/hooks/useSubscriptionGate'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { KEEPER_MAX_TEAMS, ODD_TEAM_MEDIAN_LEAGUE_TYPES, isOddTeamCount, oddTeamCountNeedsAfCommissioner } from '@/lib/league/oddTeamLeagues'
import {
  EXTRA_MATCHUP_SETTINGS_KEY,
  readExtraMatchupSettings,
  type ExtraMatchupSettings,
} from '@/lib/redraft/oddTeamExtraMatchupRules'
import {
  SettingsPanelHeading,
  SettingsSectionLabel,
  SettingsHelper,
  SettingsToggleRow,
  SettingsRadioGroup,
  controlClass,
} from './settings-ui'
import { ImportedKeeperGrid } from '@/components/import-assist/ImportedKeeperGrid'
import LeaguePrivacyAndInvitesPanel from '@/components/app/settings/LeaguePrivacyAndInvitesPanel'
import { keeperCostOption, keeperCostOptionPatch } from '@/lib/keeper/keeperRules'


/** A keeper cost a league stored before the three options (lib/keeper/keeperRules.ts): said plainly, kept working. */
function legacyCostLabel(system: string, penalty: number): string {
  if (system === 'free') return 'Free: keepers cost no pick'
  const rounds = Math.abs(penalty) === 1 ? '1 round' : `${Math.abs(penalty)} rounds`
  const shift = penalty === 0 ? 'Same round' : penalty > 0 ? `${rounds} earlier` : `${rounds} later`
  return system === 'inflation' ? `${shift}, growing each year` : shift
}

function roundOrNull(value: unknown): number | null {
  const n = Number(value)
  return value != null && value !== '' && Number.isInteger(n) && n >= 1 ? n : null
}

export function LeagueSettingsPanel({
  leagueId,
  initialData,
  settingsSnapshot = {},
  hasAfCommissionerSub,
  canEdit,
  save,
  debouncedSave,
  only,
}: {
  leagueId: string
  initialData: CommissionerSettingsFormData
  /** Raw `League.settings` JSON (description, listing visibility, etc.). */
  settingsSnapshot?: Record<string, unknown>
  hasAfCommissionerSub: boolean
  canEdit: boolean
  save: (partial: Record<string, unknown>) => Promise<void>
  debouncedSave: (partial: Record<string, unknown>) => void
  /** 'af-options': only the odd-team extra matchup and keeper rules (the AllFantasy options sub-page). */
  only?: 'af-options'
}) {
  const { t } = useOptionalLanguage()
  const [name, setName] = useState(initialData.name ?? '')
  const [season, setSeason] = useState(initialData.season ?? new Date().getFullYear())
  const [language, setLanguage] = useState(initialData.language ?? 'en')
  const [leagueDescription, setLeagueDescription] = useState(
    typeof settingsSnapshot.leagueDescription === 'string' ? settingsSnapshot.leagueDescription : '',
  )
  const [timezone, setTimezone] = useState(initialData.timezone ?? 'America/New_York')
  const [medianGame, setMedianGame] = useState(Boolean(initialData.medianGame))
  const [medianInPlayoffs, setMedianInPlayoffs] = useState(initialData.medianGameInPlayoffs === true)
  const [multiTeamManagers, setMultiTeamManagers] = useState(initialData.allowMultiTeamManagers === true)
  const [preLeagueCounts, setPreLeagueCounts] = useState(initialData.preLeagueWeeksCount === true)
  const preLeagueWeekCount = initialData.preLeagueWeekCount ?? 0
  const [leagueType, setLeagueType] = useState((initialData.leagueType ?? 'redraft') as string)
  const [leagueSize, setLeagueSize] = useState(initialData.leagueSize ?? 12)
  const [allowPreDraft, setAllowPreDraft] = useState(Boolean(initialData.allowPreDraftMoves))
  const [preventBenchDrops, setPreventBenchDrops] = useState(Boolean(initialData.preventBenchDrops))
  const [lockMoves, setLockMoves] = useState(Boolean(initialData.lockAllMoves))
  const [draftPickTrading, setDraftPickTrading] = useState(Boolean(initialData.draftPickTrading))
  const [overrideInvite, setOverrideInvite] = useState(Boolean(initialData.overrideInviteCapacity))
  const [dispersalRounds, setDispersalRounds] = useState(initialData.dispersalDraftRounds ?? 0)
  const [keeperCount, setKeeperCount] = useState(initialData.keeperCount ?? 3)
  const [keeperCostSystem, setKeeperCostSystem] = useState(initialData.keeperCostSystem ?? 'round_based')
  const [keeperRoundPenalty, setKeeperRoundPenalty] = useState(initialData.keeperRoundPenalty ?? 1)
  const [keeperInflationRate, setKeeperInflationRate] = useState(initialData.keeperInflationRate ?? 1)
  const [keeperAuctionPct, setKeeperAuctionPct] = useState(
    () => (initialData.keeperAuctionPctIncrease != null ? initialData.keeperAuctionPctIncrease * 100 : 20),
  )
  const [keeperMaxYears, setKeeperMaxYears] = useState(initialData.keeperMaxYears ?? 3)
  const [keeperWaiverAllowed, setKeeperWaiverAllowed] = useState(initialData.keeperWaiverAllowed ?? true)
  const [keeperDeadlineLocal, setKeeperDeadlineLocal] = useState('')
  const [keeperConflictRule, setKeeperConflictRule] = useState(initialData.keeperConflictRule ?? 'lose_round_before')
  const [keeperMissedDeadlineRule, setKeeperMissedDeadlineRule] = useState(initialData.keeperMissedDeadlineRule ?? 'auto_no_keepers')
  const [keeperWaiverRound, setKeeperWaiverRound] = useState<number | null>(roundOrNull(settingsSnapshot.keeper_waiver_cost_round))
  const [keeperMinCostRound, setKeeperMinCostRound] = useState<number | null>(roundOrNull(settingsSnapshot.keeper_min_cost_round))

  useEffect(() => {
    setName(initialData.name ?? '')
    setSeason(initialData.season ?? new Date().getFullYear())
    setLanguage(initialData.language ?? 'en')
    setLeagueDescription(typeof settingsSnapshot.leagueDescription === 'string' ? settingsSnapshot.leagueDescription : '')
    setTimezone(initialData.timezone ?? 'America/New_York')
    setMedianGame(Boolean(initialData.medianGame))
    setMedianInPlayoffs(initialData.medianGameInPlayoffs === true)
    setMultiTeamManagers(initialData.allowMultiTeamManagers === true)
    setPreLeagueCounts(initialData.preLeagueWeeksCount === true)
    setLeagueType(initialData.leagueType ?? 'redraft')
    setLeagueSize(initialData.leagueSize ?? 12)
    setAllowPreDraft(Boolean(initialData.allowPreDraftMoves))
    setPreventBenchDrops(Boolean(initialData.preventBenchDrops))
    setLockMoves(Boolean(initialData.lockAllMoves))
    setDraftPickTrading(Boolean(initialData.draftPickTrading))
    setOverrideInvite(Boolean(initialData.overrideInviteCapacity))
    setDispersalRounds(initialData.dispersalDraftRounds ?? 0)
    setKeeperCount(initialData.keeperCount ?? 3)
    setKeeperCostSystem(initialData.keeperCostSystem ?? 'round_based')
    setKeeperRoundPenalty(initialData.keeperRoundPenalty ?? 1)
    setKeeperInflationRate(initialData.keeperInflationRate ?? 1)
    setKeeperAuctionPct(initialData.keeperAuctionPctIncrease != null ? initialData.keeperAuctionPctIncrease * 100 : 20)
    setKeeperMaxYears(initialData.keeperMaxYears ?? 3)
    setKeeperWaiverAllowed(initialData.keeperWaiverAllowed ?? true)
    setKeeperConflictRule(initialData.keeperConflictRule ?? 'lose_round_before')
    setKeeperMissedDeadlineRule(initialData.keeperMissedDeadlineRule ?? 'auto_no_keepers')
    setKeeperWaiverRound(roundOrNull(settingsSnapshot.keeper_waiver_cost_round))
    setKeeperMinCostRound(roundOrNull(settingsSnapshot.keeper_min_cost_round))
    if (initialData.keeperSelectionDeadline) {
      const d = new Date(initialData.keeperSelectionDeadline)
      // The box shows and saves the viewer's own time; the raw UTC hour here read hours off, and moved on every re-save.
      setKeeperDeadlineLocal(new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16))
    }
  }, [initialData, settingsSnapshot])

  const disabled = !canEdit
  const { hasCommissioner } = useEntitlements()
  const hasCommissionerAccess = hasCommissioner || hasAfCommissionerSub
  /** Show upgrade hints when user lacks commissioner access (resolver + profile). */
  const subHint = !hasCommissionerAccess
  const showKeeper = leagueType === 'keeper'
  // The owner's three keeper cost options, read off the existing columns; null = an older stored cost.
  const costOption = keeperCostOption({ keeperCostSystem, keeperRoundPenalty })
  const tieDirection = keeperConflictRule === 'lose_round_after' ? 'later' as const : 'earlier' as const
  const tieRefusing = keeperConflictRule === 'player_chooses' || keeperConflictRule === 'reject_both'
  const subscriptionGate = useSubscriptionGateOptional()

  const extraMatchupSection =
    isOddTeamCount(leagueSize) && ODD_TEAM_MEDIAN_LEAGUE_TYPES.has(leagueType) ? (
      <ExtraMatchupSettingsBlock
        initial={readExtraMatchupSettings(settingsSnapshot)}
        disabled={disabled}
        hasAccess={hasCommissionerAccess}
        onUpgrade={() => subscriptionGate?.gate('commissioner_ai_tools')}
        save={(value) => void save({ settingsMerge: { [EXTRA_MATCHUP_SETTINGS_KEY]: value } })}
      />
    ) : null
  // Keeper rules — also the "AllFantasy options" settings sub-page (`only`), which a native keeper league
  // reaches from League Setup and the Commissioner Hub; this panel otherwise lives in a modal it never mounts.
  const keeperSection = showKeeper ? (
        <div className="space-y-4 border-t border-white/[0.08] pt-6">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-sky-300/90">Keeper rules</p>

          <div>
            <label className="mb-1 block text-[11px] text-white/45" htmlFor="kp-count">
              Keepers per team
            </label>
            <select
              id="kp-count"
              className="rounded-lg border border-white/[0.12] bg-[#0a1220] px-3 py-2 text-white disabled:opacity-50"
              disabled={disabled}
              value={Math.min(20, Math.max(0, keeperCount))}
              onChange={(e) => {
                const n = Number(e.target.value)
                setKeeperCount(n)
                debouncedSave({ keeperCount: n })
              }}
            >
              {Array.from({ length: 21 }, (_, i) => (
                <option key={i} value={i}>
                  {i}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-white/40">
              How many players each team can keep per season. 0 = no keepers.
            </p>
          </div>

          {keeperCostSystem === 'auction_value' ? (
            <p className="text-[12px] text-white/70" data-testid="kp-cost-auction">
              Keeper cost: what the player was won for at auction, plus the yearly raise below. It comes off the team&apos;s auction budget.
            </p>
          ) : (
            <div>
              <label className="mb-1 block text-[11px] text-white/45" htmlFor="kp-cost">Keeper cost</label>
              <select
                id="kp-cost"
                data-testid="kp-cost"
                className="w-full max-w-md rounded-lg border border-white/[0.12] bg-[#0a1220] px-3 py-2 text-white disabled:opacity-50"
                disabled={disabled}
                value={costOption ?? 'legacy'}
                onChange={(e) => {
                  const v = e.target.value
                  if (v !== 'same' && v !== 'earlier' && v !== 'later') return
                  const patch = keeperCostOptionPatch(v, tieDirection)
                  setKeeperCostSystem(patch.keeperCostSystem)
                  setKeeperRoundPenalty(patch.keeperRoundPenalty)
                  setKeeperConflictRule(patch.keeperConflictRule)
                  void save(patch)
                }}
              >
                {costOption == null ? <option value="legacy">{legacyCostLabel(keeperCostSystem, keeperRoundPenalty)} (current)</option> : null}
                <option value="same">Same round</option>
                <option value="earlier">One round earlier</option>
                <option value="later">One round later</option>
              </select>
              <p className="mt-1 text-[11px] text-white/40" data-testid="kp-cost-help">
                {costOption === 'same' ? 'A player drafted in Round 5 costs your Round 5 pick.'
                  : costOption === 'earlier' ? 'A player drafted in Round 5 costs your Round 4 pick.'
                    : costOption === 'later' ? 'A player drafted in Round 5 costs your Round 6 pick.'
                      : 'This league uses an older keeper cost. It keeps working until you pick one of the three options.'}
              </p>
            </div>
          )}

          {keeperCostSystem === 'inflation' && (
            <div>
              <label className="mb-1 block text-[11px] text-white/45">Inflation rate (rounds / year)</label>
              <select
                className="rounded-lg border border-white/[0.12] bg-[#0a1220] px-3 py-2 text-white disabled:opacity-50"
                disabled={disabled}
                value={keeperInflationRate}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  setKeeperInflationRate(n)
                  debouncedSave({ keeperInflationRate: n })
                }}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          )}

          {keeperCostSystem === 'auction_value' && (
            <div>
              <label className="mb-1 block text-[11px] text-white/45">Yearly raise %</label>
              <input
                type="number"
                min={0}
                max={100}
                className="w-32 rounded-lg border border-white/[0.12] bg-[#0a1220] px-3 py-2 text-white disabled:opacity-50"
                disabled={disabled}
                value={Math.round(keeperAuctionPct)}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  setKeeperAuctionPct(n)
                  debouncedSave({ keeperAuctionPctIncrease: n / 100 })
                }}
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-[11px] text-white/45">Max years per keeper</label>
            <select
              className="rounded-lg border border-white/[0.12] bg-[#0a1220] px-3 py-2 text-white disabled:opacity-50"
              disabled={disabled}
              value={keeperMaxYears}
              onChange={(e) => {
                const n = Number(e.target.value)
                setKeeperMaxYears(n)
                debouncedSave({ keeperMaxYears: n })
              }}
            >
              <option value={0}>Unlimited</option>
              <option value={1}>1 year</option>
              <option value={2}>2 years</option>
              <option value={3}>3 years</option>
              <option value={5}>5 years</option>
            </select>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-white/80">
            <input
              type="checkbox"
              className="rounded border-white/20 bg-[#0a1220]"
              checked={keeperWaiverAllowed}
              disabled={disabled}
              onChange={(e) => {
                const v = e.target.checked
                setKeeperWaiverAllowed(v)
                void save({ keeperWaiverAllowed: v })
              }}
            />
            Allow waiver pickups as keepers
          </label>

          {keeperWaiverAllowed && keeperCostSystem !== 'free' && keeperCostSystem !== 'auction_value' && keeperWaiverRound == null && (
            <p className="text-[11px] text-white/40" data-testid="kp-waiver-note">
              A pickup costs the last round. Keep two and the second costs the round before it, and so on.
            </p>
          )}

          {/* A fixed pickup round is not one of the three options: only a league that already stored one sees it. */}
          {keeperWaiverAllowed && keeperCostSystem !== 'free' && keeperCostSystem !== 'auction_value' && keeperWaiverRound != null && (
            <div>
              <label className="mb-1 block text-[11px] text-white/45" htmlFor="kp-waiver-round">Waiver pickups cost</label>
              <select
                id="kp-waiver-round"
                className="rounded-lg border border-white/[0.12] bg-[#0a1220] px-3 py-2 text-white disabled:opacity-50"
                disabled={disabled}
                value={keeperWaiverRound ?? ''}
                onChange={(e) => {
                  const n = e.target.value === '' ? null : Number(e.target.value)
                  setKeeperWaiverRound(n)
                  debouncedSave({ settingsMerge: { keeper_waiver_cost_round: n } })
                }}
              >
                <option value="">The last round</option>
                {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    Round {n}
                  </option>
                ))}
              </select>
            </div>
          )}

          {keeperCostSystem !== 'free' && keeperCostSystem !== 'auction_value' && (
            <>
              <div>
                <label className="mb-1 block text-[11px] text-white/45" htmlFor="kp-floor">Earliest round a keeper can cost</label>
                <select
                  id="kp-floor"
                  className="rounded-lg border border-white/[0.12] bg-[#0a1220] px-3 py-2 text-white disabled:opacity-50"
                  disabled={disabled}
                  value={keeperMinCostRound ?? ''}
                  onChange={(e) => {
                    const n = e.target.value === '' ? null : Number(e.target.value)
                    setKeeperMinCostRound(n)
                    debouncedSave({ settingsMerge: { keeper_min_cost_round: n } })
                  }}
                >
                  <option value="">No limit</option>
                  {Array.from({ length: 9 }, (_, i) => i + 2).map((n) => (
                    <option key={n} value={n}>
                      Round {n}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-white/40">Round 2 means first-round players can&apos;t be kept.</p>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-white/45" htmlFor="kp-same-round">Two keepers that cost the same round</label>
                {costOption === 'same' || costOption == null || tieRefusing ? (
                  <select
                    id="kp-same-round"
                    data-testid="kp-same-round"
                    className="w-full max-w-md rounded-lg border border-white/[0.12] bg-[#0a1220] px-3 py-2 text-white disabled:opacity-50"
                    disabled={disabled}
                    value={keeperConflictRule}
                    onChange={(e) => {
                      const v = e.target.value
                      setKeeperConflictRule(v)
                      void save({ keeperConflictRule: v })
                    }}
                  >
                    {tieRefusing ? <option value={keeperConflictRule}>Not allowed (current)</option> : null}
                    {costOption !== 'later' ? <option value="lose_round_before">One moves a round earlier</option> : null}
                    {costOption !== 'earlier' ? <option value="lose_round_after">One moves a round later</option> : null}
                  </select>
                ) : (
                  <p className="text-[12px] text-white/70" data-testid="kp-same-round-fixed">
                    {costOption === 'earlier' ? 'One keeps the round. The other moves a round earlier.' : 'One keeps the round. The other moves a round later.'}
                  </p>
                )}
                <p className="mt-1 text-[11px] text-white/40">
                  A pick a team traded away works the same way: the keeper moves to the next pick the team still owns.
                </p>
              </div>

              <p className="text-[11px] text-white/40" data-testid="kp-auto-board-note">
                When keepers lock, each one goes on the draft board in the round he costs. Nothing to do by hand.
              </p>
            </>
          )}

          <div>
            <label className="mb-1 block text-[11px] text-white/45">Keeper selection deadline (your time)</label>
            <input
              type="datetime-local"
              className="max-w-xs rounded-lg border border-white/[0.12] bg-[#0a1220] px-3 py-2 text-white disabled:opacity-50"
              disabled={disabled}
              value={keeperDeadlineLocal}
              onChange={(e) => {
                const v = e.target.value
                setKeeperDeadlineLocal(v)
                if (!v) {
                  void save({ keeperSelectionDeadline: null })
                  return
                }
                void save({ keeperSelectionDeadline: new Date(v).toISOString() })
              }}
            />
            <p className="mt-1 text-[11px] text-white/60">Shown and saved in your own time zone.</p>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-white/45" htmlFor="kp-missed-deadline">A team that misses the deadline</label>
            <select
              id="kp-missed-deadline"
              data-testid="kp-missed-deadline"
              className="w-full max-w-md rounded-lg border border-white/[0.12] bg-[#0a1220] px-3 py-2 text-white disabled:opacity-50"
              disabled={disabled}
              value={keeperMissedDeadlineRule}
              onChange={(e) => {
                const v = e.target.value
                setKeeperMissedDeadlineRule(v)
                void save({ keeperMissedDeadlineRule: v })
              }}
            >
              <option value="auto_no_keepers">Keeps nobody</option>
              <option value="auto_best_value" disabled={!hasAfCommissionerSub && keeperMissedDeadlineRule !== 'auto_best_value'}>
                AF keeps their best-value players{hasAfCommissionerSub ? '' : ' · AF Commissioner'}
              </option>
            </select>
            <p className="mt-1 text-[11px] text-white/40">
              {keeperMissedDeadlineRule === 'auto_best_value'
                ? 'For a team that submits nothing, AF keeps the eligible players whose market value beats the pick they cost by the most, up to the keeper limit — never someone worth less than his pick. A team that chose to keep nobody is left alone. NFL leagues; other sports keep nobody.'
                : 'A team that submits nothing by the deadline keeps no one.'}
            </p>
          </div>

          <ImportedKeeperGrid leagueId={leagueId} />

          {subHint ? (
            <PremiumGate
              featureId="commissioner_ai_tools"
              hasAccess={hasCommissionerAccess}
              mode="overlay"
            >
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[11px] text-amber-400/90">
                  AF Commissioner unlocks keeper Commissioner Intelligence recommendations (server-gated).
                </p>
                <SubscriptionGateBadge
                  featureId="commissioner_ai_tools"
                  onClick={() => subscriptionGate?.gate('commissioner_ai_tools', { highlightParam: 'ai_tools' })}
                />
              </div>
            </PremiumGate>
          ) : null}
        </div>
  ) : null

  if (only === 'af-options') {
    return (
      <div className="space-y-8 px-6 py-6 text-[13px] text-white/85" data-league-id={leagueId} data-testid="settings-af-options">
        {extraMatchupSection}
        {keeperSection}
        {!extraMatchupSection && !keeperSection ? (
          <p className="text-[13px] text-white/60">This league has no AllFantasy-only options to set here.</p>
        ) : null}
      </div>
    )
  }

  return (
    <div className="space-y-8 px-6 py-6 text-[13px] text-white/85" data-league-id={leagueId}>
      <SettingsPanelHeading
        title="General league settings"
        subtitle="Set league identity, format, and core rules. Playoff and waiver detail live in their own tabs."
      />

      <div>
        <SettingsSectionLabel>League description</SettingsSectionLabel>
        <textarea
          className={`${controlClass} min-h-[96px] max-w-lg rounded-2xl py-3`}
          disabled={disabled}
          value={leagueDescription}
          placeholder="Shown on league cards and discovery where your league opts in."
          onChange={(e) => {
            const v = e.target.value
            setLeagueDescription(v)
            debouncedSave({ settingsMerge: { leagueDescription: v } })
          }}
        />
      </div>

      <div className="grid max-w-lg gap-4 sm:grid-cols-3">
        <div className="sm:col-span-1">
          <SettingsSectionLabel>Sport</SettingsSectionLabel>
          {/* Sport is fixed at creation — the server refuses to patch it (commissioner-league-patch). */}
          <p className={controlClass} aria-readonly="true">
            {initialData.sport ?? '—'}
          </p>
        </div>
        <div className="sm:col-span-1">
          <SettingsSectionLabel>Season year</SettingsSectionLabel>
          <input
            type="number"
            min={2000}
            max={2100}
            className={controlClass}
            disabled={disabled}
            value={season}
            onChange={(e) => {
              const n = Number(e.target.value)
              setSeason(n)
              debouncedSave({ season: n })
            }}
          />
        </div>
        <div className="sm:col-span-1">
          <SettingsSectionLabel>Default language</SettingsSectionLabel>
          <select
            className={controlClass}
            disabled={disabled}
            value={language}
            onChange={(e) => {
              const v = e.target.value
              setLanguage(v)
              debouncedSave({ language: v })
            }}
          >
            <option value="en">English</option>
            <option value="es">Español</option>
          </select>
        </div>
      </div>

      {/*
        🛑 "LISTING & DISCOVERABILITY" SAVED A KEY NOTHING READ (2026-11-15). It wrote `leagueListingVisibility`; Find
        League, invites and joins read the league's privacy setting. A commissioner who chose "Private" stayed listed.
        This is now the league's real privacy and invite editor, the same one those paths read.
      */}
      {canEdit ? (
        <div data-testid="league-settings-privacy">
          <LeaguePrivacyAndInvitesPanel leagueId={leagueId} />
        </div>
      ) : null}

      <div>
        <SettingsSectionLabel>League name</SettingsSectionLabel>
        <input
          id="ls-name"
          className={controlClass}
          value={name}
          disabled={disabled}
          onChange={(e) => {
            const v = e.target.value
            setName(v)
            debouncedSave({ name: v })
          }}
        />
      </div>

      <div>
        <SettingsSectionLabel>League type</SettingsSectionLabel>
        <SettingsRadioGroup
          name="league-type"
          value={leagueType}
          disabled={disabled}
          onChange={(v) => {
            setLeagueType(v)
            debouncedSave({ leagueType: v })
          }}
          options={[
            {
              id: 'redraft',
              title: 'Redraft',
              description: 'Full redraft each season; all players available.',
            },
            {
              id: 'keeper',
              title: 'Keeper',
              description: 'Teams retain a configured number of players year to year.',
            },
            {
              id: 'dynasty',
              title: 'Dynasty',
              description: 'Rosters carry over; rookie and free-agent drafts replenish talent.',
            },
          ]}
        />
      </div>

      <div>
        <SettingsSectionLabel>Number of teams</SettingsSectionLabel>
        <select
          data-testid="settings-league-size"
          className={controlClass}
          disabled={disabled}
          value={leagueSize}
          onChange={(e) => {
            const n = Number(e.target.value)
            setLeagueSize(n)
            debouncedSave({ leagueSize: n })
          }}
        >
          {/* Keeper runs to 20 teams (lib/league/oddTeamLeagues.ts); every other format keeps 4–18 here. */}
          {Array.from({ length: (leagueType === 'keeper' ? Math.max(KEEPER_MAX_TEAMS, leagueSize) : Math.max(18, leagueSize)) - 3 }, (_, i) => i + 4).map((n) => {
            // An odd keeper size is an AF Commissioner option; the settings PATCH refuses it without the plan.
            const locked = !hasCommissionerAccess && n !== leagueSize && oddTeamCountNeedsAfCommissioner(leagueType, n)
            return (
              <option key={n} value={n} disabled={locked}>
                {n}{locked ? ' · AF Commissioner' : ''}
              </option>
            )
          })}
        </select>
        {!hasCommissionerAccess && leagueType === 'keeper' ? (
          <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="settings-odd-keeper-size-locked">
            <SettingsHelper>Odd team counts for a keeper league are part of AF Commissioner.</SettingsHelper>
            <SubscriptionGateBadge
              featureId="commissioner_ai_tools"
              onClick={() => subscriptionGate?.gate('commissioner_ai_tools')}
            />
          </div>
        ) : null}
      </div>

      <div className="space-y-2">
        <SettingsSectionLabel>Core rules</SettingsSectionLabel>
        <SettingsToggleRow
          label="Extra game vs league median"
          checked={medianGame}
          disabled={disabled}
          onChange={(v) => {
            setMedianGame(v)
            void save({ medianGame: v })
          }}
        />
        {medianGame ? (
          <SettingsToggleRow
            label="League median in playoffs"
            description="Off: playoff weeks are win-or-go-home only. On: median results still count in playoff weeks, in season records only — the bracket is decided by playoff scores alone."
            checked={medianInPlayoffs}
            disabled={disabled}
            onChange={(v) => {
              setMedianInPlayoffs(v)
              void save({ medianGameInPlayoffs: v })
            }}
          />
        ) : null}
        {/* A league drafted mid-season: the weeks before the draft are loaded for viewing (lib/redraft/preLeagueWeeks.ts). */}
        {preLeagueWeekCount > 0 ? (
          <SettingsToggleRow
            label="Count weeks before the draft"
            description={`Weeks 1–${preLeagueWeekCount} were played before this league drafted. Each team was scored on those weeks with the players it drafted. Off: those scores are for viewing only. On: they count toward every team's record${medianGame ? ', including the league median' : ''}.`}
            checked={preLeagueCounts}
            disabled={disabled}
            onChange={(v) => {
              setPreLeagueCounts(v)
              void save({ preLeagueWeeksCount: v })
            }}
          />
        ) : null}
        <SettingsToggleRow
          label="A manager may run more than one team"
          description="For leagues where one person runs several franchises. With this on, a manager can be given another team, and each team owes its own dues. Managers cannot trade between their own teams."
          checked={multiTeamManagers}
          disabled={disabled}
          onChange={(v) => {
            setMultiTeamManagers(v)
            void save({ allowMultiTeamManagers: v })
          }}
        />
        {extraMatchupSection}
        {leagueType !== 'dynasty' ? (
          <SettingsToggleRow
            label="Allow moves pre-draft"
            checked={allowPreDraft}
            disabled={disabled}
            onChange={(v) => {
              setAllowPreDraft(v)
              debouncedSave({ allowPreDraftMoves: v })
            }}
          />
        ) : null}
        <SettingsToggleRow
          label="Prevent bench players from being dropped after game starts"
          checked={preventBenchDrops}
          disabled={disabled}
          onChange={(v) => {
            setPreventBenchDrops(v)
            debouncedSave({ preventBenchDrops: v })
          }}
        />
        <SettingsToggleRow
          label={t('leagueSettings.lockAllRosterMoves')}
          description={t('leagueSettings.lockAllRosterMovesHint')}
          checked={lockMoves}
          disabled={disabled}
          dimmed={false}
          onChange={(v) => {
            setLockMoves(v)
            void save({ lockAllMoves: v })
          }}
        />
        <SettingsToggleRow
          label="Allow draft pick trading"
          checked={draftPickTrading}
          disabled={disabled}
          onChange={(v) => {
            setDraftPickTrading(v)
            void save({ draftPickTrading: v })
          }}
        />
        <SettingsToggleRow
          label="Override league invite capacity"
          checked={overrideInvite}
          disabled={disabled}
          onChange={(v) => {
            setOverrideInvite(v)
            debouncedSave({ overrideInviteCapacity: v })
          }}
        />
        {/* The invite link's on/off switch lives in the privacy editor above, which writes both stores joins read. */}
      </div>

      <div>
        <SettingsSectionLabel>Supplemental / dispersal rounds</SettingsSectionLabel>
        <select
          className={controlClass}
          disabled={disabled}
          value={dispersalRounds}
          onChange={(e) => {
            const n = Number(e.target.value)
            setDispersalRounds(n)
            debouncedSave({ dispersalDraftRounds: n })
          }}
        >
          {Array.from({ length: 11 }, (_, i) => i).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <SettingsHelper>Used for supplemental or dispersal draft configuration where your league format supports it.</SettingsHelper>
      </div>

      <div>
        <SettingsSectionLabel>Timezone</SettingsSectionLabel>
        <select
          id="ls-tz"
          className={controlClass}
          disabled={disabled}
          value={timezone}
          onChange={(e) => {
            const v = e.target.value
            setTimezone(v)
            debouncedSave({ timezone: v })
          }}
        >
          {COMMON_TIMEZONES.map((tz) => (
            <option key={tz.value} value={tz.value}>
              {tz.label}
            </option>
          ))}
        </select>
      </div>

      {keeperSection}
    </div>
  )
}

/**
 * The extra matchup an odd-team league can play instead of the weekly bye (AF Commissioner). Without
 * the plan the controls are shown locked with the upgrade badge — except "off", which is always
 * allowed so a league whose plan lapsed can still turn it off. The server enforces the same.
 */
function ExtraMatchupSettingsBlock({
  initial,
  disabled,
  hasAccess,
  onUpgrade,
  save,
}: {
  initial: ExtraMatchupSettings
  disabled: boolean
  hasAccess: boolean
  onUpgrade: () => void
  save: (value: ExtraMatchupSettings) => void
}) {
  const [value, setValue] = useState(initial)
  useEffect(() => setValue(initial), [initial.enabled, initial.opponent, initial.scoring])
  const locked = !hasAccess
  const apply = (next: ExtraMatchupSettings) => {
    setValue(next)
    save(next)
  }
  return (
    <div className="space-y-3 rounded-xl border border-white/[0.08] bg-black/15 p-4" data-testid="settings-extra-matchup">
      <SettingsToggleRow
        label="Extra matchup instead of a bye"
        description="Each week the team the schedule leaves without an opponent plays an extra game. Regular season only; league median still applies to everyone."
        checked={value.enabled}
        disabled={disabled || (locked && !value.enabled)}
        onChange={(enabled) => apply({ ...value, enabled })}
      />
      {locked ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="settings-extra-matchup-locked">
          <SettingsHelper>The extra matchup is part of AF Commissioner.</SettingsHelper>
          <SubscriptionGateBadge featureId="commissioner_ai_tools" onClick={onUpgrade} />
        </div>
      ) : null}
      {value.enabled ? (
        <>
          <SettingsSectionLabel>Extra matchup opponent</SettingsSectionLabel>
          <SettingsRadioGroup
            name="Extra matchup opponent"
            value={value.opponent}
            disabled={disabled || locked}
            onChange={(opponent) => apply({ ...value, opponent })}
            options={[
              { id: 'top_scorer', title: "Last week's top scorer", description: 'Week 1: the highest projected team, or a seeded draw.' },
              { id: 'median', title: "Last week's median team", description: 'The middle scorer; ties go by the standings.' },
            ]}
          />
          <SettingsSectionLabel>The extra game counts for</SettingsSectionLabel>
          <SettingsRadioGroup
            name="Extra matchup scoring"
            value={value.scoring}
            disabled={disabled || locked}
            onChange={(scoring) => apply({ ...value, scoring })}
            options={[
              { id: 'leftover_only', title: 'The leftover team only', description: "The chosen team's own game is its result that week." },
              { id: 'both', title: 'Both teams', description: 'The chosen team can go 2-0, 1-1 or 0-2. Standings rank by win %.' },
            ]}
          />
        </>
      ) : null}
    </div>
  )
}

/**
 * "Place keepers on the draft board for me" — AF Commissioner / AF Supreme (lib/keeper/keeperAutoBoard.ts).
 * Without the plan the commissioner keeps the manual flow (add each keeper to the board) and sees why.
 */
export function KeeperAutoBoardSetting({
  enabled,
  disabled,
  hasAccess,
  onUpgrade,
  onChange,
}: {
  enabled: boolean
  disabled: boolean
  hasAccess: boolean
  onUpgrade: () => void
  onChange: (value: boolean) => void
}) {
  const locked = !hasAccess && !enabled
  return (
    <div data-testid="kp-auto-board">
      <label className="flex cursor-pointer items-start gap-2 text-white/80">
        <input
          type="checkbox"
          data-testid="kp-auto-board-toggle"
          className="mt-0.5 rounded border-white/20 bg-[#0a1220]"
          checked={enabled}
          disabled={disabled || locked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>
          Place keepers on the draft board for me
          <span className="mt-0.5 block text-[11px] text-white/40">
            As soon as keepers lock, each one takes his team&apos;s pick in the round he costs. Two keepers in one round and
            traded picks follow the rules above; anyone AF cannot place is flagged for you on the board.
          </span>
        </span>
      </label>
      {locked ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2" data-testid="kp-auto-board-locked">
          <p className="text-[11px] text-amber-300/90">
            Part of AF Commissioner and AF Supreme. Until then, add each keeper to the draft board by hand.
          </p>
          <SubscriptionGateBadge featureId="commissioner_automation" onClick={onUpgrade} />
        </div>
      ) : null}
    </div>
  )
}
