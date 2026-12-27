'use client'

/**
 * The create flow most people take: "What do you want to do?", then sport → format → name → Create.
 *
 * Approved mockup: artifacts/simplify-phase2 (owner, 2026-12-03). Three decisions from that review:
 *   1. Classic formats first; specialty formats under them on the same screen, then the formats made
 *      elsewhere (lib/create-league-v2/format-links.ts).
 *   2. A format that cannot fit this season is greyed out with when it is back, here, before it is
 *      picked — not refused at the end (`getFormatSeasonAvailability`).
 *   3. Late in a season new leagues start the next one (lib/season-week/leagueCreationSeason.ts).
 *
 * ⚠ ONE RULEBOOK. Every state change here is the wizard's own (`nextStateForSport`,
 * `nextStateForLeagueType`), and Create runs the same `analyzeCreateLeagueCompletion` the wizard and
 * the server do. Anything this short path cannot fix (a specialty format's cast or tribes, a rule that
 * refuses the defaults) opens the full wizard on the step that can — it never submits around a rule.
 *
 * Specialty formats go straight to the full wizard after they are picked: Survivor, Guilly and the
 * rest have real choices (cast size, tribes, chop schedule) that defaults should not make silently.
 */
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, Hash, Plus, Repeat2, X } from 'lucide-react'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import { sendProductAnalyticsBeacon } from '@/lib/analytics/client'
import { CREATE_LEAGUE } from '@/lib/analytics/eventNames'
import { SUPPORTED_SPORTS, type CreateLeagueV2State, type SupportedSport } from '@/lib/create-league-v2/state'
import { getFormatSeasonAvailability, isSportAllowedForType, type FormatSeasonAvailability } from '@/lib/create-league-v2/rules-engine'
import { getClientLeagueCreateOptionsCatalog } from '@/lib/create-league-v2/options-catalog-client'
import { IMPORT_LEAGUE_PROVIDERS } from '@/lib/create-league-v2/simple-create'
import { getImportProviderSupportedSports } from '@/lib/league-import/provider-ui-config'
import { placeIssue } from '@/lib/create-league-v2/step-validation'
import { listScoringPresetOptions } from '@/lib/league-creation-preset/scoring-presets'
import { makeNativeLeagueHref } from '@/lib/league/makeNativeLeague'
import { BestBallRulesSummary } from '@/components/create-league-v2/BestBallSetupPanel'
import { fillCopy, quickCreateCopy } from '@/lib/i18n/quick-create-copy'
import { FORMAT_LINKS, comingSoonLabel, formatLinkCopy } from '@/lib/create-league-v2/format-links'
import type { LeagueTypeId } from '@/lib/league-creation-wizard/types'
import {
  nextStateForIdp,
  nextStateForKingOfTheHill,
  nextStateForLeagueType,
  nextStateForSport,
  stepForIssue,
  type ImportedLeagueSummary,
} from '@/components/create-league-v2/CreateLeagueWizard'

export type QuickCreateStep = 'start' | 'bring' | 'sport' | 'format' | 'name'
const QUICK_CREATE_STEPS: readonly QuickCreateStep[] = ['start', 'bring', 'sport', 'format', 'name']
export function isQuickCreateStep(value: unknown): value is QuickCreateStep {
  return typeof value === 'string' && (QUICK_CREATE_STEPS as readonly string[]).includes(value)
}
/** Which screen handed over to the full wizard, so Back can return to it, and why (shown on the step). */
export type QuickHandoff = { step: QuickCreateStep; notice?: string }
type FullWizardStep = 'sport' | 'basics' | 'draft' | 'review'

