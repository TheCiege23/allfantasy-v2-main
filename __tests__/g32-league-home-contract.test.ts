import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { translations } from '@/lib/i18n/translations'

const root = process.cwd()

function read(path: string): string {
  return readFileSync(join(root, path), 'utf8')
}

describe('G32 NFL redraft league home contracts', () => {
  it('uses the updated redraft tab model without an AI tab', () => {
    const tabs = read('app/league/[leagueId]/LeagueTabs.tsx')
    const shell = read('app/league/[leagueId]/LeagueShell.tsx')

    for (const tabId of [
      'home',
      'draft',
      'roster',
      'matchups',
      'waivers',
      'trades',
      'standings',
      'league_chat',
      'commissioner',
    ]) {
      expect(tabs).toContain(`'${tabId}'`)
    }

    expect(shell).toContain("core.push({ id: 'commissioner', label: 'Commissioner' })")
    expect(shell).toContain("case 'league_chat':")
    expect(shell).toContain("case 'commissioner':")
    expect(tabs).not.toContain("label: 'AI Coaching'")
    // The tab was relabelled 'Chimmy Coaching'; keep the negative honest under the new name.
    expect(tabs).not.toContain("label: 'Chimmy Coaching'")
  })

  it('labels settings surfaces with customer-safe Intelligence/Helper language (no "Decision OS")', () => {
    // "Decision OS" is an internal engineering codename (see lib/decision-os/) and must
    // never appear in customer-facing settings copy — renamed for closed beta (see
    // docs/CLOSED_BETA_UI_QA_FIXES.md item #3).
    const settingsHub = read('components/league-settings/LeagueSettingsControlCenter.tsx')
    const settingsNav = read('app/league/[leagueId]/components/settings/SettingsNav.tsx')
    const modalPanel = read('app/league/[leagueId]/components/settings/AiLeagueSettingsPanel.tsx')
    const compactTab = read('components/league-settings/tabs/AISettingsTab.tsx')

    // Since 2026-10-05 the hub's tab labels and the compact tab's intro are dictionary keys (the
    // created-league settings read Spanish too), so the customer-safe names are pinned where they
    // now live — and the "Decision OS" negative covers the dictionary values in BOTH languages.
    expect(settingsHub).toContain('labelKey: `lsHub.tab.${id}`')
    expect(translations.en['lsHub.tab.commissioner']).toBe('Commissioner Intelligence')
    expect(translations.en['lsHub.tab.ai']).toBe('League Helper')
    expect(settingsNav).toContain("label: 'Commissioner Intelligence'")
    expect(settingsNav).toContain("label: 'League Guide'")
    expect(modalPanel).toContain('title="Commissioner Intelligence"')
    expect(compactTab).toContain("t('lsHub.ai.intro')")
    expect(translations.en['lsHub.ai.intro']).toContain('Control League Helper settings')

    const hubCopy = (['en', 'es'] as const).flatMap((lng) =>
      Object.entries(translations[lng]).filter(([k]) => k.startsWith('lsHub.')).map(([, v]) => v),
    )
    expect(hubCopy.length).toBeGreaterThan(150) // both languages' hub keys, or the negative below asserts nothing
    const visibleCopySources = [settingsHub, settingsNav, modalPanel, compactTab, ...hubCopy].join('\n')
    expect(visibleCopySources).not.toMatch(/Decision OS/)
  })

  it('enforces premium Commissioner Intelligence settings server-side', () => {
    const executePatch = read('lib/league/execute-league-settings-patch.ts')
    const settingsRoute = read('app/api/league/settings/route.ts')

    expect(executePatch).toContain('PREMIUM_COMMISSIONER_LEAGUE_PATCH_KEYS')
    expect(executePatch).toContain('PREMIUM_COMMISSIONER_DRAFT_SETTINGS_KEYS')
    expect(executePatch).toContain('requestedPremiumCommissionerKeys')
    expect(executePatch).toContain("'aiWaiverSuggestions'")
    expect(executePatch).toContain("'aiQueueSuggestions'")
    // The save and the page use the one shared AF Commissioner check, so they cannot disagree.
    expect(executePatch).toContain('hasAfCommissionerPlan')
    expect(executePatch).toContain('AF Commissioner or AF Supreme is required')
    // The live entitlement, through the one shared AF Commissioner check (which resolves it).
    expect(settingsRoute).toContain('hasAfCommissionerPlan')
    expect(read('lib/entitlements/afCommissionerPlan.ts')).toContain('new EntitlementResolver().resolveForUser')
    // The live entitlement alone — the stale profile flag no longer grants (lib/subscription/livePlanFlags.ts).
    expect(settingsRoute).toContain('hasAfCommissionerSub: Boolean(commissionerEntitlement.hasAccess)')
    expect(settingsRoute).not.toMatch(/afCommissionerSub:\s*true|profile\?\.afCommissionerSub/)
    expect(executePatch).not.toMatch(/afCommissionerSub:\s*true|profile\?\.afCommissionerSub/)
  })

  it('keeps the redraft intro one-time by default while allowing replay and reduced-motion fallback', () => {
    const gate = read('components/league/LeagueConceptIntroGate.tsx')
    const overlay = read('components/league/ConceptIntroVideoOverlay.tsx')
    const dashboard = read('components/league-home/NflRedraftLeagueHomeDashboard.tsx')

    expect(gate).toContain('intro-status')
    expect(gate).toContain('intro-seen')
    expect(gate).toContain('af:replay-league-intro')
    expect(overlay).toContain("window.matchMedia('(prefers-reduced-motion: reduce)')")
    // The draft room and tournaments share this player, so its test ids are built from a prefix.
    expect(overlay).toContain("testId = 'concept-intro'")
    expect(overlay).toContain('${testId}-reduced-motion')
    expect(dashboard).toContain('data-testid="g32-replay-intro"')
  })
})
