// Every league skin on /core?league=<id>, on the real shell and the real league overview (app/e2e/core-league-skin,
// sample data). How to run it: playwright.core-league-skin.config.ts.
//
// Two questions, each asked against the same page WITHOUT a skin, so what the page already does is not blamed on one:
//   1. Can every word be read? Measured on pixels, not on CSS: the page is photographed with its text made
//      transparent, and each word's colour is compared with what is really behind it (art, pattern, tint, card).
//   2. Does everything fit? No sideways scroll, nothing past the edge, no word cut off.
import { expect, test, type Page } from '@playwright/test'
import sharp from 'sharp'
import { LEAGUE_CUSTOM_SKINS } from '../../lib/league/leagueCustomSkin'

const SIZES: Array<[string, number, number]> = [
  ['Galaxy Fold cover', 280, 653], ['Z Fold5 cover', 344, 882], ['Galaxy S25', 360, 780], ['Galaxy S21', 360, 800],
  ['iPhone SE', 375, 667], ['iPhone 13 mini', 375, 812], ['iPhone 16e', 390, 844], ['iPhone 17', 402, 874],
  ['Z Flip6', 412, 1004], ['Pixel 10', 412, 923], ['iPhone 11', 414, 896], ['iPhone 17 Pro Max', 440, 956],
  ['Surface Duo, one screen', 540, 720], ['Z Fold5 open', 673, 841], ['iPad mini', 744, 1133], ['Z Fold7 open', 772, 840],
  ['Galaxy S25 sideways', 780, 360], ['Pixel 9 Pro Fold open', 791, 820], ['iPad Air', 820, 1180], ['iPhone 17 sideways', 874, 402],
  ['iPad Pro 13', 1032, 1376], ['Surface Duo, both screens', 1114, 720], ['laptop', 1280, 800], ['laptop', 1366, 768],
  ['desktop', 1440, 900], ['desktop', 1920, 1080],
]
const CONTRAST_SIZES: Array<[number, number]> = [[390, 844], [673, 841], [1280, 800]]

async function open(page: Page, type: string, skin: string | null, mode: 'dark' | 'light') {
  await page.context().addCookies([{ name: 'af_mode', value: mode, url: test.info().project.use.baseURL! }])
  await page.goto(`/e2e/core-league-skin?type=${type}${skin ? `&custom=${skin}` : ''}`, { waitUntil: 'load' })
  await page.locator('.af-core.af-shell .af-lh-head').waitFor()
  await page.evaluate(() => document.fonts.ready)
  const state = await page.evaluate(async () => {
    const shell = document.querySelector('.af-core.af-shell')!
    const h1 = document.querySelector('.af-content h1')!
    const face = getComputedStyle(h1).fontFamily.split(',')[0]!
    return {
      mode: document.documentElement.dataset.mode ?? 'dark',
      skin: (shell.parentElement as HTMLElement).dataset.leagueCustomSkin ?? null,
      styled: getComputedStyle(shell).display !== 'block' || getComputedStyle(document.querySelector('.af-topbar')!).display === 'flex',
      // Not `fonts.check`: two stylesheets declare Anton and a page only fetches one copy, which it calls not loaded.
      fontLoaded: (await document.fonts.load(`20px ${face}`).catch(() => [])).some((f) => f.status === 'loaded'),
    }
  })
  // A page without its styles or fonts measures as noise.
  expect(state).toMatchObject({ skin, styled: true, fontLoaded: true })
  expect(state.mode === 'light').toBe(mode === 'light')
}

/** Wait until the page stops moving: a guide card that arrives late pushes everything under it down. */
const settled = (page: Page) => page.waitForFunction(() => {
  const w = window as unknown as { fitLast?: [string, number] }
  const at = [...document.querySelectorAll('.af-core.af-shell h1, .af-core.af-shell h2, .af-core.af-shell .af-card')].map((el) => Math.round(el.getBoundingClientRect().top)).join() + document.documentElement.scrollHeight
  if (w.fitLast?.[0] !== at) w.fitLast = [at, performance.now()]
  return document.fonts.status === 'loaded' && performance.now() - w.fitLast![1] > 900
}, null, { polling: 100, timeout: 60_000 })

