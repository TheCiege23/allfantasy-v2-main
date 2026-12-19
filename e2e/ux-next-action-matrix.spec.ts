import { expect, test, type Page } from '@playwright/test'
import { summary as bigBrother } from '../app/e2e/big-brother/fixtures'
import survivorFixture from '../app/e2e/survivor/fixture.json'
import { COMMISSIONER_HARNESS_API as tournamentFixtures } from '../app/e2e/tournament/commissioner-fixtures'
import { TOURNAMENT_ID } from '../app/e2e/tournament/fixtures'
import { season as guillySeason, operations as guillyOperations } from '../app/e2e/survivor-guillotine/fixtures'
import { firstEntryIntroStorageKey } from '../lib/league/post-create-welcome'

type Theme = 'light' | 'dark' | 'legacy' | 'system'
type Language = 'en' | 'es'

async function setReadingPreferences(page: Page, baseURL: string, width: number, language: Language, theme: Theme, colorScheme: 'light' | 'dark') {
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 })
  await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
  await page.context().addCookies([
    { name: 'af_lang', value: language, url: baseURL },
    { name: 'af_mode', value: theme, url: baseURL },
    { name: 'af_mode_sys', value: colorScheme, url: baseURL },
  ])
  await page.addInitScript(({ language, theme }) => {
    localStorage.setItem('af_lang', language)
    localStorage.setItem('af_mode', theme)
  }, { language, theme })
  await page.route('**/api/analytics/**', (route) => route.fulfill({ status: 204 }))
  await page.route('**/api/user/time-context', (route) => route.fulfill({ json: { ok: true } }))
}

async function expectNoPageOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(2)
}

const settingsVariants = [
  { type: 'survivor_guillotine', role: 'commish', sport: 'NBA', width: 320, language: 'es', theme: 'dark', colorScheme: 'dark' },
  { type: 'idp', role: 'manager', sport: 'NCAAF', width: 390, language: 'en', theme: 'dark', colorScheme: 'dark' },
  { type: 'redraft', role: 'commish', sport: 'NFL', width: 390, language: 'en', theme: 'dark', colorScheme: 'dark' },
  { type: 'dynasty', role: 'manager', sport: 'NFL', width: 1440, language: 'es', theme: 'light', colorScheme: 'light' },
  { type: 'best_ball', role: 'commish', sport: 'NFL', width: 320, language: 'es', theme: 'light', colorScheme: 'light' },
  { type: 'survivor', role: 'manager', sport: 'NBA', width: 1440, language: 'en', theme: 'dark', colorScheme: 'dark' },
  { type: 'zombie', role: 'commish', sport: 'MLB', width: 390, language: 'en', theme: 'legacy', colorScheme: 'dark' },
  { type: 'big_brother', role: 'manager', sport: 'NBA', width: 1440, language: 'es', theme: 'legacy', colorScheme: 'light' },
  { type: 'devy', role: 'commish', sport: 'NFL', width: 390, language: 'es', theme: 'system', colorScheme: 'light' },
  { type: 'c2c', role: 'manager', sport: 'NFL', width: 1440, language: 'en', theme: 'system', colorScheme: 'dark' },
  { type: 'keeper', role: 'manager', sport: 'NHL', width: 390, language: 'es', theme: 'legacy', colorScheme: 'dark' },
  { type: 'guillotine', role: 'commish', sport: 'NFL', width: 1440, language: 'en', theme: 'dark', colorScheme: 'dark' },
  { type: 'salary_cap', role: 'commish', sport: 'SOCCER', width: 390, language: 'es', theme: 'system', colorScheme: 'light' },
  { type: 'tournament', role: 'manager', sport: 'NBA', width: 1440, language: 'en', theme: 'light', colorScheme: 'light' },
] as const

