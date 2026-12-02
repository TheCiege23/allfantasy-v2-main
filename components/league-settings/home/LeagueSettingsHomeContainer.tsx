'use client'

import dynamic from 'next/dynamic'
import { useCallback, useMemo } from 'react'
import type { SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import type { SettingsSubPageId } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { useLeagueSettingsHomeSections } from './useLeagueSettingsHomeSections'
import { getGuillotineSportConfig } from '@/lib/guillotine/sportConfig'
import { LeagueSettingsHome, type SettingsSubPageRender } from './LeagueSettingsHome'
import { PlayerCsvDownload } from '@/components/league-export/PlayerCsvDownload'
import { GuillotineRulesPage } from './GuillotineRulesPage'
import { PirateRulesEditor } from './PirateRulesEditor'
import { SUB_PAGE_TITLES } from './LeagueSettingsSubPageTitles'
import { CommissionerCenter } from './CommissionerCenter'
import { SettingsLockPanel } from './SettingsLockPanel'
import { ScoreAdjustmentsWithCorrections } from './StatCorrectionsCard'
import { SurvivorTribesPanel } from '@/app/league/[leagueId]/components/settings/survivor/SurvivorTribesPanel'
import { nativeLeaguePhase } from '@/lib/league/nativeLeagueNavigation'
import { buildSetupDecisions } from '@/lib/league-settings-home/setupDecisions'
import { SetupDecisionsCard } from './SetupDecisionsCard'
import { buildRedraftSettingsView } from '@/lib/league-media/redraftSettings'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { isLeagueEligibleForDispersalDraft } from '@/lib/league/dispersal-draft-eligibility'

// The editors carry most of the old settings tree; load them only when a row is opened.
const LeagueSettingsSubPageBody = dynamic(() => import('./LeagueSettingsSubPageBody'), {
  ssr: false,
  loading: () => <p className="lsh-help">Loading…</p>,
})

/**
 * The League Settings page for a real league: reads the current values from the existing GET
 * endpoints, builds the list, and opens the existing editors as sub-pages. Saving is never done
 * here — each editor keeps the save route it already had.
 */
export function LeagueSettingsHomeContainer({
  ctx,
  onExit,
  initialSubPage = null,
  onSubPageReturn,
  exitTo = 'home',
}: {
  ctx: SubPanelContext
  onExit?: () => void
  /** Where onExit lands — the Settings tab's hub or the league home — so the back button says so. */
  exitTo?: 'home' | 'settings'
  /** Opens straight into this sub-page (an old settings link routed here); members get the list. */
  initialSubPage?: SettingsSubPageId | null
  /**
   * Called after a sub-page closes. The league Settings hub opens this container straight onto one
   * editor and passes this to return there, rather than leaving the manager on this list.
   */
  onSubPageReturn?: () => void
}) {
  const league = ctx.league
  const leagueId = league.id
  const { sections, effectiveLeague, hasAfCommissionerSub, setGuillotineState, setPirateRules, reload } = useLeagueSettingsHomeSections(ctx)

  const subCtx = useMemo(() => ({ ...ctx, league: effectiveLeague, hasAfCommissionerSub }), [ctx, effectiveLeague, hasAfCommissionerSub])

  const renderSubPage = useCallback(
    (id: SettingsSubPageId): SettingsSubPageRender | null => {
      if (!ctx.isCommissioner && id !== 'previous-leagues') return null
      if (id === 'survivor-tribes') {
        return {
          title: SUB_PAGE_TITLES[id],
          content: <SurvivorTribesPanel leagueId={leagueId} canEdit={ctx.isCommissioner} hasAfCommissionerSub={hasAfCommissionerSub} />,
        }
      }
      if (id === 'settings-lock') {
        return { title: SUB_PAGE_TITLES[id], content: <SettingsLockPanel leagueId={leagueId} /> }
      }
      if (id === 'score-adjustments') {
        return {
          title: SUB_PAGE_TITLES[id],
          content: <ScoreAdjustmentsWithCorrections leagueId={leagueId} />,
        }
      }
      // One Guilly rules page (2026-11-25). It was three: the two older ids still open it, so a saved link or a
      // "First chop week" button lands on the same page rather than a 404.
      if (id === 'guillotine-rules' || id === 'guillotine-first-chop' || id === 'guillotine-chop-rules') {
        const profile = getGuillotineSportConfig(String(league.sport ?? 'NFL'))
        return {
          title: SUB_PAGE_TITLES['guillotine-rules'],
          content: (
            <GuillotineRulesPage
              leagueId={leagueId}
              chopLabel={profile?.chopLabel ?? null}
              waiverLabel={profile?.waiverLabel ?? null}
              onSaved={(saved) =>
                setGuillotineState((state) =>
                  state
                    ? {
                        ...state,
                        firstChopWeek: saved.firstChopWeek,
                        teamsPerChop: saved.rules.teamsPerChop,
                        endWeek: saved.rules.eliminationEndWeek,
                        advanced: saved.advanced,
                        ...(saved.scheduleLines ? { scheduleLines: saved.scheduleLines } : {}),
                      }
                    : state,
                )
              }
            />
          ),
        }
      }
      if (id === 'pirate-rules') {
        return { title: SUB_PAGE_TITLES[id], content: <PirateRulesEditor leagueId={leagueId} onSaved={setPirateRules} /> }
      }
      return {
        title: SUB_PAGE_TITLES[id],
        content: <LeagueSettingsSubPageBody id={id} ctx={subCtx} hasAfCommissionerSub={hasAfCommissionerSub} />,
      }
    },
    [ctx.isCommissioner, league.sport, leagueId, subCtx, hasAfCommissionerSub],
  )

  const phase = nativeLeaguePhase(ctx.displayLeague)
  const { language } = useOptionalLanguage()
  // Redraft identity (A5): the same league object the workspace root stamps `data-format="redraft"` from,
  // with this page's saved overrides for the weeks. Null for every other league type → default page.
  const redraft = useMemo(
    () =>
      buildRedraftSettingsView(
        {
          ...ctx.displayLeague,
          playoffStartWeek: effectiveLeague.playoffStartWeek ?? ctx.displayLeague.playoffStartWeek ?? null,
          tradeDeadlineWeek: effectiveLeague.tradeDeadlineWeek ?? ctx.displayLeague.tradeDeadlineWeek ?? null,
          settings: effectiveLeague.settings ?? ctx.displayLeague.settings,
        },
        phase,
        language,
      ),
    [ctx.displayLeague, effectiveLeague, phase, language],
  )
  // Before the draft, the commissioner is walked through the five settings that matter most.
  const setupDecisions = useMemo(() => buildSetupDecisions(sections), [sections])
  const header =
    ctx.isCommissioner && phase === 'Setup'
      ? (open: (id: SettingsSubPageId) => void) => <SetupDecisionsCard leagueId={leagueId} decisions={setupDecisions} onOpen={open} />
      : undefined

  if (ctx.isCommissioner) {
    const teams = effectiveLeague.teams ?? []
    const inviteRow = sections.flatMap((section) => section.rows).find((row) => row.id === 'invite')
    return (
      <CommissionerCenter
        leagueId={leagueId}
        leagueName={effectiveLeague.name}
        sections={sections}
        renderSubPage={renderSubPage}
        onExit={onExit}
        exitTo={exitTo}
        initialSubPage={initialSubPage}
        inSeason={phase === 'Regular season' || phase === 'Playoffs'}
        managers={{
          joined: teams.filter((t) => Boolean(t.claimedByUserId)).length,
          total: effectiveLeague.leagueSize ?? teams.length,
          inviteUrl: inviteRow?.copyText ?? null,
        }}
        // Not onSubPageReturn: the center keeps one editor open and "closes" it on every category
        // switch. Its Back button (onExit) is the way back to the hub.
        onSubPageClosed={reload}
        header={header}
        redraft={redraft}
        footer={<PlayerCsvDownload leagueId={leagueId} />}
        dynastyTools={isLeagueEligibleForDispersalDraft({ isDynasty: Boolean(effectiveLeague.isDynasty), leagueType: effectiveLeague.leagueType ?? null, leagueVariant: effectiveLeague.leagueVariant ?? null })}
      />
    )
  }

  return (
    <LeagueSettingsHome
      leagueName={effectiveLeague.name}
      sections={sections}
      canEdit={ctx.isCommissioner}
      renderSubPage={renderSubPage}
      onExit={onExit}
      exitTo={exitTo}
      onSubPageClosed={() => { reload(); onSubPageReturn?.() }}
      initialSubPage={ctx.isCommissioner ? initialSubPage : null}
      header={header}
      redraft={redraft}
      footer={<PlayerCsvDownload leagueId={leagueId} />}
    />
  )
}
