'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import type { CommissionerSettingsFormData } from '@/lib/league/commissioner-league-patch'
import { useAutosave } from '@/lib/hooks/useAutosave'
import { useMidSeasonConfirm } from '@/components/league-settings/useMidSeasonConfirm'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import { CO_COMMISSIONER_SCOPES, type CoCommissionerScope } from '@/lib/league/coCommissionerScopes'
import { LeagueSettingsPanel } from './settings/LeagueSettingsPanel'
import { PlaceholderPanel } from './settings/PlaceholderPanel'
import {
  AdvancedRulesTab,
  AppearanceTab,
  DraftPicksTab,
  DuesTab,
  ImportSyncTab,
  IntegrationsTab,
  PermissionsTab,
} from './settings/CommissionerExtraTabs'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import { usesDynastyBackground } from '@/lib/league-media/dynastyBackground'
import { TeamSettingsPanel } from './settings/TeamSettingsPanel'
import { PlayoffSettingsPanel } from './settings/PlayoffSettingsPanel'
import { GamesLimitsSettingsPanel } from './settings/GamesLimitsSettingsPanel'
import { TradeSettingsPanel } from './settings/TradeSettingsPanel'
import { WaiverLeagueSettingsPanel } from './settings/WaiverLeagueSettingsPanel'
import { RosterComplianceSettingsPanel } from './settings/RosterComplianceSettingsPanel'
import { LineupModeSetting } from './settings/LineupModeSetting'
import { AiLeagueSettingsPanel } from './settings/AiLeagueSettingsPanel'
import { DraftSettingsPanel } from './settings/DraftSettingsPanel'
import { ScheduleSettingsPanel } from './settings/ScheduleSettingsPanel'
import { NotificationsSettingsPanel } from './settings/NotificationsSettingsPanel'
import {
  SettingsNav,
  type SettingsNavTabId,
  isSurvivorSettingsTab,
  isZombieSettingsTab,
  isIdpSettingsTab,
  isDevySettingsTab,
  isC2cSettingsTab,
} from './settings/SettingsNav'
import { IDPRosterPanel } from '@/app/idp/components/settings/IDPRosterPanel'
import { leagueStartsDefenders } from '@/lib/idp/defenderScoring'
import { IDPAIPanel } from '@/app/idp/components/settings/IDPAIPanel'
import { IDPCapPanel } from '@/app/idp/components/settings/IDPCapPanel'
import { KeeperCommissionerDashboard } from './KeeperCommissionerDashboard'
import { SurvivorSetupPanel } from './settings/survivor/SurvivorSetupPanel'
import { SurvivorTribesPanel } from './settings/survivor/SurvivorTribesPanel'
import { SurvivorChallengesPanel } from './settings/survivor/SurvivorChallengesPanel'
import { SurvivorTribalPanel } from './settings/survivor/SurvivorTribalPanel'
import { SurvivorIdolsPanel } from './settings/survivor/SurvivorIdolsPanel'
import { SurvivorExilePanel } from './settings/survivor/SurvivorExilePanel'
import { SurvivorMergeJuryPanel } from './settings/survivor/SurvivorMergeJuryPanel'
import { SurvivorChatPanel } from './settings/survivor/SurvivorChatPanel'
import { SurvivorAIHostPanel } from './settings/survivor/SurvivorAIHostPanel'
import { SurvivorAdvancedPanel } from './settings/survivor/SurvivorAdvancedPanel'
import { SurvivorGovernancePanel } from './settings/survivor/SurvivorGovernancePanel'
import { ZombieSetupPanel } from '@/app/zombie/components/commissioner/ZombieSetupPanel'
import { ZombieWhispererPanel } from '@/app/zombie/components/commissioner/ZombieWhispererPanel'
import { ZombieCombatPanel } from '@/app/zombie/components/commissioner/ZombieCombatPanel'
import { ZombieItemsPanel } from '@/app/zombie/components/commissioner/ZombieItemsPanel'
import { ZombiePaidPanel } from '@/app/zombie/components/commissioner/ZombiePaidPanel'
import { ZombieUniversePanel } from '@/app/zombie/components/commissioner/ZombieUniversePanel'
import { ZombieUpdatesPanel } from '@/app/zombie/components/commissioner/ZombieUpdatesPanel'
import { ZombieAutomationPanel } from '@/app/zombie/components/commissioner/ZombieAutomationPanel'
import { ZombieOverridePanel } from '@/app/zombie/components/commissioner/ZombieOverridePanel'
import { ZombieAuditLogPanel } from '@/app/zombie/components/commissioner/ZombieAuditLogPanel'
import { ZombieAIPanel } from '@/app/zombie/components/commissioner/ZombieAIPanel'
import { ZombieAnimationsPanel } from '@/app/zombie/components/commissioner/ZombieAnimationsPanel'
import { ZombieAdvancedPanel } from '@/app/zombie/components/commissioner/ZombieAdvancedPanel'
import { DevyFormatPanel } from '@/app/devy/components/settings/DevyFormatPanel'
import { DevyRosterPanel } from '@/app/devy/components/settings/DevyRosterPanel'
import { DevyRulesPanel } from '@/app/devy/components/settings/DevyRulesPanel'
import { DevyTaxiPanel } from '@/app/devy/components/settings/DevyTaxiPanel'
import { DevyDraftsPanel } from '@/app/devy/components/settings/DevyDraftsPanel'
import { DevyImportPanel } from '@/app/devy/components/settings/DevyImportPanel'
import { DevyAIPanel } from '@/app/devy/components/settings/DevyAIPanel'
import { C2CFormatPanel } from '@/app/c2c/components/settings/C2CFormatPanel'
import { DevySettingsPanel } from '@/components/devy/DevySettingsPanel'
import { MergedDevyC2CCommissionerSettings } from '@/components/merged-devy-c2c/MergedDevyC2CCommissionerSettings'
import { C2CRostersPanel } from '@/app/c2c/components/settings/C2CRostersPanel'
import { C2CScoringPanel } from '@/app/c2c/components/settings/C2CScoringPanel'
import { C2CTaxiPanel } from '@/app/c2c/components/settings/C2CTaxiPanel'
import { C2CDevyPanel } from '@/app/c2c/components/settings/C2CDevyPanel'
import { C2CDraftsPanel } from '@/app/c2c/components/settings/C2CDraftsPanel'
import { C2CAIPanel } from '@/app/c2c/components/settings/C2CAIPanel'
import type { C2CConfigClient } from '@/lib/c2c/c2cUiLabels'
import { SportConfigSettingsPanel } from './settings/SportConfigSettingsPanel'
import { CommissionerScoringSettingsPanel } from './settings/CommissionerScoringSettingsPanel'
import { SportScoringPanel } from '@/components/league-settings/tabs/ScoringTab'
import type { LeagueScoringConfig } from '@/lib/scoring-defaults/LeagueScoringConfigResolver'
import { SubscriptionGateProvider } from '@/hooks/useSubscriptionGate'
import { useEntitlements } from '@/hooks/useEntitlements'
import { MemberSettingsCommissionerPanel } from '@/components/league-settings/MemberSettingsCommissionerPanel'
import { CoOwnerSettingsPanel } from '@/components/league-settings/CoOwnerSettingsPanel'
import { CommissionerControlPanel } from '@/components/league-settings/CommissionerControlPanel'
import { DivisionSettingsCommissionerPanel } from '@/components/league-settings/DivisionSettingsCommissionerPanel'
import { LeaguePreviousSeasonsPanel } from '@/components/league-settings/LeaguePreviousSeasonsPanel'
import { CommissionerLeagueDeletePanel } from '@/components/league-settings/CommissionerLeagueDeletePanel'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { readStartupRookieDraft } from '@/lib/draft-defaults/startupRookieDraft'
import {
  commissionerKeeperSectionHeading,
  showKeeperSelectionInCommissionerSettings,
} from '@/lib/league/keeper-policy'

