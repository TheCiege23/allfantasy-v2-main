'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  DEFAULT_V2_STATE,
  clearPersistedV2State,
  getPersistedV2SavedAt,
  getDefaultBestBallSetup,
  getDefaultKeeperSetup,
  getEffectiveLeagueType,
  defaultKothWizardRules,
  isKingOfTheHillSelected,
  loadPersistedV2State,
  persistV2State,
  type CreateLeagueV2State,
} from '@/lib/create-league-v2/state'
import { analyzeCreateLeagueCompletion } from '@/lib/create-league-v2/form-completion'
import { readDeviceTimezone } from '@/lib/create-league-v2/device-timezone'
import { submitCreateLeagueV2, type CreateLeagueFieldErrors } from '@/lib/create-league-v2/submit'
import { stepForServerFieldErrors } from '@/lib/create-league-v2/serverFieldErrors'
import { CreateLeagueWizard, freshCreateLeagueState, type ImportedLeagueSummary } from '@/components/create-league-v2/CreateLeagueWizard'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import { setClientLeagueCreateOptionsCatalog } from '@/lib/create-league-v2/options-catalog-client'
import type { LeagueCreateOptionsCatalog } from '@/lib/league-creation/options-catalog-seed-data'
import { getDefaultScoringPresetId, resolveScoringPresetId } from '@/lib/league-creation-preset/scoring-presets'
import { getSurvivorTribeOptions } from '@/lib/create-league-v2/rules-engine'
import { CREATE_LEAGUE } from '@/lib/analytics/eventNames'
import { sendProductAnalyticsBeacon } from '@/lib/analytics/client'
import { applyRequestedFormat, type RequestableFormat } from '@/lib/create-league-v2/requestedFormat'
import { QuickCreate, isQuickCreateStep, type QuickCreateStep, type QuickHandoff } from '@/components/create-league-v2/QuickCreate'

type FullWizardStep = 'sport' | 'basics' | 'draft' | 'review'

interface CreateLeagueV2ClientProps {
  allowSurvivorCreation?: boolean
  userId: string
  /** Opened from the demo league: offer "Create a test league" pre-selected. */
  fromDemo?: boolean
  /** `?type=<format>` (from a format demo): start the wizard on that format. */
  requestedFormat?: RequestableFormat
  /** A rule template's settings (lib/rule-templates) to start from. Nothing of its source league carries over. */
  importTemplate?: CreateLeagueV2State
  importedLeagues?: ImportedLeagueSummary[]
  /** `?flow=wizard`: open the full wizard rather than the three questions. */
  startInWizard?: boolean
}

function normalizeInitialState(state: CreateLeagueV2State): CreateLeagueV2State {
  const leagueType = getEffectiveLeagueType(state) ?? 'redraft'
  const scoringPresetId =
    state.scoringPresetId ||
    getDefaultScoringPresetId({
      leagueType,
      sport: state.sport,
      idpSelected: state.idpSelected,
    })

  return {
    ...state,
    leagueType,
    // A draft saved before King of the Hill existed has no crown rules: it is not a King of the Hill league.
    kingOfTheHill: isKingOfTheHillSelected(state) ? { ...defaultKothWizardRules(state.sport), ...state.kingOfTheHill } : null,
    scoringPresetId: resolveScoringPresetId(scoringPresetId, {
      leagueType,
      sport: state.sport,
      idpSelected: state.idpSelected,
    }),
    keeper: { ...getDefaultKeeperSetup(), ...(state.keeper ?? {}) },
    bestBall: { ...getDefaultBestBallSetup(state.sport), ...(state.bestBall ?? {}) },
    advancedSetup: state.advancedSetup ?? {},
    privacy: state.privacy ?? 'private',
    draftDate: state.draftDate ?? '',
    draftTime: state.draftTime ?? '',
    draftScheduleLater: state.draftScheduleLater === true,
    tePremiumPoints: typeof state.tePremiumPoints === 'number' ? state.tePremiumPoints : null,
    survivorTribeCount: leagueType === 'survivor' && !getSurvivorTribeOptions(state.teamCount).includes(state.survivorTribeCount)
      ? (getSurvivorTribeOptions(state.teamCount)[0] ?? 2) : state.survivorTribeCount,
    survivorCommissionerParticipationMode: state.survivorCommissionerParticipationMode === 'non_participating_host'
      ? 'non_participating_host' : 'participating_player',
  }
}