const CLASSICS = ['redraft', 'dynasty', 'keeper', 'best_ball'] as const
/** Specialty order, same as the wizard's Basics step: the elimination and social formats lead. */
const SPECIALTY_ORDER: readonly string[] = ['survivor', 'pirate', 'guillotine', 'survivor_guillotine', 'king_of_the_hill', 'big_brother', 'zombie', 'salary_cap', 'devy', 'c2c', 'idp']
const SPORT_ICON: Record<string, string> = { NFL: '🏈', NBA: '🏀', NHL: '🏒', MLB: '⚾', NCAAF: '🏟️', NCAAB: '🎓', SOCCER: '⚽' }
/** Seasons that span two calendar years read "2026-27". */
const SPLIT_YEAR = new Set(['NBA', 'NHL', 'NCAAB', 'NCAABB', 'SOCCER'])

type Props = {
  state: CreateLeagueV2State
  onChange: (patch: Partial<CreateLeagueV2State>) => void
  completionIssues: { code: string; message: string }[]
  submitting: boolean
  submitError: string | null
  fieldErrors: Partial<Record<string, string>> | null
  onSubmit: () => void
  /** Hand over to the full wizard on `step`, keeping everything chosen so far. */
  onOpenWizard: (step: FullWizardStep, from?: QuickHandoff) => void
  importedLeagues?: ImportedLeagueSummary[]
  /** Rendered under Create (the test-league switch when arriving from the demo). */
  nameExtras?: React.ReactNode
  initialStep?: QuickCreateStep
  allowSurvivorCreation?: boolean
}

function seasonLabel(sport: string, season: number): string {
  return SPLIT_YEAR.has(sport) ? `${season}-${String((season + 1) % 100).padStart(2, '0')}` : String(season)
}