/** A dynasty-family league that plays on AllFantasy: the trade engine's native pick test (isNativeFuturePickLeague). */
function isNativeDynastyLeague(row: Record<string, unknown>): boolean {
  return (
    String(row.platform ?? '').trim().toLowerCase() === 'manual' &&
    isDynastyFamilyLeague({
      leagueType: typeof row.leagueType === 'string' ? row.leagueType : null,
      isDynasty: typeof row.isDynasty === 'boolean' ? row.isDynasty : null,
    })
  )
}

type ApiGet = {
  userRole: 'commissioner' | 'co_commissioner' | 'member' | null
  /** Head commissioner — `League.userId` */
  leagueOwnerUserId?: string
  hasAfCommissionerSub: boolean
  canEdit: boolean
  /** The areas this viewer may change: all for the head commissioner, the granted ones for a co-commissioner. */
  commissionerScopes?: CoCommissionerScope[]
  /** Raw `League.settings` JSON for merges (description, schedule, notification prefs). */
  settingsSnapshot?: Record<string, unknown>
  league: CommissionerSettingsFormData & Record<string, unknown>
  settings?: Record<string, unknown> | null
  /** Template + overrides for commissioner scoring UI. */
  scoringConfig?: LeagueScoringConfig | null
}

export function CommissionerSettingsModal({
  leagueId,
  isOpen,
  onClose,
}: {
  leagueId: string
  isOpen: boolean
  onClose: () => void
}) {
  const [activeTab, setActiveTab] = useState<SettingsNavTabId>('league')
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [payload, setPayload] = useState<ApiGet | null>(null)
  const { t } = useLanguage()
  const [survivorFlag, setSurvivorMode] = useState(false)
  // Survivor settings drive AllFantasy's own island engine. A league played as Survivor on another
  // platform carries the flag (two Sleeper imports in production do) but has no island here, so its
  // commissioner was offered settings tabs that change nothing.
  const survivorMode = survivorFlag && isNativePlatform(typeof payload?.league?.platform === 'string' ? payload.league.platform : null)
  const [tournamentShellId, setTournamentShellId] = useState<string | null>(null)
  const [zombieMode, setZombieMode] = useState(false)
  const [idpLeague, setIdpLeague] = useState(false)
  const [devyMode, setDevyMode] = useState(false)
  const [devyConfig, setDevyConfig] = useState<Record<string, unknown> | null>(null)
  const [c2cMode, setC2cMode] = useState(false)
  const [c2cConfig, setC2cConfig] = useState<C2CConfigClient | null>(null)
  const [nativeDevy, setNativeDevy] = useState(false)
  const [nativeC2c, setNativeC2c] = useState(false)

  const { confirm: confirmMidSeason, dialog: midSeasonDialog } = useMidSeasonConfirm()
  const { status, save, debouncedSave, savedLabel } = useAutosave(leagueId, { confirmMidSeason })
  const { hasCommissioner, canUse } = useEntitlements()

  useEffect(() => {
    if (!isOpen) return
    setLoading(true)
    setLoadError(false)
    fetch(`/api/league/settings?leagueId=${encodeURIComponent(leagueId)}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data: ApiGet) => setPayload(data))
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false))
  }, [isOpen, leagueId])

  useEffect(() => {
    if (!isOpen) return
    const onSaved = (ev: Event) => {
      const e = ev as CustomEvent<{ leagueId?: string }>
      if (e.detail?.leagueId !== leagueId) return
      fetch(`/api/league/settings?leagueId=${encodeURIComponent(leagueId)}`, { credentials: 'include' })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((data: ApiGet) => setPayload(data))
        .catch(() => {})
    }
    window.addEventListener('af-league-settings-saved', onSaved as EventListener)
    return () => window.removeEventListener('af-league-settings-saved', onSaved as EventListener)
  }, [isOpen, leagueId])

  useEffect(() => {
    if (!isOpen || !leagueId) return
    fetch(`/api/survivor/season?leagueId=${encodeURIComponent(leagueId)}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { mode?: boolean } | null) => setSurvivorMode(Boolean(d?.mode)))
      .catch(() => setSurvivorMode(false))
  }, [isOpen, leagueId])

  useEffect(() => {
    if (!isOpen || !leagueId) return
    fetch(`/api/zombie/league?leagueId=${encodeURIComponent(leagueId)}`, { credentials: 'include' })
      .then((r) => {
        setZombieMode(r.ok)
        if (r.ok) setActiveTab((current) => current === 'league' ? 'zombie_setup' : current)
      })
      .catch(() => setZombieMode(false))
  }, [isOpen, leagueId])

  useEffect(() => {
    if (!isOpen) return
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/idp/config`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { config?: unknown } | null) => setIdpLeague(Boolean(d?.config)))
      .catch(() => setIdpLeague(false))
  }, [isOpen, leagueId])

  useEffect(() => {
    if (!isOpen) return
    fetch(`/api/c2c?leagueId=${encodeURIComponent(leagueId)}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { c2c?: C2CConfigClient } | null) => {
        if (d?.c2c) {
          setC2cMode(true)
          setC2cConfig(d.c2c)
        } else {
          setC2cMode(false)
          setC2cConfig(null)
        }
      })
      .catch(() => {
        setC2cMode(false)
        setC2cConfig(null)
      })
  }, [isOpen, leagueId])

  useEffect(() => {
    if (!isOpen) return
    fetch(`/api/devy?leagueId=${encodeURIComponent(leagueId)}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { config?: Record<string, unknown> } | null) => {
        if (d?.config) {
          setDevyMode(true)
          setDevyConfig(d.config)
        } else {
          setDevyMode(false)
          setDevyConfig(null)
        }
      })
      .catch(() => {
        setDevyMode(false)
        setDevyConfig(null)
      })
  }, [isOpen, leagueId])

  // A Devy / C2C league that plays on AllFantasy: its config rows answer these GETs (404 otherwise).
  useEffect(() => {
    if (!isOpen) return
    const id = encodeURIComponent(leagueId)
    fetch(`/api/leagues/${id}/devy/config`, { credentials: 'include' })
      .then((r) => setNativeDevy(r.ok))
      .catch(() => setNativeDevy(false))
    fetch(`/api/leagues/${id}/merged-devy-c2c/config`, { credentials: 'include' })
      .then((r) => setNativeC2c(r.ok))
      .catch(() => setNativeC2c(false))
  }, [isOpen, leagueId])

  useEffect(() => {
    if ((activeTab === 'native_devy' && !nativeDevy) || (activeTab === 'native_c2c' && !nativeC2c)) setActiveTab('league')
  }, [nativeDevy, nativeC2c, activeTab])

  useEffect(() => {
    if (!isOpen) {
      setTournamentShellId(null)
      return
    }
    fetch(`/api/league/detail?leagueId=${encodeURIComponent(leagueId)}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { settings?: Record<string, unknown> } | null) => {
        const sid =
          data?.settings && typeof data.settings.tournamentShellId === 'string'
            ? data.settings.tournamentShellId
            : null
        setTournamentShellId(sid)
      })
      .catch(() => setTournamentShellId(null))
  }, [isOpen, leagueId])

  useEffect(() => {
    if (!survivorMode && isSurvivorSettingsTab(activeTab)) {
      setActiveTab('league')
    }
  }, [survivorMode, activeTab])

  useEffect(() => {
    if (!zombieMode && isZombieSettingsTab(activeTab)) {
      setActiveTab('league')
    }
  }, [zombieMode, activeTab])

  useEffect(() => {
    if (!idpLeague && isIdpSettingsTab(activeTab)) {
      setActiveTab('league')
    }
  }, [idpLeague, activeTab])

  useEffect(() => {
    if (!devyMode && isDevySettingsTab(activeTab)) {
      setActiveTab('league')
    }
  }, [devyMode, activeTab])

  useEffect(() => {
    if (!c2cMode && isC2cSettingsTab(activeTab)) {
      setActiveTab('league')
    }
  }, [c2cMode, activeTab])

  useEffect(() => {
    if (!isOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focusFrame = window.requestAnimationFrame(() => closeButtonRef.current?.focus())
    return () => {
      window.cancelAnimationFrame(focusFrame)
      if (opener?.isConnected) opener.focus()
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const canEdit = payload?.canEdit ?? false
  /*
   * A co-commissioner may change only the areas the head commissioner granted (lib/league/commissionerAccess.ts). Each
   * panel is editable only for its area, so a limited co-commissioner sees the rest read-only instead of every save
   * being refused. An older response without `commissionerScopes` keeps the old behaviour.
   */
  const scopes = payload?.commissionerScopes ?? CO_COMMISSIONER_SCOPES
  const canEditArea = (area: CoCommissionerScope) => canEdit && scopes.includes(area)
  const limitedCoCommissioner = canEdit && payload?.userRole === 'co_commissioner' && scopes.length < CO_COMMISSIONER_SCOPES.length
  const hasSub = hasCommissioner || (payload?.hasAfCommissionerSub ?? false)
  // Devy / C2C player-level Chimmy actions are Chimmy Intelligence (AF Pro, AF Commissioner, AF Supreme) since
  // 2026-11-28 — the same `af_intelligence` the server checks. League tools stay on hasSub.
  const hasPlayerAi = hasSub || canUse('af_intelligence')
  const initialData = payload?.league as CommissionerSettingsFormData | undefined
  /** The raw league row from /api/league/settings, for the fields the form data does not type. */
  const leagueRow: Record<string, unknown> = payload?.league ?? {}
  // Survivor-guillotine capped scoring still reads the override rows, and so do the IDP pages of a league whose lineup is not
  // AllFantasy's. A league that starts defenders here scores them by the editor above, on its IDP tab (2026-12-25).
  const usesOverrideScoring =
    (idpLeague && !leagueStartsDefenders(String(leagueRow.sport ?? ''), leagueRow.settings)) ||
    (payload?.scoringConfig as { leagueVariant?: string | null } | null | undefined)?.leagueVariant === 'survivor_guillotine'

  const showKeeperSessionStrip = showKeeperSelectionInCommissionerSettings({
    leagueType: initialData?.leagueType ?? null,
    isDynasty: initialData?.isDynasty ?? null,
  })
  const keeperSectionTitle = commissionerKeeperSectionHeading({
    leagueType: initialData?.leagueType ?? null,
    isDynasty: initialData?.isDynasty ?? null,
  })

  const survivorProps = { leagueId, canEdit, hasAfCommissionerSub: hasSub }

  return (
    <SubscriptionGateProvider>
    {midSeasonDialog}
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-0 backdrop-blur-sm md:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="commissioner-settings-title"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="relative flex h-[100dvh] w-full max-w-[min(1120px,100vw)] flex-col overflow-hidden rounded-none border border-white/[0.1] bg-[#0a0f18] shadow-2xl md:h-[min(88vh,920px)] md:max-h-[920px] md:rounded-[24px] md:flex-row">
        <h2 id="commissioner-settings-title" className="sr-only">
          Commissioner settings
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.06] text-[15px] text-white/55 transition-colors hover:bg-white/[0.12] hover:text-white md:right-4 md:top-4"
          aria-label="Close settings"
          ref={closeButtonRef}
        >
          ✕
        </button>

        <SettingsNav
          activeTab={activeTab}
          onSelect={setActiveTab}
          saveStatus={status}
          savedLabel={savedLabel}
          showSurvivorTabs={survivorMode}
          showZombieTabs={zombieMode}
          showIdpTabs={idpLeague}
          showDevyTabs={devyMode}
          showC2cTabs={c2cMode}
          showNativeDevyTab={nativeDevy}
          showNativeC2cTab={nativeC2c}
          dynasty={usesDynastyBackground(leagueRow as Parameters<typeof usesDynastyBackground>[0])}
        />

        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden border-t border-white/[0.06] bg-[#0c111c] md:border-l md:border-t-0">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:thin]">
          {tournamentShellId ? (
            <div className="border-b border-[#ff3d81]/25 bg-[#ff3d81]/10 px-4 py-3 text-[12px] text-[#ffe9f1]">
              <p className="font-semibold text-white">
                Managing tournament league ·{' '}
                {payload?.league && typeof (payload.league as { name?: string }).name === 'string'
                  ? (payload.league as { name?: string }).name
                  : 'This league'}
              </p>
              <p className="mt-1 text-[11px] text-[#ffd7e5]/80">
                Linked to a Tournament Shell — open the hub for national-style navigation and shell commissioner
                tools.
              </p>
              <Link
                href={`/tournament/${tournamentShellId}`}
                className="mt-2 inline-flex font-semibold text-[#ff9ec0] underline hover:text-[#ffb8d1]"
                data-testid="commissioner-tournament-hub-link"
              >
                Manage full tournament settings →
              </Link>
            </div>
          ) : null}
          {limitedCoCommissioner ? (
            <p className="mx-6 mt-4 rounded-lg border border-amber-500/30 bg-amber-950/30 px-3 py-2 text-[12px] text-amber-100" data-testid="co-commissioner-scope-banner">
              {t('coCommissioner.limitedBanner').replace('{{areas}}', scopes.length ? scopes.map((a) => t(`coCommissioner.area.${a}`)).join(', ') : t('coCommissioner.none'))}
            </p>
          ) : null}
          {loading ? (
            <div className="space-y-3 px-6 py-8">
              <div className="h-10 animate-pulse rounded-xl bg-white/[0.06]" />
              <div className="h-10 animate-pulse rounded-xl bg-white/[0.06]" />
              <div className="h-10 animate-pulse rounded-xl bg-white/[0.06]" />
            </div>
          ) : loadError || !initialData ? (
            <div className="px-6 py-10 text-center text-[13px] text-red-400">
              Could not load league settings. Try again.
            </div>
          ) : activeTab === 'league' ? (
            <LeagueSettingsPanel
              leagueId={leagueId}
              initialData={initialData}
              settingsSnapshot={payload?.settingsSnapshot ?? {}}
              hasAfCommissionerSub={hasSub}
              canEdit={canEditArea('league')}
              save={save}
              debouncedSave={debouncedSave}
            />
          ) : activeTab === 'team' ? (
            <TeamSettingsPanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'roster' ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <LineupModeSetting
                leagueId={leagueId}
                sport={initialData.sport ?? null}
                initialMode={initialData.lineupMode ?? null}
                canEdit={canEditArea('rosters')}
              />
              <RosterComplianceSettingsPanel initialData={initialData} canEdit={canEditArea('rosters')} debouncedSave={debouncedSave} />
            </div>
          ) : activeTab === 'scoring' ? (
            <div className="flex min-h-0 flex-1 flex-col">
              {/*
                🛑 THIS TAB EDITED A STORE LIVE SCORING NEVER READS. CommissionerScoringSettingsPanel saves
                `LeagueScoringOverride` rows; the live scorer resolves points from `League.settings` only
                (lib/redraft/leagueScoringRules.ts). A commissioner changed scoring here, saw "saved", and every
                score stayed the same. The tab now shows the same per-sport editor as League settings → Scoring,
                which is what the scorer reads.
              */}
              <SportScoringPanel
                sport={String((initialData as Record<string, unknown>).sport ?? 'NFL')}
                leagueId={leagueId}
                isCommissioner={canEditArea('scoring')}
              />
              {/* The two formats whose scoring still reads the override rows: IDP defensive stats
                  (lib/idp/scoringEngine.ts) and survivor-guillotine capped scoring (lib/survivor-guillotine/capped-scoring.ts). */}
              {usesOverrideScoring ? (
                <div className="mt-6 border-t border-white/10 pt-4">
                  <p className="mb-2 text-xs text-white/55">
                    {idpLeague
                      ? 'Defensive (IDP) stat values. These set how defensive players score.'
                      : 'Capped-scoring stat values. These set how weekly capped scores are counted.'}
                  </p>
                  <CommissionerScoringSettingsPanel
                    key={String((initialData as Record<string, unknown>).sport ?? 'NFL')}
                    leagueId={leagueId}
                    sport={String((initialData as Record<string, unknown>).sport ?? 'NFL')}
                    canEdit={canEditArea('scoring')}
                    scoringConfig={payload?.scoringConfig ?? null}
                  />
                </div>
              ) : null}
              <GamesLimitsSettingsPanel
                sport={String((initialData as Record<string, unknown>).sport ?? 'NFL')}
                initialData={initialData}
                canEdit={canEditArea('scoring')}
                debouncedSave={debouncedSave}
              />
              <details className="border-t border-white/[0.06] bg-[#0a0f18]/40">
                <summary className="cursor-pointer px-6 py-3 text-[12px] font-semibold text-[#ffb8d1]/80">
                  League format & advanced sport config
                </summary>
                <SportConfigSettingsPanel
                  sport={String((initialData as Record<string, unknown>).sport ?? 'NFL')}
                  leagueSettings={initialData as Record<string, unknown>}
                  canEdit={canEditArea('scoring')}
                  onSportConfigChange={(next) => debouncedSave({ sportConfig: next })}
                  // Roster slots here wrote `sportConfig.rosterSlotCounts`, which no lineup check reads; the Roster
                  // tab's editor is where slots live (2026-11-15).
                  omitSections={{ scoring: true, roster: true }}
                />
              </details>
            </div>
          ) : activeTab === 'draft' ? (
            <DraftSettingsPanel
              draftRow={payload?.settings ?? null}
              splitStartup={readStartupRookieDraft(payload?.settingsSnapshot ?? null)}
              league={payload?.league ? { ...payload.league, settings: payload.league.settings ?? null } : null}
              leagueId={leagueId}
              canEdit={canEditArea('league')}
              save={save}
              debouncedSave={debouncedSave}
            />
          ) : activeTab === 'divisions' ? (
            <div className="px-6 py-6">
              <DivisionSettingsCommissionerPanel leagueId={leagueId} />
            </div>
          ) : activeTab === 'members' ? (
            <div className="px-6 py-6">
              <MemberSettingsCommissionerPanel leagueId={leagueId} />
            </div>
          ) : activeTab === 'coowners' ? (
            <div className="px-6 py-6">
              <CoOwnerSettingsPanel leagueId={leagueId} />
            </div>
          ) : activeTab === 'trade' ? (
            <TradeSettingsPanel initialData={initialData} canEdit={canEditArea('trades')} debouncedSave={debouncedSave} save={save} />
          ) : activeTab === 'waiver' ? (
            <WaiverLeagueSettingsPanel leagueId={leagueId} initialData={initialData} canEdit={canEditArea('league')} debouncedSave={debouncedSave} />
          ) : activeTab === 'playoff' ? (
            <PlayoffSettingsPanel initialData={initialData} canEdit={canEditArea('league')} debouncedSave={debouncedSave} />
          ) : activeTab === 'schedule' ? (
            <ScheduleSettingsPanel
              settingsSnapshot={payload?.settingsSnapshot ?? {}}
              playoffStartWeek={initialData.playoffStartWeek ?? null}
              canEdit={canEditArea('league')}
              debouncedSave={debouncedSave}
            />
          ) : activeTab === 'ai' ? (
            <AiLeagueSettingsPanel
              leagueId={leagueId}
              settingsSnapshot={payload?.settingsSnapshot ?? {}}
              initialData={initialData}
              canEdit={canEditArea('league')}
              debouncedSave={debouncedSave}
              save={save}
              hasAfCommissionerSub={hasSub}
            />
          ) : activeTab === 'notifications' ? (
            <NotificationsSettingsPanel
              settingsSnapshot={payload?.settingsSnapshot ?? {}}
              canEdit={canEdit}
              save={save}
            />
          ) : activeTab === 'dues' ? (
            <DuesTab leagueId={leagueId} />
          ) : activeTab === 'import_sync' ? (
            <ImportSyncTab
              platform={typeof leagueRow.platform === 'string' ? leagueRow.platform : null}
              importedAt={typeof leagueRow.importedAt === 'string' ? leagueRow.importedAt : null}
              lastSyncedAt={typeof leagueRow.lastSyncedAt === 'string' ? leagueRow.lastSyncedAt : null}
              syncStatus={typeof leagueRow.syncStatus === 'string' ? leagueRow.syncStatus : null}
            />
          ) : activeTab === 'advanced' ? (
            <AdvancedRulesTab leagueId={leagueId} />
          ) : activeTab === 'appearance' ? (
            <AppearanceTab leagueId={leagueId} logoUrl={typeof leagueRow.logoUrl === 'string' ? leagueRow.logoUrl : null} canEdit={canEditArea('league')} />
          ) : activeTab === 'security' ? (
            <PermissionsTab leagueId={leagueId} />
          ) : activeTab === 'draft_picks' ? (
            <DraftPicksTab leagueId={leagueId} nativeDynasty={isNativeDynastyLeague(leagueRow)} canEdit={canEditArea('league')} />
          ) : activeTab === 'integrations' ? (
            <IntegrationsTab leagueId={leagueId} leagueOwnerUserId={payload?.leagueOwnerUserId ?? ''} />
          ) : activeTab === 'commissioner' ? (
            <div className="space-y-8 px-6 py-6">
              {showKeeperSessionStrip ? (
                <section className="space-y-3">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-white/40">
                    {keeperSectionTitle}
                  </h3>
                  <KeeperCommissionerDashboard leagueId={leagueId} />
                </section>
              ) : null}
              <section className={showKeeperSessionStrip ? 'border-t border-white/[0.08] pt-6' : ''}>
                {showKeeperSessionStrip ? (
                  <h3 className="mb-3 text-[11px] font-bold uppercase tracking-wider text-white/40">
                    Commissioner tools
                  </h3>
                ) : null}
                <CommissionerControlPanel leagueId={leagueId} />
              </section>
            </div>
          ) : activeTab === 'previous' ? (
            <div className="px-6 py-6">
              <LeaguePreviousSeasonsPanel
                leagueId={leagueId}
                sportLabel={String((initialData as Record<string, unknown>).sport ?? '')}
                leagueFormatLabel={initialData?.leagueType ? String(initialData.leagueType) : null}
              />
            </div>
          ) : activeTab === 'delete' ? (
            <div className="px-6 py-6">
              <CommissionerLeagueDeletePanel
                leagueId={leagueId}
                leagueName={String((initialData as Record<string, unknown>).name ?? 'League')}
                leagueOwnerUserId={payload?.leagueOwnerUserId ?? ''}
                userRole={payload?.userRole ?? null}
                settingsSnapshot={payload?.settingsSnapshot ?? {}}
              />
            </div>
          ) : activeTab === 'survivor_setup' ? (
            <SurvivorSetupPanel {...survivorProps} />
          ) : activeTab === 'survivor_tribes' ? (
            <SurvivorTribesPanel {...survivorProps} />
          ) : activeTab === 'survivor_challenges' ? (
            <SurvivorChallengesPanel {...survivorProps} />
          ) : activeTab === 'survivor_tribal' ? (
            <SurvivorTribalPanel {...survivorProps} />
          ) : activeTab === 'survivor_idols' ? (
            <SurvivorIdolsPanel {...survivorProps} />
          ) : activeTab === 'survivor_exile' ? (
            <SurvivorExilePanel {...survivorProps} />
          ) : activeTab === 'survivor_merge' ? (
            <SurvivorMergeJuryPanel {...survivorProps} />
          ) : activeTab === 'survivor_chat' ? (
            <SurvivorChatPanel {...survivorProps} />
          ) : activeTab === 'survivor_ai' ? (
            <SurvivorAIHostPanel {...survivorProps} initialData={initialData} debouncedSave={debouncedSave} />
          ) : activeTab === 'survivor_governance' ? (
            <SurvivorGovernancePanel {...survivorProps} />
          ) : activeTab === 'survivor_advanced' ? (
            <SurvivorAdvancedPanel {...survivorProps} />
          ) : activeTab === 'zombie_setup' ? (
            <ZombieSetupPanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_whisperer' ? (
            <ZombieWhispererPanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_combat' ? (
            <ZombieCombatPanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_items' ? (
            <ZombieItemsPanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_paid' ? (
            <ZombiePaidPanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_universe' ? (
            <ZombieUniversePanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_updates' ? (
            <ZombieUpdatesPanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_automation' ? (
            <ZombieAutomationPanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_overrides' ? (
            <ZombieOverridePanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_audit' ? (
            <ZombieAuditLogPanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_animations' ? (
            <ZombieAnimationsPanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_advanced' ? (
            <ZombieAdvancedPanel leagueId={leagueId} canEdit={canEdit} />
          ) : activeTab === 'zombie_ai' ? (
            <ZombieAIPanel hasAfSub={hasSub} />
          ) : activeTab === 'idp_roster' ? (
            <div className="px-6 py-6">
              <IDPRosterPanel leagueId={leagueId} canEdit={canEdit} />
            </div>
          ) : activeTab === 'idp_ai' ? (
            <IDPAIPanel leagueId={leagueId} hasAfSub={hasSub} isCommissioner={payload?.canEdit ?? false} />
          ) : activeTab === 'idp_cap' ? (
            <IDPCapPanel leagueId={leagueId} />
          ) : activeTab === 'devy_format' ? (
            <DevyFormatPanel config={devyConfig} leagueId={leagueId} canEdit={canEdit} onSaved={setDevyConfig} />
          ) : activeTab === 'devy_roster' ? (
            <DevyRosterPanel config={devyConfig} leagueId={leagueId} canEdit={canEdit} onSaved={setDevyConfig} />
          ) : activeTab === 'devy_rules' ? (
            <DevyRulesPanel config={devyConfig} leagueId={leagueId} canEdit={canEdit} onSaved={setDevyConfig} />
          ) : activeTab === 'devy_taxi' ? (
            <DevyTaxiPanel config={devyConfig} leagueId={leagueId} canEdit={canEdit} onSaved={setDevyConfig} />
          ) : activeTab === 'devy_drafts' ? (
            <DevyDraftsPanel config={devyConfig} leagueId={leagueId} canEdit={canEdit} onSaved={setDevyConfig} />
          ) : activeTab === 'devy_import' ? (
            <DevyImportPanel leagueId={leagueId} />
          ) : activeTab === 'devy_ai' ? (
            <DevyAIPanel leagueId={leagueId} hasAfSub={hasSub} hasPlayerAi={hasPlayerAi} isCommissioner={canEdit} />
          ) : activeTab === 'native_devy' ? (
            <div className="px-6 py-6" data-testid="native-devy-settings">
              <DevySettingsPanel leagueId={leagueId} isCommissioner={canEdit} />
            </div>
          ) : activeTab === 'native_c2c' ? (
            <div className="px-6 py-6" data-testid="native-c2c-settings">
              {canEdit ? (
                <MergedDevyC2CCommissionerSettings leagueId={leagueId} />
              ) : (
                <p className="text-[13px] text-white/55">Only the commissioner can change the C2C settings.</p>
              )}
            </div>
          ) : activeTab === 'c2c_format' ? (
            <C2CFormatPanel config={c2cConfig} leagueId={leagueId} canEdit={canEdit} onSaved={setC2cConfig} />
          ) : activeTab === 'c2c_rosters' ? (
            <C2CRostersPanel config={c2cConfig} leagueId={leagueId} canEdit={canEdit} onSaved={setC2cConfig} />
          ) : activeTab === 'c2c_scoring' ? (
            <C2CScoringPanel config={c2cConfig} leagueId={leagueId} canEdit={canEdit} onSaved={setC2cConfig} />
          ) : activeTab === 'c2c_taxi' ? (
            <C2CTaxiPanel config={c2cConfig} leagueId={leagueId} canEdit={canEdit} onSaved={setC2cConfig} />
          ) : activeTab === 'c2c_devy' ? (
            <C2CDevyPanel config={c2cConfig} leagueId={leagueId} canEdit={canEdit} onSaved={setC2cConfig} />
          ) : activeTab === 'c2c_drafts' ? (
            <C2CDraftsPanel config={c2cConfig} leagueId={leagueId} canEdit={canEdit} onSaved={setC2cConfig} />
          ) : activeTab === 'c2c_ai' ? (
            <C2CAIPanel leagueId={leagueId} hasAfSub={hasSub} hasPlayerAi={hasPlayerAi} c2cConfig={c2cConfig} isCommissioner={canEdit} />
          ) : (
            <PlaceholderPanel title="Settings" />
          )}
          </div>
        </div>
      </div>
    </div>
    </SubscriptionGateProvider>
  )
}