export function CreateLeagueV2Client({ userId: _userId, importTemplate, importedLeagues, fromDemo, requestedFormat, startInWizard, allowSurvivorCreation }: CreateLeagueV2ClientProps) {
  const { t } = useLanguage()
  const router = useRouter()
  // A rule template carries its own format; a fresh create starts on the sport's default format
  // (Survivor for the default NFL). A form restored from
  // this device's saved draft (below, localStorage) keeps whatever the manager had chosen.
  const [state, setState] = useState<CreateLeagueV2State>(() => {
    const start = importTemplate ?? freshCreateLeagueState(DEFAULT_V2_STATE)
    return normalizeInitialState(!importTemplate && requestedFormat ? applyRequestedFormat(start, requestedFormat) : start)
  })
  const [testLeague, setTestLeague] = useState(fromDemo === true)
  const [hydrated, setHydrated] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  /*
   * One create per tap. `submitting` used to drop back to false in a `finally` straight after the
   * (not awaited) router.push, so Create was live again while the new league's page loaded and a
   * second tap made a second league. Now success keeps the lock until the page has moved; only a
   * failure releases it. A ref, not state, so two taps inside one render cannot both get through.
   */
  const submitLock = useRef(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<CreateLeagueFieldErrors | null>(null)
  /** When a saved draft was restored on arrival (ms), for the "we kept your progress" notice. */
  const [restoredAt, setRestoredAt] = useState<number | null>(null)
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null)
  /*
   * Which flow is on screen. Most people get the three-question flow (QuickCreate). The full wizard
   * opens for a rule template, a `?type=` format link, a saved draft being resumed, a specialty format,
   * "Set everything up now", or a rule only the wizard's steps can fix.
   */
  const [mode, setMode] = useState<'quick' | 'wizard'>(importTemplate || requestedFormat || startInWizard ? 'wizard' : 'quick')
  const [wizardStep, setWizardStep] = useState<FullWizardStep>('sport')
  const [wizardNotice, setWizardNotice] = useState<string | null>(null)
  /** Bumped to reopen the wizard on a step after a refused create, even when that step is where it opened. */
  const [wizardMount, setWizardMount] = useState(0)
  /*
   * The three questions are not a one-way door. A template has no questions to return to; everything
   * else can go back: wizard Back on its first step, Start over, or the phone's back gesture after a
   * hand-off. `quickStep` is the screen they return to.
   */
  const quickAllowed = !importTemplate
  const [quickStep, setQuickStep] = useState<QuickCreateStep>('start')
  const openWizard = useCallback((step: FullWizardStep, from?: QuickHandoff) => {
    setWizardStep(step)
    setWizardNotice(from?.notice ?? null)
    if (from) {
      setQuickStep(from.step)
      // Its own history entry: the back gesture returns to the question it came from.
      window.history.pushState({ ...window.history.state, afCreate: 'wizard' }, '')
    }
    setMode('wizard')
  }, [])

  useEffect(() => {
    if (importTemplate) {
      setState(normalizeInitialState(importTemplate))
      setHydrated(true)
      return
    }
    const persisted = loadPersistedV2State()
    if (persisted) {
      // A wizard left half-way on this device reopens where it was: the full wizard, with its notice.
      setMode('wizard')
      // A requested format is applied ON TOP of the restored draft: the manager keeps their
      // name and choices, only the format changes to the one the link asked for.
      setState((current) => {
        const restored = { ...current, ...persisted }
        return normalizeInitialState(requestedFormat ? applyRequestedFormat(restored, requestedFormat) : restored)
      })
      const savedAt = getPersistedV2SavedAt()
      setRestoredAt(savedAt ?? Date.now())
      sendProductAnalyticsBeacon(CREATE_LEAGUE.DRAFT_RESTORED, {
        ageMinutes: savedAt ? Math.round((Date.now() - savedAt) / 60_000) : null,
      })
    } else {
      // A fresh create starts on the device's timezone rather than New York. Read here, after
      // hydration, because the server cannot know it: setting it in the initial state would render
      // a different select on the server and the client. The form is still disabled at this point
      // (it enables after mount), so this cannot overwrite a choice the manager made.
      const deviceTimezone = readDeviceTimezone()
      if (deviceTimezone) {
        setState((current) => (current.timezone === deviceTimezone ? current : { ...current, timezone: deviceTimezone }))
      }
    }
    setHydrated(true)
  }, [importTemplate, requestedFormat])

  useEffect(() => {
    // Only the full wizard saves progress. The three questions take a minute; saving them would reopen
    // a half-answered quick create as the full wizard next time.
    if (!hydrated || mode !== 'wizard') return
    persistV2State(state)
    setLastSavedAt(Date.now())
  }, [hydrated, mode, state])

  const handleStartOver = useCallback(() => {
    clearPersistedV2State()
    setRestoredAt(null)
    setSubmitError(null)
    setFieldErrors(null)
    const fresh = normalizeInitialState(freshCreateLeagueState(DEFAULT_V2_STATE))
    const deviceTimezone = readDeviceTimezone()
    setState(deviceTimezone ? { ...fresh, timezone: deviceTimezone } : fresh)
    // Starting over starts at the beginning: the first question, not the full wizard.
    if (quickAllowed) {
      setWizardNotice(null)
      setQuickStep('start')
      setMode('quick')
    }
  }, [quickAllowed])

  /** Back to the questions. Saved wizard progress goes, or the next visit would reopen the wizard. */
  const returnToQuick = useCallback((step: QuickCreateStep) => {
    clearPersistedV2State()
    setRestoredAt(null)
    setLastSavedAt(null)
    setWizardNotice(null)
    setQuickStep(step)
    setMode('quick')
  }, [])
  const backToQuick = useCallback(() => {
    // Our own entry: step back through history, and the listener below does the switch.
    if (window.history.state?.afCreate === 'wizard') window.history.back()
    else returnToQuick(quickStep)
  }, [quickStep, returnToQuick])
  useEffect(() => {
    if (!quickAllowed || mode !== 'wizard') return
    const onPop = (event: PopStateEvent) => {
      // Leaving /create-league is not "back to the questions", and must not drop saved progress.
      if (!window.location.pathname.startsWith('/create-league')) return
      if (event.state?.afCreate === 'wizard') return
      const step = event.state?.afQuickStep
      returnToQuick(isQuickCreateStep(step) ? step : 'start')
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [mode, quickAllowed, returnToQuick])

  useEffect(() => {
    let active = true

    async function loadCatalog() {
      try {
        const res = await fetch('/api/leagues/create-options', { credentials: 'include' })
        if (!res.ok) return
        const json = (await res.json()) as { catalog?: LeagueCreateOptionsCatalog }
        if (!active || !json.catalog) return

        setClientLeagueCreateOptionsCatalog(json.catalog)
        setState((prev) => {
          const nextTimezone = prev.timezone?.trim() ? prev.timezone : json.catalog?.defaultTimezone ?? prev.timezone
          return nextTimezone === prev.timezone ? prev : { ...prev, timezone: nextTimezone }
        })
      } catch {
        // Local registry fallback keeps the create flow usable when options fail to load.
      }
    }

    void loadCatalog()

    return () => {
      active = false
    }
  }, [])

  const onChange = useCallback((patch: Partial<CreateLeagueV2State>) => {
    setSubmitError(null)
    setFieldErrors(null)
    setState((prev) => ({ ...prev, ...patch }))
  }, [])

  const completionIssues = useMemo(() => analyzeCreateLeagueCompletion(state), [state])

  const handleSubmit = useCallback(async () => {
    if (submitLock.current) return
    submitLock.current = true
    setSubmitting(true)
    setSubmitError(null)
    setFieldErrors(null)
    // Funnel meta is format-level only: no league name, no dates, nothing a person typed.
    const funnelMeta = {
      leagueType: state.leagueType ?? 'redraft',
      sport: state.sport,
      teamCount: state.teamCount,
      draftType: state.draftType,
    }
    // A test league is a tester's throwaway: it must not count in the create-league funnel.
    const isTest = testLeague
    if (!isTest) sendProductAnalyticsBeacon(CREATE_LEAGUE.SUBMIT, funnelMeta)
    try {
      const result = await submitCreateLeagueV2(state, isTest)
      if (!result.ok) {
        setSubmitError(result.error ?? t('createLeague.v2.submitError'))
        if (result.fieldErrors && Object.keys(result.fieldErrors).length > 0) {
          setFieldErrors(result.fieldErrors)
          /*
           * Create runs from Review (or the quick flow's last screen), but a refused field is drawn on
           * Basics or Draft. Open the step that shows it, with the reason on top, rather than leaving
           * the manager on a screen where the field is not. The quick flow keeps a name error: it shows
           * that one itself.
           */
          const target = stepForServerFieldErrors(result.fieldErrors)
          if (target && !(mode === 'quick' && result.fieldErrors.leagueName)) {
            if (mode === 'quick') {
              openWizard(target.step, { step: 'name', notice: target.message })
            } else {
              setWizardNotice(target.message)
              setWizardStep(target.step)
              setWizardMount((n) => n + 1)
            }
          }
        }
        if (!isTest) sendProductAnalyticsBeacon(CREATE_LEAGUE.FAIL_CLIENT, {
          ...funnelMeta,
          fields: Object.keys(result.fieldErrors ?? {}).join(','),
        })
        submitLock.current = false
        setSubmitting(false)
        return
      }
      if (!isTest) sendProductAnalyticsBeacon(CREATE_LEAGUE.SUCCESS_CLIENT, funnelMeta)
      clearPersistedV2State()
      // The league exists: stay "Creating…" until the new page replaces this one.
      router.push(result.redirectTo ?? '/dashboard')
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t('createLeague.v2.submitError'))
      submitLock.current = false
      setSubmitting(false)
    }
  }, [mode, openWizard, router, state, t, testLeague])

  if (mode === 'quick') {
    return (
      <QuickCreate
        allowSurvivorCreation={allowSurvivorCreation}
        state={state}
        onChange={onChange}
        completionIssues={completionIssues}
        submitting={submitting}
        submitError={submitError}
        fieldErrors={fieldErrors}
        onSubmit={handleSubmit}
        onOpenWizard={openWizard}
        initialStep={quickStep}
        importedLeagues={importedLeagues}
        // Testers arriving from the demo still get the test-league switch; everyone else finds it in the full wizard.
        nameExtras={fromDemo ? <div className="mt-5 -mx-4 sm:-mx-6"><TestLeagueToggle checked={testLeague} onChange={setTestLeague} fromDemo /></div> : null}
      />
    )
  }

  return (
    <>
    <TestLeagueToggle checked={testLeague} onChange={setTestLeague} fromDemo={fromDemo === true} />
    <CreateLeagueWizard
      allowSurvivorCreation={allowSurvivorCreation}
      key={`wizard-${wizardStep}-${wizardMount}`}
      initialStep={wizardStep}
      initialNotice={wizardNotice}
      onBackToQuick={quickAllowed ? backToQuick : undefined}
      state={state}
      onChange={onChange}
      completionIssues={completionIssues}
      fieldErrors={fieldErrors}
      submitError={submitError}
      submitting={submitting}
      onSubmit={handleSubmit}
      onCancel={() => router.push('/core')}
      importedLeagues={importedLeagues}
      lastSavedAt={hydrated && !importTemplate ? lastSavedAt : null}
      restoredAt={restoredAt}
      onStartOver={importTemplate ? undefined : handleStartOver}
    />
    </>
  )
}

function TestLeagueToggle({ checked, onChange, fromDemo }: { checked: boolean; onChange: (v: boolean) => void; fromDemo: boolean }) {
  return (
    <div className="bg-[color:var(--surface-app)] text-[color:var(--text-primary)]">
      <section className="mx-auto max-w-7xl px-4 pt-4 sm:px-6 sm:pt-6" aria-label="Test league">
        <label
          data-testid="create-test-league-toggle"
          className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card)] px-4 py-3"
        >
          <input
            type="checkbox"
            className="mt-1 h-5 w-5 shrink-0 accent-[color:var(--color-primary)]"
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
          />
          {/*
            One line until it is switched on. The full explanation filled a phone's first screen and
            pushed every sport card below the fold; it opens when the box is ticked (or from the demo).
          */}
          <span>
            <span className="block text-sm font-bold">Create a test league</span>
            {checked || fromDemo ? (
              <span className="mt-1 block text-sm leading-6 text-[color:var(--text-secondary)]" data-testid="create-test-league-details">
                Every empty team gets a placeholder Chimmy manager, so you can run the whole flow — draft, lineups,
                trades, scoring — on your own. Test leagues send no invites and don&apos;t count as real leagues.
                {fromDemo ? ' Pre-selected because you came from the demo league.' : ''}
              </span>
            ) : (
              <span className="mt-0.5 block text-xs leading-5 text-[color:var(--text-secondary)]">Chimmy runs the empty teams. No invites sent.</span>
            )}
          </span>
        </label>
      </section>
    </div>
  )
}