for (const variant of settingsVariants) {
  test(`league settings open by task for ${variant.type}, ${variant.role}, ${variant.theme}, ${variant.language}`, async ({ page, baseURL }) => {
    await setReadingPreferences(page, baseURL!, variant.width, variant.language, variant.theme, variant.colorScheme)
    await page.goto(`/e2e/league-settings-hub?type=${variant.type}&role=${variant.role}&sport=${variant.sport}&source=native`)
    await expect(page.getByTestId('league-settings-hub-type')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', variant.language)
    await expect(page.locator('html')).toHaveAttribute('data-mode', variant.theme === 'system' ? variant.colorScheme : variant.theme)
    await expect(page.locator('#af-lsh-general')).toBeVisible()
    await page.evaluate(() => document.fonts.ready.then(() => true))
    const header = page.locator('.af-lsh-head')
    await expect(header.locator('h1')).toHaveCSS('font-family', /Anton/)
    await expect(header.locator('.af-lsh-script')).toHaveCSS('font-family', /Sedgwick Ave Display/)
    await expect(header.locator('.af-lsh-meta')).toHaveCSS('font-family', /Archivo/)
    const clipped = await page.locator('.af-lsh-head, .af-lsh-tab').evaluateAll((items) =>
      items.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent))
    expect(clipped).toEqual([])
    const setup = page.getByTestId('league-settings-hub-tab-setup')
    const members = page.getByTestId('league-settings-hub-tab-members')
    await expect(setup).toHaveAttribute('aria-selected', 'true')
    await setup.focus()
    await page.keyboard.press('ArrowRight')
    await expect(members).toBeFocused()
    await expect(members).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowLeft')
    await expect(setup).toBeFocused()
    const roster = page.locator('#af-lsh-roster')
    if (variant.type === 'dynasty') {
      const more = page.getByTestId('dynasty-settings-more')
      await expect(more).toHaveJSProperty('open', false)
      await expect(roster).toBeHidden()
      await more.locator(':scope > summary').click()
      await expect(more).toHaveJSProperty('open', true)
    }
    await expect(roster).toBeVisible()
    const fold = roster.getByTestId('league-settings-fold-roster')
    if (await fold.count()) {
      await expect(fold).toHaveJSProperty('open', false)
      await fold.locator('summary').click()
      await expect(fold).toHaveJSProperty('open', true)
    }
    await expect(page.getByTestId('league-settings-hub-tab-hub')).toHaveCount(variant.role === 'commish' ? 1 : 0)
    await expectNoPageOverflow(page)
  })
}

