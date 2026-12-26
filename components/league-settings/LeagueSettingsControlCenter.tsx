'use client'

import '@/components/core-app/af-core.css'
import '@/components/league/league-admin.css'

import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import type { SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import { GeneralTab } from './tabs/GeneralTab'
import { ScoringTab } from './tabs/ScoringTab'
import { RostersTab } from './tabs/RostersTab'
import { DraftTab } from './tabs/DraftTab'
import { WaiversTab } from './tabs/WaiversTab'
import { TradesTab } from './tabs/TradesTab'
import { PlayoffsTab } from './tabs/PlayoffsTab'
import { CommissionerTab } from './tabs/CommissionerTab'
import { ConceptRulesTab } from './tabs/ConceptRulesTab'
import { AISettingsTab } from './tabs/AISettingsTab'

type LeagueSettingsHubTabId =
  | 'general'
  | 'scoring'
  | 'roster'
  | 'draft'
  | 'waivers'
  | 'trades'
  | 'playoffs'
  | 'members'
  | 'notifications'
  | 'permissions'
  | 'commissioner'
  | 'conceptRules'
  | 'ai'

/**
 * Tab labels are dictionary keys (`lsHub.tab.<id>` for the desktop sidebar, `…Short` for the mobile
 * chip), resolved with t() at render. The English values — "Commissioner Intelligence", "League
 * Helper"… — are the customer-safe names; __tests__/g32-league-home-contract pins them there.
 */
const TABS: { id: LeagueSettingsHubTabId; labelKey: string; shortKey: string }[] = (
  // 'waivers' is not a tab: Waivers & free agents is a section of General (2026-10-14).
  ['general', 'draft', 'roster', 'scoring', 'trades', 'playoffs', 'members', 'notifications', 'permissions', 'commissioner', 'conceptRules', 'ai'] as const
).map((id) => ({ id, labelKey: `lsHub.tab.${id}`, shortKey: `lsHub.tab.${id}Short` }))

function resolveInitialTab(panel: string | null | undefined): LeagueSettingsHubTabId {
  if (!panel) return 'general'
  const m: Record<string, LeagueSettingsHubTabId> = {
    'general-info': 'general',
    'commish-general': 'commissioner',
    'commish-controls': 'commissioner',
    'commish-note': 'commissioner',
    'members-commish': 'commissioner',
    'division-settings': 'commissioner',
    'league-dues': 'commissioner',
    'league-history': 'commissioner',
    scoring: 'scoring',
    roster: 'roster',
    draft: 'draft',
    playoffs: 'playoffs',
    'devy-command-center': 'conceptRules',
    'ai-chimmy-setup': 'ai',
  }
  return m[panel] ?? 'general'
}

export function LeagueSettingsControlCenter({
  ctx,
  initialPanelId,
}: {
  ctx: SubPanelContext
  initialPanelId?: string | null
}) {
  const { t } = useLanguage()
  const [tab, setTab] = useState<LeagueSettingsHubTabId>(() => resolveInitialTab(initialPanelId))

  const canEdit = ctx.isCommissioner
  const hasAfCommissionerSub = ctx.hasAfCommissionerSub ?? false

  const tabProps = useMemo(
    () => ({
      ctx,
      canEdit,
      hasAfCommissionerSub,
    }),
    [ctx, canEdit, hasAfCommissionerSub],
  )

  const body = useMemo(() => {
    switch (tab) {
      case 'general':
        return <GeneralTab {...tabProps} />
      case 'scoring':
        return <ScoringTab {...tabProps} />
      case 'roster':
        return <RostersTab {...tabProps} />
      case 'draft':
        return <DraftTab {...tabProps} />
      case 'waivers':
        return <WaiversTab {...tabProps} />
      case 'trades':
        return <TradesTab {...tabProps} />
      case 'playoffs':
        return <PlayoffsTab {...tabProps} />
      case 'members':
        return <CommissionerTab {...tabProps} />
      case 'notifications':
        return (
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-5 text-[13px] leading-relaxed text-white/65">
            <p className="mb-2 text-[14px] font-semibold text-white/85">{t('lsHub.notif.title')}</p>
            <p>{t('lsHub.notif.body')}</p>
          </div>
        )
      case 'permissions':
        return <CommissionerTab {...tabProps} />
      case 'commissioner':
        return <CommissionerTab {...tabProps} />
      case 'conceptRules':
        return <ConceptRulesTab {...tabProps} />
      case 'ai':
        return <AISettingsTab {...tabProps} />
      default:
        return null
    }
  }, [tab, tabProps, t])

  return (
    <div className="af-core af-league-admin flex min-h-[380px] flex-1 flex-col gap-0 md:min-h-[520px] md:flex-row">
      {/* Mobile tabs: four to a row, three where four would cut "Intercambios" or "Comisionado" short. */}
      <nav aria-label={t('lsHub.sections')} className="af-settings-mobile-nav grid grid-cols-[repeat(auto-fit,minmax(80px,1fr))] gap-1.5 border-b border-white/[0.06] pb-3 sm:grid-cols-4 md:hidden">
        {TABS.map((tb) => (
          <button
            key={tb.id}
            type="button"
            onClick={() => setTab(tb.id)}
            aria-current={tab === tb.id ? 'page' : undefined}
            data-testid={`league-settings-hub-tab-${tb.id}`}
            title={t(tb.labelKey)}
            className={`min-w-0 truncate rounded-lg px-0.5 py-1.5 text-center text-[11px] font-semibold ${
              tab === tb.id ? 'bg-cyan-500/15 text-cyan-200' : 'text-white/60'
            }`}
          >
            {t(tb.shortKey)}
          </button>
        ))}
      </nav>

      {/* Desktop sidebar */}
      <nav
        className="af-settings-sidebar hidden w-[200px] shrink-0 flex-col gap-0.5 border-r border-white/[0.06] pr-3 pt-1 md:flex"
        aria-label={t('lsHub.sections')}
      >
        {TABS.map((tb) => {
          const active = tab === tb.id
          return (
            <button
              key={tb.id}
              type="button"
              onClick={() => setTab(tb.id)}
              aria-current={active ? 'page' : undefined}
              data-testid={`league-settings-hub-tab-${tb.id}`}
              className={`rounded-lg px-2 py-2 text-left text-[12px] font-medium transition ${
                active ? 'bg-white/[0.08] text-cyan-200 shadow-[0_0_0_1px_rgba(34,211,238,0.12)]' : 'text-white/60 hover:bg-white/[0.04] hover:text-white'
              }`}
            >
              {t(tb.labelKey)}
            </button>
          )
        })}
      </nav>

      <div className="af-settings-content min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-0.5 py-2 md:px-5 md:py-1">
        <AnimatePresence mode="wait">
          <motion.div
            key={tab}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="min-w-0 pb-8"
          >
            {body}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  )
}
