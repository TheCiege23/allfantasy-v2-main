// @vitest-environment node
/**
 * The sign-up first run goes from "verify your email" straight to the importer (Guap, 2026-09-29).
 *
 * Before, the verification link returned to /onboarding: a legacy-styled profile form, then a
 * 5-step tour, then /core — 7+ screens before a new user saw anything of theirs. The UI audit named
 * it the biggest drop-off in the first run.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')

describe('the verification links land on the importer', () => {
  it('the sign-up email returns to /import by default and preserves validated team invitations', () => {
    const src = read('app/api/auth/register/route.ts')
    expect(src).toContain('const returnTo = signupSeatReturnPath(body.seatInvite) ?? "/import"')
    expect(src).toContain('&returnTo=${encodeURIComponent(returnTo)}`')
    expect(src).not.toMatch(/returnTo=\$\{encodeURIComponent\("\/onboarding"\)\}/)
  })

  it('the confirm-email reminder returns to /import too', () => {
    const src = read('lib/onboarding-retention/runConfirmEmailReminder.ts')
    expect(src).toContain("&returnTo=${encodeURIComponent('/import')}`")
    expect(src).not.toMatch(/returnTo=\$\{encodeURIComponent\('\/onboarding'\)\}/)
  })

  /**
   * 🛑 WHY SKIPPING /onboarding IS SAFE, PINNED: age confirmation does not live there alone. The
   * global chrome mounts the age prompt on every non-auth page. If that ever moves, this test is the
   * one that says the shortened first run now skips a legal gate.
   */
  it('age confirmation is still enforced app-wide, so nothing required is skipped', () => {
    const chrome = read('components/shell/SafeGlobalChrome.tsx')
    expect(chrome).toMatch(/isAuthPath\(pathname\) \? null : <AgeConfirmationPrompt \/>/)
  })
})

describe('the sign-up screen promises only what happens', () => {
  const auth = read('components/core-app/screens/AuthV4.tsx')

  it('does not claim a 3-step journey it does not route', () => {
    expect(auth).not.toContain('Step 1 of 3 · free forever for players.')
  })

  /*
   * 🛑 2026-11-15 (owner's call, "import before confirmation is fine"): the import no longer refuses an
   * unverified account (lib/auth-guard.ts requireAgeConfirmedUser), and sign-up already signs the new
   * account in. So the screen says the league comes next — and must NOT say it waits on the email.
   */
  it('says the league comes next, and never that the import waits on the email', () => {
    expect(auth).toContain('Next: bring in your league. We’ll email you a link to confirm your address.')
    expect(auth).not.toContain('Next: verify your email, then choose how to start.')
    expect(auth).not.toContain('once your email is verified, your Sleeper leagues import')
  })

  /*
   * 2026-12-03 (docs/simplify/PLAN.md, Phase 1): sign-up stopped asking for a Sleeper handle. That is
   * only safe while the importer asks for it and the import routes save it — pinned here.
   */
  it('the Sleeper handle is asked for at import, where it is saved, not at sign-up', () => {
    expect(auth).not.toContain('Sleeper username (optional)')
    expect(read('components/core-app/screens/ImportV4.tsx')).toContain("label: 'Sleeper username'")
    expect(read('app/api/leagues/import/discover/route.ts')).toMatch(/sleeperUsername:/)
  })

  it('the import routes take an unverified account — the copy above is only true while they do', () => {
    for (const route of [
      'app/api/leagues/import/discover/route.ts',
      'app/api/leagues/import/preview/route.ts',
      'app/api/leagues/import/commit/route.ts',
      'app/api/import-sleeper/route.ts',
    ]) {
      const src = read(route)
      expect(src, route).toMatch(/await requireAgeConfirmedUser\(\)/)
      expect(src, route).not.toMatch(/await requireVerifiedUser\(\)/)
    }
  })
})

describe('the importer offers both first league paths', () => {
  it('links a new user to the existing league creator', () => {
    const importer = read('components/core-app/screens/ImportV4.tsx')
    expect(importer).toContain('href="/create-league" data-testid="import-create-league"')
    // Phase 4 copy: the first screen's one quiet link reads "Starting fresh? Create a league".
    expect(importer).toContain('Create a league')
  })
})