function dayLabel(day: string, language: string): string {
  return new Intl.DateTimeFormat(language === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${day}T12:00:00Z`))
}

export function QuickCreate(props: Props) {
  const { state, onChange } = props
  const { t, language } = useLanguage()
  const copy = quickCreateCopy(language)
  const [step, setStep] = useState<QuickCreateStep>(props.initialStep ?? 'start')
  const [nameAttempted, setNameAttempted] = useState(false)
  const nameRef = useRef<HTMLInputElement | null>(null)
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const firstStep = useRef(true)

  useEffect(() => {
    sendProductAnalyticsBeacon(CREATE_LEAGUE.STEP_ENTER, { flow: 'quick', step })
    // Move focus with the step so a screen reader (and a phone's scroll position) follows it.
    if (firstStep.current) {
      firstStep.current = false
      return
    }
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 })
    if (step === 'name') nameRef.current?.focus({ preventScroll: true })
    else headingRef.current?.focus({ preventScroll: true })
  }, [step])

  /*
   * Each screen is its own history entry, so the phone's back gesture and the browser's Back step back
   * one screen instead of leaving /create-league and dropping the sport, format and name. The on-screen
   * Back uses the same entry when it is ours, so the two never disagree. The router's own state is kept.
   */
  const go = (next: QuickCreateStep) => {
    setStep(next)
    window.history.pushState({ ...window.history.state, afQuickStep: next }, '')
  }
  const goBack = (to: QuickCreateStep) => {
    if (window.history.state?.afQuickStep === step) window.history.back()
    else setStep(to)
  }
  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      // Leaving the page entirely, or the wizard's own entry: not ours to answer.
      if (!window.location.pathname.startsWith('/create-league')) return
      if (event.state?.afCreate === 'wizard') return
      const next = event.state?.afQuickStep
      setStep(isQuickCreateStep(next) ? next : 'start')
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const catalog = getClientLeagueCreateOptionsCatalog()
  const concepts = props.allowSurvivorCreation === false
    ? catalog.concepts.filter(concept => concept.id !== 'survivor' && concept.id !== 'survivor_guillotine')
    : catalog.concepts
  const sport = state.sport as SupportedSport
  const sportName = copy.sport.names[sport] ?? sport

  const formatTitle = (id: string) => {
    const key = `createLeague.g30.leagueType.${id}`
    const translated = t(key)
    // '' is the dictionary still loading (LanguageProviderClient): fall through, not an empty row.
    if (translated !== key && translated !== '') return translated
    return id === 'idp' ? 'IDP' : catalog.concepts.find((c) => c.id === id)?.title ?? id.replaceAll('_', ' ')
  }
  const formatHint = (id: string) => {
    const key = `createLeague.g30.leagueType.${id}.hint`
    const translated = t(key)
    // '' is the dictionary still loading (LanguageProviderClient): fall through, not an empty row.
    if (translated !== key && translated !== '') return translated
    return catalog.concepts.find((c) => c.id === id)?.subtitle ?? ''
  }

  const allowed = (id: string) => id === 'idp'
    ? catalog.concepts.some((c) => c.id === 'idp') && (sport === 'NFL' || sport === 'NCAAF')
    : catalog.concepts.some((c) => c.id === id) && isSportAllowedForType(sport, id as LeagueTypeId)

  const classics = CLASSICS.filter(allowed)
  const specialties = concepts
    .map((c) => c.id)
    .concat(['idp'])
    .filter((id, i, all) => all.indexOf(id) === i && !(CLASSICS as readonly string[]).includes(id) && id !== 'tournament' && allowed(id))
    .sort((a, b) => rank(a) - rank(b))
  const availability = new Map<string, FormatSeasonAvailability>(
    specialties.map((id) => [id, id === 'idp' || id === 'king_of_the_hill' ? { available: true } : getFormatSeasonAvailability(sport, id as LeagueTypeId)]),
  )
  const open = specialties.filter((id) => availability.get(id)?.available !== false)
  const later = specialties.filter((id) => availability.get(id)?.available === false)

  const backLabel = (a: FormatSeasonAvailability) => a.available ? '' : a.backOn
    ? fillCopy(copy.backOn, { date: dayLabel(a.backOn, language) })
    : fillCopy(copy.backFor, { season: seasonLabel(sport, a.backForSeason) })

  const pickSport = (next: SupportedSport) => {
    // A new sport starts its format fresh: the format question comes next.
    onChange({ ...nextStateForSport({ ...state, leagueTypeTouched: false }, next), leagueTypeTouched: false })
    go('format')
  }

  /** The date is set after the league fills, on the league itself (decision 2026-12-03). */
  const draftLater: Partial<CreateLeagueV2State> = { draftScheduleLater: true, draftDate: '', draftTime: '' }

  const pickClassic = (id: (typeof CLASSICS)[number]) => {
    onChange({ ...nextStateForLeagueType({ ...state, idpSelected: false }, id), idpSelected: false, leagueTypeTouched: true, ...draftLater })
    go('name')
  }

  const pickSpecialty = (id: string) => {
    // King of the Hill is a crown on Redraft or Keeper; the wizard's Basics step shows its rules.
    const patch = id === 'idp'
      ? nextStateForIdp(state)
      : id === 'king_of_the_hill'
        ? nextStateForKingOfTheHill({ ...state, idpSelected: false })
        : { ...nextStateForLeagueType({ ...state, idpSelected: false }, id as LeagueTypeId), idpSelected: false }
    onChange({ ...patch, leagueTypeTouched: true })
    props.onOpenWizard('basics', { step: 'format' })
  }

  const placed = props.completionIssues.map((issue) => placeIssue(issue, state))
  const nameIssue = placed.find((issue) => issue.field === 'leagueName')
  const serverNameError = props.fieldErrors?.leagueName ?? props.fieldErrors?.name ?? null
  // Not while the box is still empty and untried: a blank form does not open in red.
  const showNameError = Boolean(nameIssue) && (nameAttempted || (state.nameTouched && state.name.trim().length > 0))
  const nameError = showNameError ? nameIssue!.message : serverNameError

  const create = () => {
    setNameAttempted(true)
    if (nameIssue) {
      nameRef.current?.focus()
      return
    }
    // Anything else is something these three screens cannot change: show it where it can be fixed.
    const other = props.completionIssues[0]
    if (other) {
      // Say why: the wizard opens on that step with the problem already marked.
      props.onOpenWizard(stepForIssue(other.code), { step: 'name', notice: fillCopy(copy.name.handoff, { issue: other.message }) })
      return
    }
    props.onSubmit()
  }

  const scoringLabel = listScoringPresetOptions({ sport: state.sport, leagueType: state.leagueType ?? 'redraft', idpSelected: state.idpSelected })
    .find((o) => o.id === state.scoringPresetId)?.label
  const draftWord = copy.draftTypes[state.draftType]
  const defaults = fillCopy(draftWord ? copy.name.defaults : copy.name.defaultsNoDraft, {
    teams: state.teamCount,
    scoring: scoringLabel ?? '',
    draft: draftWord ?? '',
  })

  const classicName = (CLASSICS as readonly string[]).includes(state.leagueType ?? '')
    ? copy.format.classics[state.leagueType as (typeof CLASSICS)[number]][0]
    : formatTitle(state.leagueType ?? 'redraft')

  return (
    <div className="min-h-[70vh] bg-[color:var(--surface-app)] text-[color:var(--text-primary)]" data-testid="quick-create" data-step={step}>
      <div className="mx-auto w-full max-w-xl px-4 pb-14 pt-6 sm:px-6 sm:pt-10">
        {step === 'start' ? (
          <Screen headingRef={headingRef} closeLabel={copy.close} title={copy.start.title} sub={copy.start.sub}>
            <div className="flex flex-col gap-2.5">
              <RowLink href="/join" icon={<Hash className="h-5 w-5" />} title={copy.start.join[0]} hint={copy.start.join[1]} testId="quick-create-join" />
              <Row onClick={() => go('bring')} icon={<Repeat2 className="h-5 w-5" />} title={copy.start.bring[0]} hint={copy.start.bring[1]} testId="quick-create-bring" />
              <Row onClick={() => go('sport')} icon={<Plus className="h-5 w-5" />} title={copy.start.create[0]} hint={copy.start.create[1]} primary testId="quick-create-new" />
            </div>
          </Screen>
        ) : null}

        {step === 'bring' ? (
          <Screen headingRef={headingRef} closeLabel={copy.close} title={copy.start.bring[0]} sub={copy.start.bring[1]} back={{ label: copy.back, onClick: () => goBack('start') }}>
            <div className="flex flex-col gap-2.5">
              {IMPORT_LEAGUE_PROVIDERS.filter((p) => p.state === 'available' && p.route).map((p) => (
                <RowLink
                  key={p.id}
                  href={p.route!}
                  title={p.label}
                  hint={p.id === 'manual' ? '' : getImportProviderSupportedSports(p.id).map((s) => copy.sport.names[s] ?? s).join(', ')}
                  testId={`quick-create-import-${p.id}`}
                />
              ))}
            </div>
            {props.importedLeagues && props.importedLeagues.length > 0 ? (
              <div className="mt-6" data-testid="quick-create-imported">
                <p className="mb-2 text-xs font-black uppercase tracking-[0.14em] text-[color:var(--text-tertiary)]">
                  {language === 'es' ? 'Ya importadas: muévelas a AllFantasy' : 'Already imported: move them onto AllFantasy'}
                </p>
                <div className="flex flex-col gap-2.5">
                  {props.importedLeagues.map((league) => (
                    <RowLink key={league.id} href={makeNativeLeagueHref(league.id)} title={league.name || (language === 'es' ? 'Liga importada' : 'Imported league')} hint={league.sport} />
                  ))}
                </div>
              </div>
            ) : null}
          </Screen>
        ) : null}

        {step === 'sport' ? (
          <Screen headingRef={headingRef} closeLabel={copy.close} title={copy.sport.title} sub={copy.sport.sub} back={{ label: copy.back, onClick: () => goBack('start') }} dots={1} progressLabel={fillCopy(copy.progress, { n: 1 })}>
            <div className="grid grid-cols-2 gap-2.5">
              {SUPPORTED_SPORTS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => pickSport(s)}
                  data-testid={`quick-create-sport-${s}`}
                  className="flex min-h-[6.5rem] touch-manipulation flex-col items-start rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card)] p-4 text-left transition hover:border-violet-500 active:scale-[0.98] active:bg-[color:var(--surface-card-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500"
                >
                  <span aria-hidden="true" className="mb-2 text-2xl leading-none">{SPORT_ICON[s]}</span>
                  <span className="text-base font-bold leading-tight">{copy.sport.names[s] ?? s}</span>
                  <span className="mt-0.5 text-xs text-[color:var(--text-secondary)]">{copy.sport.hints[s] ?? ''}</span>
                </button>
              ))}
            </div>
          </Screen>
        ) : null}

        {step === 'format' ? (
          <Screen headingRef={headingRef} closeLabel={copy.close} title={copy.format.title} sub={copy.format.sub} back={{ label: sportName, onClick: () => goBack('sport') }} dots={2} progressLabel={fillCopy(copy.progress, { n: 2 })}>
            <div className="flex flex-col gap-2.5">
              {classics.map((id) => (
                <Row key={id} onClick={() => pickClassic(id)} title={copy.format.classics[id][0]} hint={copy.format.classics[id][1]} testId={`quick-create-format-${id}`} />
              ))}
            </div>
            {/* Specialty formats sit on this screen, open (owner, 2026-12-20): behind a "Try something
                different" row, managers did not know they existed. Tournament follows as a link: it is
                made on its own screen, not by this form (lib/create-league-v2/format-links.ts). */}
            <div className="mt-6" data-testid="quick-create-specialty">
              <p className="text-xs font-black uppercase tracking-[0.14em] text-[color:var(--text-tertiary)]">{copy.more.title}</p>
              <p className="mb-2.5 mt-1 text-sm text-[color:var(--text-secondary)]">{copy.more.sub}</p>
              <div className="flex flex-col gap-2.5">
                {open.map((id) => (
                  <Row key={id} onClick={() => pickSpecialty(id)} title={formatTitle(id)} hint={formatHint(id)} testId={`quick-create-format-${id}`} />
                ))}
                {FORMAT_LINKS.map((link) => {
                  const text = formatLinkCopy(link, language)
                  return (
                    <RowLink
                      key={link.id}
                      href={link.href}
                      title={text.title}
                      hint={text.hint}
                      badge={link.comingSoon ? comingSoonLabel(language) : undefined}
                      testId={`quick-create-link-${link.id}`}
                    />
                  )
                })}
              </div>
              {later.length > 0 ? (
                <div className="mt-5" data-testid="quick-create-later">
                  <p className="mb-2 text-xs font-black uppercase tracking-[0.14em] text-[color:var(--text-tertiary)]">{copy.more.laterLabel}</p>
                  <div className="flex flex-col gap-2.5">
                    {later.map((id) => (
                      // Reachable and read aloud with the season it is back for; dimmed by a dashed edge, not by
                      // opacity, which took the hint text below readable contrast.
                      <button
                        key={id}
                        type="button"
                        aria-disabled="true"
                        aria-describedby={`quick-create-back-${id}`}
                        onClick={(event) => event.preventDefault()}
                        data-testid={`quick-create-format-${id}`}
                        className="flex w-full cursor-not-allowed items-center gap-3 rounded-2xl border border-dashed border-[color:var(--border-subtle)] bg-transparent px-4 py-3.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500"
                      >
                        <span className="min-w-0">
                          <span className="block font-bold text-[color:var(--text-secondary)]">{formatTitle(id)}</span>
                          <span className="block text-sm text-[color:var(--text-secondary)]">{formatHint(id)}</span>
                        </span>
                        <span id={`quick-create-back-${id}`} className="ml-auto shrink-0 rounded-full bg-[color:var(--surface-card-soft)] px-2.5 py-1 text-xs font-bold text-[color:var(--text-secondary)]" data-testid={`quick-create-back-${id}`}>
                          {backLabel(availability.get(id)!)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </Screen>
        ) : null}

        {step === 'name' ? (
          <Screen headingRef={headingRef} closeLabel={copy.close} title={copy.name.title} sub={copy.name.sub} back={{ label: classicName, onClick: () => goBack('format') }} dots={3} progressLabel={fillCopy(copy.progress, { n: 3 })}>
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault()
                create()
              }}
            >
              <label className="mb-4 flex flex-col gap-1.5 text-sm font-bold">
                {copy.name.label}
                <input
                  ref={nameRef}
                  value={state.name}
                  onChange={(event) => onChange({ name: event.target.value, nameTouched: true })}
                  placeholder={copy.name.placeholder}
                  maxLength={100}
                  autoComplete="off"
                  autoCapitalize="words"
                  enterKeyHint="go"
                  aria-invalid={nameError ? 'true' : undefined}
                  aria-describedby={nameError ? 'quick-create-name-error' : undefined}
                  data-testid="quick-create-name"
                  className="min-h-[3.25rem] rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] px-4 text-base font-medium text-[color:var(--text-primary)] outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/40 sm:text-lg"
                />
                {nameError ? (
                  <span id="quick-create-name-error" role="alert" className="text-sm font-semibold text-rose-600 dark:text-rose-300" data-testid="quick-create-name-error">
                    {nameError}
                  </span>
                ) : null}
              </label>
              <div className="mb-5 rounded-xl bg-[color:var(--surface-card-soft)] px-4 py-3 text-sm leading-6" data-testid="quick-create-defaults">
                <span className="mb-0.5 block text-xs font-black uppercase tracking-[0.12em] text-[color:var(--text-tertiary)]">{copy.name.defaultsLabel}</span>
                {defaults}
              </div>
              {/* Best Ball decides how the league competes. Say it before Create, as the full wizard's Review does. */}
              {state.leagueType === 'best_ball' && !state.idpSelected ? (
                <div className="mb-5 space-y-2" data-testid="quick-create-best-ball-rules">
                  <BestBallRulesSummary state={state} />
                  <button type="button" onClick={() => props.onOpenWizard('draft')} className="min-h-11 text-sm font-semibold text-violet-700 underline underline-offset-4 dark:text-violet-200" data-testid="quick-create-best-ball-adjust">
                    {language === 'es' ? 'Cambiar las reglas de Best Ball' : 'Change the Best Ball rules'}
                  </button>
                </div>
              ) : null}
              {props.submitError ? (
                <p role="alert" className="mb-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm font-semibold" data-testid="quick-create-submit-error">
                  {props.submitError}
                </p>
              ) : null}
              <button
                type="submit"
                disabled={props.submitting}
                data-testid="quick-create-submit"
                className="min-h-[3.25rem] w-full touch-manipulation rounded-xl bg-violet-600 px-5 text-base font-bold text-white transition hover:bg-violet-700 active:bg-violet-800 disabled:opacity-60"
              >
                {props.submitting ? copy.name.creating : copy.name.create}
              </button>
              <p className="mt-3 text-center text-sm text-[color:var(--text-secondary)]">{copy.name.changeLater}</p>
              <p className="mt-1 text-center">
                <button type="button" onClick={() => props.onOpenWizard('basics', { step: 'name' })} className="min-h-11 text-sm font-semibold text-violet-700 underline underline-offset-4 dark:text-violet-200" data-testid="quick-create-all-settings">
                  {copy.name.allSettings}
                </button>
              </p>
              {props.nameExtras}
            </form>
          </Screen>
        ) : null}
      </div>
    </div>
  )
}

function rank(id: string): number {
  const index = SPECIALTY_ORDER.indexOf(id)
  return index === -1 ? SPECIALTY_ORDER.length : index
}

function Screen({
  title,
  sub,
  back,
  dots,
  headingRef,
  closeLabel,
  progressLabel,
  children,
}: {
  title: string
  sub: string
  back?: { label: string; onClick: () => void }
  /**
   * /create-league hides the app's header and bottom tabs (app/create-league/layout.tsx), so without
   * this the only way out of the first screen was the browser's Back — which the installed app and a
   * home-screen web app do not have. Same place the full wizard's Cancel goes.
   */
  closeLabel: string
  dots?: number
  /** The dots read aloud: "Question 2 of 3". */
  progressLabel?: string
  headingRef: React.RefObject<HTMLHeadingElement | null>
  children: React.ReactNode
}) {
  return (
    <section>
      <div className="mb-4 flex min-h-11 items-center justify-between">
        {back ? (
          <button type="button" onClick={back.onClick} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[color:var(--text-secondary)]" data-testid="quick-create-back">
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            {back.label}
          </button>
        ) : <span />}
        <span className="flex items-center gap-3">
          {dots ? (
            <span className="flex gap-1.5" role="img" aria-label={progressLabel} data-testid="quick-create-dots">
              {[1, 2, 3].map((n) => (
                <i key={n} className={`block h-1.5 w-6 rounded-full ${n <= dots ? 'bg-violet-600' : 'bg-[color:var(--border-subtle)]'}`} />
              ))}
            </span>
          ) : null}
          <Link
            href="/core"
            aria-label={closeLabel}
            title={closeLabel}
            className="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-full text-[color:var(--text-secondary)] transition hover:bg-[color:var(--surface-card-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 active:bg-[color:var(--surface-card-soft)]"
            data-testid="quick-create-close"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </Link>
        </span>
      </div>
      <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-black leading-tight tracking-tight outline-none sm:text-3xl">{title}</h1>
      <p className="mb-6 mt-1.5 text-[15px] leading-6 text-[color:var(--text-secondary)]">{sub}</p>
      {children}
    </section>
  )
}

const rowClass = (primary?: boolean) =>
  `flex w-full touch-manipulation items-center gap-3.5 rounded-2xl border bg-[color:var(--surface-card)] px-4 py-3.5 text-left transition hover:border-violet-500 active:scale-[0.99] active:bg-[color:var(--surface-card-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 ${
    primary ? 'border-violet-500 ring-1 ring-inset ring-violet-500' : 'border-[color:var(--border-subtle)]'
  }`

function RowBody({ icon, title, hint, badge }: { icon?: React.ReactNode; title: string; hint: string; badge?: string }) {
  return (
    <>
      {icon ? (
        <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-600/10 text-violet-700 dark:text-violet-200">{icon}</span>
      ) : null}
      <span className="min-w-0">
        <span className="block text-base font-bold">{title}</span>
        {hint ? <span className="mt-0.5 block text-sm leading-5 text-[color:var(--text-secondary)]">{hint}</span> : null}
        {/* Under the text, not beside it: beside, it squeezed the hint to a word a line on a 280px cover screen. */}
        {badge ? (
          <span className="mt-1.5 inline-block rounded-full bg-[color:var(--surface-card-soft)] px-2.5 py-1 text-xs font-bold text-[color:var(--text-secondary)]">{badge}</span>
        ) : null}
      </span>
      <ChevronRight aria-hidden="true" className="ml-auto h-5 w-5 shrink-0 text-[color:var(--text-tertiary)]" />
    </>
  )
}

function Row({ onClick, primary, testId, ...body }: { onClick: () => void; primary?: boolean; testId?: string; icon?: React.ReactNode; title: string; hint: string }) {
  return (
    <button type="button" onClick={onClick} className={rowClass(primary)} data-testid={testId}>
      <RowBody {...body} />
    </button>
  )
}

function RowLink({ href, testId, ...body }: { href: string; testId?: string; icon?: React.ReactNode; title: string; hint: string; badge?: string }) {
  return (
    <Link href={href} className={rowClass()} data-testid={testId}>
      <RowBody {...body} />
    </Link>
  )
}
