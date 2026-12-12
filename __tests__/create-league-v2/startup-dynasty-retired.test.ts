// @vitest-environment node
/**
 * /startup-dynasty retired 2026-12-12 (docs/STATUS.md, create-league bug 7).
 *
 * It was unlinked from the app and the last native caller of the deprecated POST /api/league/create.
 * /create-league creates dynasty leagues and has import, so the page redirects there. The unused
 * LeagueCreationWizard and the zombie universe create route it alone called went with it.
 *
 * Pinned here: the redirect (so an old link or a bookmark never 404s) and that the retired code is gone.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '../..')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const nextConfig = require(path.join(ROOT, 'next.config.js'))

describe('/startup-dynasty is retired', () => {
  it('redirects, temporarily, to /create-league', async () => {
    const config = typeof nextConfig === 'function' ? await nextConfig('phase-production-build', {}) : nextConfig
    const redirects: Array<{ source: string; destination: string; permanent: boolean }> = await config.redirects()
    const r = redirects.find((x) => x.source === '/startup-dynasty')
    expect(r).toBeDefined()
    expect(r!.destination).toBe('/create-league')
    expect(r!.permanent).toBe(false)
    expect(fs.existsSync(path.join(ROOT, 'app/create-league/page.tsx'))).toBe(true)
  })

  it('the page, its form, the unused wizard and the zombie universe create route are gone', () => {
    for (const p of [
      'app/startup-dynasty/page.tsx',
      'components/StartupDynastyForm.tsx',
      'components/league-creation-wizard/LeagueCreationWizard.tsx',
      'components/league-creation/index.ts',
      'app/api/zombie/universe/create/route.ts',
    ]) {
      expect(fs.existsSync(path.join(ROOT, p)), p).toBe(false)
    }
  })

  it('the pieces live screens still use are kept', () => {
    for (const p of [
      'components/league-creation/ImportSourceInputPanel.tsx', // UnifiedImportPanel
      'components/league-creation-wizard/DevyLeagueSetupSection.tsx', // DevyLeagueSettingsHub
      'components/league-creation-wizard/StepHelp.tsx', // LegacyImportForm, LegacyRankingsImportPanel
    ]) {
      expect(fs.existsSync(path.join(ROOT, p)), p).toBe(true)
    }
  })
})
