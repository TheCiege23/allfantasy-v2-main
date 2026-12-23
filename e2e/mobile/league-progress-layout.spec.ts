import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, expect } from '@playwright/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ProgressPill } from '../../components/core-app/LeagueProgress'
import type { Progress } from '../../lib/core-app/leagueProgress'

const core = resolve(__dirname, '../../components/core-app')
const css = ['af-core-boards', 'af-dash-triage', 'af-portfolio']
  .map(file => readFileSync(resolve(core, file + '.css'), 'utf8')).join('\n')
const results: Progress[] = [
  { format: 'redraft', state: 'playing', label: 'Bowl 1st Round' },
  { format: 'survivor', state: 'out', label: 'Voted Out', detail: 'Week 12' },
  { format: 'big_brother', state: 'out', label: 'Evicted', detail: 'Week 9' },
  { format: 'guillotine', state: 'out', label: 'Chopped', detail: 'Week 2' },
  { format: 'tournament', state: 'out', label: 'Eliminated' },
  { format: 'dynasty', state: 'bye', label: 'Bye Week' },
  { format: 'keeper', state: 'active', label: 'Team Unlinked' },
]

// Render the production pill in the constrained columns that previously lost
// results. The home card reserves space for an avatar and an action button.
function panels(value: Progress) {
  const pill = renderToStaticMarkup(createElement(ProgressPill, { value }))
  const name = 'An unusually long winter fantasy championship league name'
  return `
    <section class="af-bd"><div class="af-bd-rows af-bd-rows--compact">
      <a class="af-bd-row"><span style="flex:none;width:24px"></span>
        <span class="af-bd-league"><strong class="af-bd-name">${name}</strong>${pill}</span>
        <span style="flex:none;width:130px">112.5 vs 110.4</span>
      </a>
    </div></section>
    <div class="af-triage-fix" style="width:calc(100% - 100px)">
      <a class="af-triage-fix-league"><span class="af-triage-league-platform">NFL</span>
        <span class="af-triage-fix-name">${name}</span>${pill}<span class="af-triage-slot">WR</span>
      </a>
    </div>
    <section class="af-pfb"><div class="af-pfb-action"><span>Review</span><span class="af-pfb-action-main">
      <a class="af-pfb-action-name"><span class="af-pfb-league-name">${name}</span>${pill}</a>
    </span><span>Open</span></div>
    <a class="af-pfb-league-chip"><span class="af-pfb-plat">Sleeper</span>
      <span class="af-pfb-league-name">${name}</span>${pill}</a>
    <button class="af-pfb-change"><span class="af-pfb-result">
      <span class="af-pfb-change-name">${name}</span>${pill}</span>
      <span class="af-pfc-spark"></span><span>123</span><span>+5%</span>
    </button></section>`
}

for (const width of [320, 390, 1440]) {
  test('league progress stays inside home, weekly and portfolio rows at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">
      <style>*{box-sizing:border-box}body{margin:0;padding:16px;font:14px system-ui}${css}</style>
      <main class="af-core">${results.map(panels).join('')}</main>`)
    const badges = page.locator('[data-league-progress]')
    await expect(badges).toHaveCount(results.length * 5)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const failures = await badges.evaluateAll(nodes => nodes.flatMap(node => {
      const pill = node as HTMLElement
      const rect = pill.getBoundingClientRect()
      const parent = pill.parentElement!
      const box = parent.getBoundingClientRect()
      const fits = rect.width > 0 && rect.height > 0 && rect.left >= box.left - 1 &&
        rect.right <= Math.min(innerWidth, box.right) + 1 && pill.scrollWidth <= pill.clientWidth + 1 &&
        rect.bottom <= box.bottom + 1 && rect.top >= box.top - 1
      return fits ? [] : [parent.className + ' / ' + pill.title]
    }))
    expect(failures).toEqual([])
  })
}

// The pill sets its own size, so this is the size a row gets unless a stylesheet overrides it. No stylesheet
// should: every row that shows the pill has room for it at 12px (e2e/fit/league-progress-everywhere.fit.ts).
test('league progress text is at least 12px', async ({ page }) => {
  await page.setContent(`<main class="af-core">${results.map(panels).join('')}</main>`)
  const sizes = await page.locator('[data-league-progress]')
    .evaluateAll(nodes => nodes.map(node => parseFloat(getComputedStyle(node).fontSize)))
  expect(sizes).toHaveLength(results.length * 5)
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12)
})