for (const language of ['en', 'es'] as const) {
  test(`invite tells ${language} readers what they are joining and recovers after a failed lookup`, async ({ page, baseURL }) => {
    const isSpanish = language === 'es'
    await setReadingPreferences(page, baseURL!, isSpanish ? 320 : 1440, language, isSpanish ? 'system' : 'dark', isSpanish ? 'light' : 'dark')
    await page.route('**/api/auth/session', (route) => route.fulfill({ json: {} }))
    let previewRequests = 0
    await page.route('**/api/invite/preview?**', (route) => {
      const fromSignup = new URL(route.request().url()).searchParams.get('recordView') === 'false'
      if (!fromSignup && ++previewRequests === 1) return route.fulfill({ status: 503, json: { ok: false } })
      return route.fulfill({ json: { ok: true, preview: {
        title: 'Friday Night Football',
        description: 'A keeper league with ten friends.',
        targetName: 'Friday Night Football',
        createdByLabel: 'Jordan',
        sport: 'NFL',
        inviteType: 'league',
        status: 'valid',
        isFull: false,
        expired: false,
        memberCount: 9,
        maxMembers: 10,
      } } })
    })

    await page.goto('/invite/accept?code=ux-test-invite')
    await page.getByRole('button', { name: isSpanish ? 'Intentar de nuevo' : 'Try again' }).click()
    await expect(page.getByRole('heading', { name: 'Friday Night Football' })).toBeVisible()
    await expect(page.getByTestId('invite-accept-button')).toBeEnabled()
    const details = page.getByText(isSpanish ? 'Detalles de la invitación' : 'Invite details', { exact: true })
    await expect(page.getByText('A keeper league with ten friends.')).toBeHidden()
    await details.click()
    await expect(page.getByText('A keeper league with ten friends.')).toBeVisible()
    await expectNoPageOverflow(page)
    await page.getByTestId('invite-accept-signup-link').click()
    await expect(page).toHaveURL(/\/signup\?/i, { timeout: 90_000 })
    await expect(page.getByRole('heading', { name: /Friday Night Football/i })).toBeVisible()
    await expectNoPageOverflow(page)
  })

  test(`bracket discovery shows search first in ${language} and retries a failed read`, async ({ page, baseURL }) => {
    const isSpanish = language === 'es'
    await setReadingPreferences(page, baseURL!, isSpanish ? 320 : 1440, language, isSpanish ? 'light' : 'legacy', isSpanish ? 'light' : 'dark')
    const requests: URLSearchParams[] = []
    await page.route('**/api/bracket/discover?**', (route) => {
      requests.push(new URL(route.request().url()).searchParams)
      if (requests.length === 1) return route.fulfill({ status: 503, json: {} })
      return route.fulfill({ json: { leagues: [], total: 0, totalPages: 0 } })
    })
    await page.goto('/brackets/discover')
    await page.getByRole('button', { name: isSpanish ? 'Reintentar' : 'Try again' }).click()
    await expect(page.getByText(isSpanish ? 'No encontramos grupos' : 'No pools found')).toBeVisible()
    const visibility = page.getByLabel(isSpanish ? 'Filtrar por visibilidad' : 'Filter by visibility', { exact: true })
    await expect(visibility).toBeHidden()
    await page.getByText(isSpanish ? 'Más filtros' : 'More filters', { exact: true }).click()
    await expect(visibility).toBeVisible()
    await visibility.selectOption('public')
    await expect.poll(() => requests.at(-1)?.get('visibility')).toBe('public')
    await page.getByRole('searchbox').fill('Friday Night')
    await page.getByRole('button', { name: isSpanish ? 'Buscar' : 'Search', exact: true }).click()
    await expect.poll(() => requests.at(-1)?.get('q')).toBe('Friday Night')
    expect(requests.at(-1)?.get('page')).toBe('1')
    await expectNoPageOverflow(page)
  })
}

for (const [role, language] of [['voter', 'en'], ['other tribe', 'en'], ['exile', 'es']] as const) {
  test(`Survivor opens the next step for a manager in ${role}`, async ({ page, baseURL }) => {
    const isSpanish = language === 'es'
    const leagueId = 'e2e-ux-survivor'
    await page.clock.setFixedTime(new Date('2026-11-09T12:00:00Z'))
    await setReadingPreferences(page, baseURL!, isSpanish ? 390 : 1440, language, isSpanish ? 'system' : 'dark', 'dark')
    await page.addInitScript((key) => localStorage.setItem(key, '1'), firstEntryIntroStorageKey('survivor', leagueId, 'u-you'))
    const season = role === 'exile'
      ? survivorFixture.variants.exileViewer.season
      : role === 'other tribe'
        ? { ...survivorFixture.season, userState: { ...survivorFixture.season.userState, tribeId: 'tribe-manu' } }
        : survivorFixture.season
    await page.route('**/api/survivor/season?**', (route) => route.fulfill({ json: season }))
    await page.route('**/api/league/settings?**', (route) => route.fulfill({ json: survivorFixture.settings }))
    await page.route('**/api/leagues/*/survivor/rules**', (route) => route.fulfill({ json: survivorFixture.rules }))
    await page.goto(`/e2e/survivor/${leagueId}/home`)
    const action = role === 'voter' ? 'Cast your vote' : role === 'exile' ? 'Ir a la isla del exilio' : 'View council'
    const destination = role === 'exile' ? 'exile' : 'tribal'
    await expect(page.getByRole('link', { name: action, exact: true })).toHaveAttribute('href', `/survivor/${leagueId}/${destination}`, { timeout: 90_000 })
    if (role === 'other tribe') await expect(page.getByRole('link', { name: 'Cast your vote', exact: true })).toHaveCount(0)
    await expectNoPageOverflow(page)
  })
}