type Word = { key: string; text: string; x: number; y: number; w: number; h: number; rgb: [number, number, number]; alpha: number; large: boolean; floats: boolean }

const words = (page: Page, root: string) => page.evaluate((root): Word[] => {
  const out: Word[] = []
  const walker = document.createTreeWalker(document.querySelector(root)!, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue!.trim()
    const el = node.parentElement!
    if (!text || el.closest('[aria-hidden="true"], .sr-only, script, style, noscript, option')) continue
    // A closed <details> still gives its words a position, but nothing is drawn there. Nor in a heading kept to one
    // pixel for screen readers.
    if (!el.checkVisibility({ visibilityProperty: true }) || (el.offsetWidth <= 1 && el.offsetHeight <= 1)) continue
    const cs = getComputedStyle(el)
    const range = document.createRange()
    range.selectNodeContents(node)
    const r = range.getClientRects()[0]
    if (!r || r.width < 4 || r.height < 4) continue
    const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)), r.y + r.height / 2)
    // Off the first screen `elementFromPoint` is null; on it, skip words another layer covers.
    if (top && !el.contains(top) && !top.contains(el)) continue
    const m = cs.color.match(/[\d.]+/g)!.map(Number)
    const srgb = cs.color.startsWith('color(') ? m.slice(0, 3).map((v) => v * 255) : m.slice(0, 3)
    let alpha = m[3] ?? 1
    let floats = false
    for (let p: Element | null = el; p; p = p.parentElement) {
      const ps = getComputedStyle(p)
      alpha *= Number(ps.opacity)
      floats ||= ps.position === 'fixed'
    }
    const size = parseFloat(cs.fontSize)
    out.push({
      key: `${el.tagName.toLowerCase()}.${String(el.className?.toString?.() ?? '').split(' ').filter((c) => c.startsWith('af-')).join('.')}`,
      text: text.slice(0, 40), x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height,
      rgb: srgb as [number, number, number], alpha, large: size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700), floats,
    })
  }
  return out
}, root)

const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const lum = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

/** Words under 4.5:1 (3:1 for large ones) on more than a tenth of what is behind them. */
async function unreadable(page: Page, root = '.af-core.af-shell', atLeast = 40, tries = 3): Promise<string[]> {
  await settled(page)
  const list = await words(page, root)
  expect(list.length).toBeGreaterThan(atLeast)
  const style = await page.addStyleTag({ content: '*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;transition:none!important;animation:none!important;caret-color:transparent!important}' })
  const photo = async () => sharp(await page.screenshot({ fullPage: true, animations: 'disabled' })).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const asSeen = await photo()
  // The tab bar and the chat button float over the page: a word is not unreadable because a tall photo caught one on it.
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('body *')) if (getComputedStyle(el).position === 'fixed') el.dataset.fitFloats = el.style.visibility || '-'
    for (const el of document.querySelectorAll<HTMLElement>('[data-fit-floats]')) el.style.setProperty('visibility', 'hidden', 'important')
  })
  const pageOnly = await photo()
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('[data-fit-floats]')) {
      el.style.visibility = el.dataset.fitFloats === '-' ? '' : el.dataset.fitFloats!
      delete el.dataset.fitFloats
    }
  })
  await style.evaluate((el) => (el as HTMLElement).remove())
  // The photo only answers for the words if they are still where they were read.
  const now = await words(page, root)
  if (now.length !== list.length || now.some((w, i) => Math.abs(w.x - list[i]!.x) > 3 || Math.abs(w.y - list[i]!.y) > 3)) {
    expect(tries, 'the page keeps moving while it is measured').toBeGreaterThan(1)
    return unreadable(page, root, atLeast, tries - 1)
  }
  const bad: string[] = []
  for (const w of list) {
    const { data, info } = w.floats ? asSeen : pageOnly
    const ratios: number[] = []
    for (let i = 0; i < 12; i++) for (let j = 0; j < 5; j++) {
      const px = Math.round(w.x + ((i + 0.5) / 12) * w.w), py = Math.round(w.y + ((j + 0.5) / 5) * w.h)
      if (px < 0 || py < 0 || px >= info.width || py >= info.height) continue
      const o = (py * info.width + px) * info.channels
      const bg = [data[o]!, data[o + 1]!, data[o + 2]!] as const
      const on = w.rgb.map((c, k) => c * w.alpha + bg[k]! * (1 - w.alpha)) as [number, number, number]
      ratios.push(ratio(lum(...on), lum(...bg)))
    }
    if (!ratios.length) continue
    ratios.sort((a, b) => a - b)
    const low = ratios[Math.floor(ratios.length / 10)]!
    if (low < (w.large ? 3 : 4.5)) bad.push(`${w.key} "${w.text}" ${low.toFixed(2)}`)
  }
  return bad
}

