/**
 * Owner, 2026-12-20: "show the bubble on league pages on phones too". League-first had hidden the chat bubble
 * on phones; it now shows, lifted above the league chat bar pinned over the tab bar.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { pinnedBarClearance } from '@/components/core-app/comms/useDraggableLauncher'

const shellCss = () => readFileSync(resolve(process.cwd(), 'components/core-app/af-core-shell.css'), 'utf8').replace(/\r\n/g, '\n')

/** Every rule (selector list + body) whose selector names `needle`, across the file. */
function rulesNaming(css: string, needle: string): { selector: string; body: string }[] {
  const out: { selector: string; body: string }[] = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(css.replace(/\/\*[\s\S]*?\*\//g, '')))) {
    if (m[1]!.includes(needle)) out.push({ selector: m[1]!.trim(), body: m[2]! })
  }
  return out
}

describe('league-first shows the chat bubble on phones', () => {
  it('no league-first rule hides the bubble', () => {
    for (const r of rulesNaming(shellCss(), '.af-cm-launch')) {
      if (!r.selector.includes('league-first')) continue
      expect(r.body, r.selector).not.toMatch(/display:\s*none/)
    }
  })

  it('where the chat bar is pinned, the bubble sits above it, in a top-level phone query', () => {
    const css = shellCss()
    const sel = ".af-core.af-shell[data-league-first='true']:has(> .af-lf-chatbar) .af-cm-launch"
    const at = css.indexOf(sel)
    expect(at).toBeGreaterThan(-1)
    const start = css.lastIndexOf('@media', at)
    expect(css.slice(start, css.indexOf('{', start) + 1)).toBe('@media (max-width: 720px) {')
    const before = css.slice(0, start).replace(/\/\*[\s\S]*?\*\//g, '')
    expect((before.match(/\{/g) ?? []).length).toBe((before.match(/\}/g) ?? []).length)
    const rule = rulesNaming(css, sel).find((r) => r.selector === sel)!
    // tab bar + the bar's 18px offset + its ~68px height + a 12px gap.
    expect(rule.body).toMatch(/bottom:\s*calc\(var\(--af-tabbar-height[^;]*\+ 18px \+ 68px \+ 12px\)/)
  })
})

describe('pinnedBarClearance — a dragged bubble stays above the pinned chat bar', () => {
  afterEach(() => { document.body.innerHTML = '' })

  const mount = (inline: boolean, top = 700) => {
    document.body.innerHTML = inline
      ? '<div class="af-shell"><div class="af-finder-chat"><button class="af-lf-chatbar"></button></div></div>'
      : '<div class="af-shell"><button class="af-lf-chatbar" style="position: fixed"></button></div>'
    const bar = document.querySelector<HTMLElement>('.af-lf-chatbar')!
    bar.getBoundingClientRect = () => ({ top, bottom: top + 68, height: 68, left: 8, right: 382, width: 374, x: 8, y: top, toJSON: () => ({}) })
  }

  it('clears the pinned bar by 12px', () => {
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true })
    mount(false, 700)
    expect(pinnedBarClearance()).toBe(844 - 700 + 12)
  })

  it('is 0 with no bar, or with the bar drawn inline (Player Finder)', () => {
    expect(pinnedBarClearance()).toBe(0)
    mount(true)
    expect(pinnedBarClearance()).toBe(0)
  })
})