for (const language of ['en', 'es'] as const) {
  test(`Big Brother opens the private ballot from home in ${language}`, async ({ page, baseURL }) => {
    const isSpanish = language === 'es'
    await setReadingPreferences(page, baseURL!, isSpanish ? 390 : 1440, language, isSpanish ? 'legacy' : 'light', isSpanish ? 'dark' : 'light')
    await page.route('**/api/leagues/*/big-brother/summary', (route) => route.fulfill({ json: bigBrother }))
    await page.goto('/e2e/big-brother/e2e-bb/house')
    await page.getByRole('button', { name: isSpanish ? 'Emitir tu voto' : 'Cast your vote', exact: true }).click()
    await expect(page.getByRole('heading', { name: isSpanish ? 'Votación de expulsión' : 'Eviction vote', exact: true })).toBeVisible()
    await expect(page.getByLabel(isSpanish ? 'Vistas de la casa' : 'House views')).toHaveValue('voting')
    await expectNoPageOverflow(page)
  })
}

test('tournament commissioners can open more tools without scrolling a full tab bar', async ({ page, baseURL }) => {
  await setReadingPreferences(page, baseURL!, 390, 'es', 'system', 'dark')
  await page.route('**/api/tournament/**', (route) => {
    const url = new URL(route.request().url())
    const fixture = tournamentFixtures.find((entry) =>
      entry.path === url.pathname && Object.entries(entry.query ?? {}).every(([key, value]) => url.searchParams.get(key) === value),
    )
    return fixture ? route.fulfill({ json: fixture.body }) : route.fallback()
  })
  await page.goto(`/e2e/tournament/${TOURNAMENT_ID}/commissioner?tab=overview`)
  await expect(page.getByRole('heading', { name: 'AllFantasy Open 2026' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const tools = page.locator('summary').filter({ hasText: 'Más herramientas' })
  const settings = page.getByTestId('tournament-commissioner-tab-settings')
  await expect(settings).toBeHidden()
  await expect(page.getByTestId('tournament-commissioner-tab-leagues')).toBeVisible()
  await tools.click()
  await settings.click()
  await expect(settings).toHaveAttribute('aria-pressed', 'true')
  await tools.click()
  await expect(settings).toBeHidden()
  await expect(tools).toContainText('Ajustes')
  await expectNoPageOverflow(page)
  await page.getByRole('button', { name: 'Ver introducción al torneo' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('legacy team invite retries a failed lookup and carries the league name into signup', async ({ page, baseURL }) => {
  await setReadingPreferences(page, baseURL!, 320, 'es', 'light', 'light')
  await page.route('**/api/auth/session', (route) => route.fulfill({ json: {} }))
  let reads = 0
  await page.route('**/api/league/invite?**', (route) => {
    reads++
    return reads === 1
      ? route.fulfill({ status: 503, json: { error: 'Unavailable' } })
      : route.fulfill({ json: { leagueId: 'fixture-league', leagueName: 'Friday Night Football', sport: 'NFL', teams: [] } })
  })
  await page.goto('/join/legacy-ux-invite')
  await expect(page.getByRole('heading', { name: 'No pudimos cargar la invitación' })).toBeVisible()
  await page.getByRole('button', { name: 'Reintentar' }).click()
  await expect(page.getByRole('heading', { name: 'Friday Night Football' })).toBeVisible()
  await expectNoPageOverflow(page)
  await page.getByTestId('invite-email-primary').click()
  await expect(page).toHaveURL(/\/signup\?/i, { timeout: 90_000 })
  await expect(page.getByRole('heading', { name: /Friday Night Football/i })).toBeVisible()
  if (!(await page.getByTestId('signup-email-form').isVisible())) {
    await page.getByTestId('signup-use-email-open').click()
  }
  const signup = page.getByTestId('signup-email-form')
  await expect(signup.getByLabel('Correo electrónico', { exact: true })).toBeVisible()
  await expect(signup.getByLabel('Contraseña', { exact: true })).toBeVisible()
  await signup.getByRole('button', { name: 'Crear cuenta', exact: true }).click()
  await expect(signup.getByRole('alert')).toContainText('Escribe tu correo electrónico.')
  await expectNoPageOverflow(page)
})

test('Survivor Guilly keeps commissioner operations one click away', async ({ page, baseURL }) => {
  await setReadingPreferences(page, baseURL!, 390, 'en', 'dark', 'dark')
  await page.route('**/api/leagues/*/survivor-guillotine', (route) => route.fulfill({ json: guillySeason }))
  await page.route('**/api/leagues/*/survivor-guillotine/operations', (route) => route.fulfill({ json: guillyOperations }))
  await page.route('**/api/league/settings?**', (route) => route.fulfill({ json: { userRole: 'commissioner' } }))
  await page.goto('/e2e/survivor-guillotine/e2e-guil')
  await expect(page.getByRole('link', { name: 'Tribe race', exact: true })).toBeVisible()
  const tools = page.getByText('Commissioner tools', { exact: true })
  const calendar = page.getByRole('button', { name: 'Save calendar & hidden rewards' })
  await expect(tools).toBeVisible()
  await expect(calendar).toBeHidden()
  await tools.click()
  await expect(calendar).toBeVisible()
  await expectNoPageOverflow(page)
})

test('Spanish sign-in stays localized through both text-code steps', async ({ page, baseURL }) => {
  await setReadingPreferences(page, baseURL!, 320, 'es', 'light', 'light')
  await page.route('**/api/auth/session', (route) => route.fulfill({ json: {} }))
  let requests = 0
  await page.route('**/api/auth/phone/login/start', (route) => {
    requests++
    return requests === 1
      ? route.fulfill({ status: 429, json: { error: 'RATE_LIMITED', message: 'Wait before resending' } })
      : route.fulfill({ json: { ok: true } })
  })
  await page.goto('/login?callbackUrl=%2Fcore%2Fleagues&lang=es')
  await expect(page.getByRole('heading', { name: 'Inicia sesión', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Usar un código por SMS' }).click()
  const phoneForm = page.getByTestId('signin-phone-form')
  const send = phoneForm.getByRole('button', { name: 'Enviar código por SMS' })
  await send.click()
  await expect(phoneForm.getByRole('alert')).toContainText('Incluye el código de área')
  expect(requests).toBe(0)
  await page.getByRole('textbox', { name: 'Número de teléfono' }).fill('2025550130')
  await send.click()
  await expect(phoneForm.getByRole('alert')).toContainText('Espera unos minutos')
  await send.click()
  const verify = page.getByTestId('signin-code-form')
  await expect(verify.getByRole('status')).toContainText('Si el número')
  await verify.getByRole('button', { name: 'Iniciar sesión', exact: true }).click()
  await expect(verify.getByRole('alert')).toContainText('código de 6 dígitos')
  await page.getByRole('button', { name: 'Usar contraseña' }).click()
  await expect(page.getByLabel('Correo, usuario o teléfono')).toBeVisible()
  await expect(page.getByTestId('auth-switch')).toHaveAttribute('href', /callbackUrl=%2Fcore%2Fleagues&lang=es/)
  await expectNoPageOverflow(page)
})

test('Demo team and trade details use Spanish labels with the same populated data', async ({ page, baseURL }) => {
  await setReadingPreferences(page, baseURL!, 390, 'es', 'dark', 'dark')
  await page.goto('/e2e/demo-league/teams/1')
  await expect(page.getByRole('heading', { name: 'Titulares' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Suplentes' })).toBeVisible()
  await expectNoPageOverflow(page)
  await page.goto('/e2e/demo-league/trades')
  await expect(page.getByRole('heading', { name: 'Intercambios' })).toBeVisible()
  await expect(page.getByText(/Intercambios completados con jugadores reales/)).toBeVisible()
  await expectNoPageOverflow(page)
})
