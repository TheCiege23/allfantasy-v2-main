import { expect, test } from '@playwright/test'
import { buildZombieLeagueGetPayload, installZombieLeagueE2EMocks } from './helpers/mockZombieLeagueE2E'

test.describe.configure({ mode: 'serial', timeout: 120_000 })

test.describe('@zombie focused league shell + Chimmy DM + commissioner', () => {
  const leagueId = 'e2e-zombie-focused-league'

  test('zombie home loads with quick actions and universe tracker link', async ({ page }) => {
    await installZombieLeagueE2EMocks(page, leagueId)
    await page.goto(`/zombie/${leagueId}`)

    await expect(page.getByRole('main').getByRole('heading', { name: 'E2E Zombie League' })).toBeVisible({
      timeout: 30_000,
    })
    await expect(page.getByTestId('zombie-quick-chimmy')).toBeVisible()
    await expect(page.getByTestId('zombie-quick-serum')).toBeVisible()
    await expect(page.getByTestId('zombie-quick-weapon')).toBeVisible()
    await expect(page.getByTestId('zombie-quick-ambush')).toBeVisible()
    await expect(page.getByTestId('zombie-quick-universe')).toBeVisible()
  })

  test('chat hub sends a serum DM via POST /api/zombie/chimmy/dm', async ({ page }) => {
    const chimmyDm = { bodies: [] as Array<Record<string, unknown>> }
    await installZombieLeagueE2EMocks(page, leagueId, { chimmyDm })
    await page.goto(`/zombie/${leagueId}/chat`)

    await expect(page.getByRole('heading', { name: 'Chat & @Chimmy' })).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Protect Myself This Week' }).click()
    await expect(page.getByText('Send this as a DM command')).toBeVisible({ timeout: 10_000 })

    // Do not call `response.json()` here — it consumes the body before the page's fetch reads it.
    const dmDone = page.waitForResponse(
      (r) => r.url().includes('/api/zombie/chimmy/dm') && r.request().method() === 'POST',
    )
    await page.getByRole('button', { name: 'Send DM to @Chimmy' }).click()
    await dmDone

    // SerumUseCard resets to the pick step on success, which unmounts the confirm UI (and feedback) in the same tick.
    expect(chimmyDm.bodies.length).toBeGreaterThanOrEqual(1)
    expect(chimmyDm.bodies[0]?.leagueId).toBe(leagueId)
    expect(String(chimmyDm.bodies[0]?.message ?? '')).toMatch(/serum/i)
  })

  test('items page lists inventory and commissioner opens the shared hub', async ({ page }) => {
    await installZombieLeagueE2EMocks(page, leagueId)
    await page.goto(`/zombie/${leagueId}/items`)

    await expect(page.getByText(/Serum/i).first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/Knife/i).first()).toBeVisible()

    await page.goto(`/zombie/${leagueId}`)
    await expect(page.getByRole('main').getByRole('heading', { name: 'E2E Zombie League' })).toBeVisible({
      timeout: 30_000,
    })

    const hub = (url: URL) => url.pathname === `/league/${leagueId}` && url.searchParams.get('view') === 'commissioner'
    // This league exists only in the UI fixture, so assert the real destination before it needs a database row.
    await page.route(hub, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Commissioner Hub</title>' }))
    await page.getByTestId('zombie-nav-commissioner').click()
    await expect(page).toHaveURL(hub)
  })

  test('Spanish phone users can respond to a horde sit-out', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.context().addCookies([{ name: 'af_lang', value: 'es', url: baseURL! }])
    await page.addInitScript(() => localStorage.setItem('af_lang', 'es'))
    await installZombieLeagueE2EMocks(page, leagueId)

    let decision: string | undefined
    await page.route('**/api/zombie/league?**', (route) =>
      route.fulfill({
        json: {
          ...buildZombieLeagueGetPayload(leagueId),
          hordeSitOuts: { myPendingResponse: decision ? null : { sitOutId: 'sit-out-qa', week: 3 } },
        },
      }),
    )
    await page.route('**/zombie/horde-sit-outs/sit-out-qa/respond', (route) => {
      decision = route.request().postDataJSON().decision
      return route.fulfill({ json: { ok: true } })
    })

    await page.goto(`/zombie/${leagueId}`)
    const alerts = page.getByRole('banner')
    const alertButton = alerts.getByRole('button', { name: 'Alertas de la horda (1)' })
    await alertButton.click()
    await expect(alertButton).toHaveAttribute('aria-expanded', 'true')
    await expect(alerts.getByText(/Te propusieron descansar en la semana 3/)).toBeVisible()
    await alerts.getByRole('button', { name: 'Seguir en juego' }).click()
    await expect(alerts.getByText('Por ahora no tienes alertas personales de la horda.')).toBeVisible()
    expect(decision).toBe('no')
  })
})