/** What does not fit: sideways scroll, elements past the edge, and words cut off with no "…" to say so. */
const misfits = (page: Page, root = '.af-core.af-shell') => page.evaluate((root): string[] => {
  const out: string[] = []
  const width = document.documentElement.clientWidth
  if (document.documentElement.scrollWidth > width + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${width})`)
  for (const el of document.querySelectorAll<HTMLElement>(`${root} *`)) {
    if (el.closest('[aria-hidden="true"], .sr-only, svg')) continue
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2 || getComputedStyle(el).visibility !== 'visible') continue
    const name = `${el.tagName.toLowerCase()}.${el.className.toString().split(' ').filter((c) => c.startsWith('af-')).join('.')}`
    let scroller = false
    for (let p = el.parentElement; p && !scroller; p = p.parentElement) scroller = /auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1
    if (!scroller && (r.right > width + 1 || r.left < -1) && r.left < width) out.push(`${name} past the edge`)
    const cs = getComputedStyle(el)
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue!.trim())
    if (ownText && cs.overflowX === 'hidden' && cs.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 1) out.push(`${name} "${el.textContent!.trim().slice(0, 30)}" cut off`)
  }
  return [...new Set(out)]
}, root)

const added = (now: string[], before: string[]) => {
  const known = new Set(before.map((s) => s.replace(/ [\d.]+$/, '')))
  return now.filter((s) => !known.has(s.replace(/ [\d.]+$/, '')))
}

// Sample data only: no request may reach a data route, which would also make a dev server compile each one.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }))
  // The new member's guide (CoreWelcomeTour) opens when it likes and pushes the page down; this viewer has closed it.
  await page.addInitScript(() => window.localStorage.setItem('af-core-welcome-v1', 'done'))
})

for (const type of (process.env.SKIN_FIT_TYPES ?? 'pirate,redraft').split(',')) {
  for (const mode of ['dark', 'light'] as const) {
    test(`${type}, ${mode}: every skin can be read and fits`, async ({ page }) => {
      const findings: string[] = []
      const before: Record<string, string[]> = {}
      for (const skin of [null, ...LEAGUE_CUSTOM_SKINS]) {
        await page.setViewportSize({ width: 1280, height: 800 })
        await open(page, type, skin, mode)
        for (const [width, height] of CONTRAST_SIZES) {
          await page.setViewportSize({ width, height })
          await page.waitForTimeout(150)
          const now = await unreadable(page)
          if (skin === null) before[`c${width}`] = now
          else findings.push(...added(now, before[`c${width}`]!).map((f) => `${skin} ${width}px contrast: ${f}`))
        }
        for (const [device, width, height] of SIZES) {
          await page.setViewportSize({ width, height })
          await page.waitForTimeout(60)
          const now = await misfits(page)
          if (skin === null) before[`f${width}x${height}`] = now
          else findings.push(...added(now, before[`f${width}x${height}`]!).map((f) => `${skin} ${device} ${width}x${height}: ${f}`))
        }
      }
      expect(findings.join('\n')).toBe('')
    })
  }
}

// Where an imported league's skin is picked: its settings on /core, and the /league page's settings window. As its
// commissioner, without the plan (locked skins), and as a member.
test.describe('on a touch screen, where buttons grow to 44px', () => {
  test.use({ hasTouch: true })
  for (const mode of ['dark', 'light'] as const) for (const screen of ['settings', 'window'] as const) {
    test(`the picker, ${screen}, ${mode}: can be read, fits, and is big enough to tap`, async ({ page }) => {
      const findings: string[] = []
      for (const [who, canEdit, plan] of [['commissioner', true, true], ['no plan', true, false], ['member', false, false]] as const) {
        const skin = plan ? 'cyberpunk' : null
        await page.route('**/api/league/settings?**', (route) => route.fulfill({ json: {
          canEdit, hasAfCommissionerSub: plan, settings: null, settingsSnapshot: skin ? { af_league_skin: skin } : {},
          league: { id: 'L1', name: 'Kingdom North', platform: 'sleeper', sport: 'NFL', season: 2026, teamCount: 12, leagueType: 'pirate', teams: [] },
        } }))
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.context().addCookies([{ name: 'af_mode', value: mode, url: test.info().project.use.baseURL! }])
        await page.goto(`/e2e/core-league-skin?type=pirate&screen=${screen}${skin ? `&custom=${skin}` : ''}`, { waitUntil: 'load' })
        const root = screen === 'settings' ? '#af-lsh-skin' : '[data-testid="league-settings-skin"]'
        const card = page.locator(root)
        if (screen === 'settings') {
          // My Settings opens first, and a tab pressed before the page is ready does nothing.
          await expect(async () => {
            await page.getByRole('tab', { name: /League Setup/ }).click()
            await expect(card).toBeVisible({ timeout: 2_000 })
          }).toPass({ timeout: 120_000 })
          // A member is told the look and has the switch; a commissioner opens the skins.
          if (canEdit) {
            await card.getByRole('button', { name: 'Change skin' }).click()
            await card.getByTestId('league-settings-skin').waitFor({ timeout: 120_000 })
          }
        } else {
          // The window scrolls inside itself; let it grow so one photo holds the whole card.
          await page.addStyleTag({ content: '[role="dialog"]{max-height:none!important}' })
        }
        // The words come with the language file, after the card itself.
        if (canEdit || screen === 'window') await card.getByText('A skin changes the background').waitFor({ timeout: 120_000 })
        await card.getByText('Show league skins').waitFor({ timeout: 120_000 })
        await page.evaluate(() => document.fonts.ready)
        for (const [width, height] of [[280, 653], ...CONTRAST_SIZES] as const) {
          // Tall where the card is short or scrolls in a window, so the bars at the edges of the screen cover none of it.
          await page.setViewportSize({ width, height: screen === 'window' || !canEdit ? 2600 : height })
          await page.waitForTimeout(150)
          const at = `${who} ${width}px`
          findings.push(...(await unreadable(page, root, screen === 'settings' && !canEdit ? 4 : 15)).map((f) => `${at} contrast: ${f}`))
          findings.push(...(await misfits(page, root)).map((f) => `${at}: ${f}`))
          findings.push(...(await card.locator('button, a, summary').evaluateAll((els) => els
            .map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width && (r.width < 43.5 || r.height < 43.5))
            .map(({ el, r }) => `${el.textContent!.trim().slice(0, 30)} is ${Math.round(r.width)}x${Math.round(r.height)}`))).map((f) => `${at}: ${f}`))
        }
      }
      expect(findings.join('\n')).toBe('')
    })
  }
})

// The checks above must be able to fail: plant one word nobody can read and one box past the edge.
test('the check sees a planted fault', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, 'pirate', 'cyberpunk', 'dark')
  const clean = { read: await unreadable(page), fit: await misfits(page) }
  await page.evaluate(() => {
    const p = document.createElement('p')
    p.textContent = 'planted grey on black'
    p.style.cssText = 'color:#333;background:#000;font-size:14px;width:200px'
    const box = document.createElement('div')
    box.className = 'af-planted'
    box.style.cssText = 'position:relative;left:300px;width:200px;height:20px;background:red'
    document.querySelector('.af-lh-head')!.after(p, box)
  })
  expect(added(await unreadable(page), clean.read).join()).toContain('planted grey on black')
  expect(added(await misfits(page), clean.fit).join()).toContain('af-planted')
})
