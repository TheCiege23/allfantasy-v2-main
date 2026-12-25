import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The conversation is also shown outside its own window: the draft room's chat, and the league page's
 * chat, DMs and Huddles (`.af-cm-embed`). The visual pass of 2026-12-20 put every filled colour (your
 * bubbles, send, polls) on `.af-cm[data-mode]`, and those four boxes had no `data-mode`, so your own
 * messages lost their bubble there. In a zombie league's light mode they were black on a black picture.
 */
const ROOT = process.cwd()
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const COMMS = strip(read('components/core-app/af-comms.css'))
const REDRAFT = strip(read('components/chat/redraft-chat.css'))
const CHANNELS = strip(read('components/chat/league-chat-channels.css'))
const ZOMBIE = strip(read('components/league/native/zombie-workspace.css'))

function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`
    if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') ? [] : sources(p)
    return e.name.endsWith('.tsx') ? [p] : []
  })
}
/** The body of the rule with exactly this selector; '' when there is none, so each check fails by itself. */
function rule(css: string, selector: string): string {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1].trim().replace(/\s+/g, ' ') === selector) return m[2]
  return ''
}
const decl = (body: string, prop: string) => body.match(new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*([^;]+)`))?.[1].trim() ?? ''

type Rgb = [number, number, number]
const hex = (v: string): Rgb => {
  const h = v.match(/#([0-9a-f]{6})\b/i)![1]
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb
}
const lum = (c: Rgb) => {
  const [r, g, b] = c.map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('a chat shown outside its own window has the colours', () => {
  const embeds = ['components', 'app'].flatMap(sources).flatMap((p) =>
    [...read(p).matchAll(/<\w+[^>]*className="[^"]*\baf-cm-embed\b[^"]*"[^>]*>/g)].map((m) => ({ p, tag: m[0] })),
  )
  it('found the four boxes (a scan that matched nothing would pass everything)', () => {
    expect(embeds.map((e) => e.p).sort()).toEqual([
      'components/app/draft-room/DraftChatPanel.tsx',
      'components/app/draft-room/DraftChatPanel.tsx',
      'components/chat/LeagueChatPanel.tsx',
      'components/chat/LeagueChatPanel.tsx',
    ])
  })
  it.each(embeds.map((e) => [e.p, e.tag]))('%s: %s names its layout', (_p, tag) => {
    expect(tag).toMatch(/\bdata-mode="embed"/)
  })
  it('every colour the chat uses with no fallback is set on .af-cm[data-mode]', () => {
    const block = rule(COMMS, '.af-cm[data-mode]')
    const used = new Set([...COMMS.matchAll(/var\((--cm-[a-z-]+)\)/g)].map((m) => m[1]))
    expect(used.size).toBeGreaterThan(8)
    for (const t of used) expect(decl(block, t), t).not.toBe('')
  })
})

describe("the league page's own themes reach the filled controls", () => {
  it('redraft: the sport colour, with the ink measured on it', () => {
    const body = rule(REDRAFT, '.nl-workspace[data-format=redraft][data-sport] .rdc .af-cm')
    expect(decl(body, '--cm-a')).toBe('var(--rd-accent-text)')
    expect(decl(body, '--cm-b')).toBe('var(--rd-accent)')
    expect(decl(body, '--cm-on')).toBe('var(--rd-accent-ink)')
  })
  it('dynasty: gold, with ink that clears 4.5:1 on both ends of the fill', () => {
    const body = rule(CHANNELS, '[data-dynasty-background=true] .af-cm.af-cm-embed[data-mode]')
    for (const stop of ['--cm-a', '--cm-b']) {
      expect(contrast(hex(decl(body, stop)), hex(decl(body, '--cm-on'))), stop).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('dynasty: your bubble is a solid colour its words can be read on, whatever is behind it', () => {
    const body = rule(CHANNELS, "[data-dynasty-background=true] .af-cm-row[data-mine='true'] .af-cm-bubble")
    const mix = decl(body, 'background').match(/^color-mix\(in srgb, (var\([^)]*\)) (\d+)%, (var\([^)]*\))\)$/)
    expect(mix, decl(body, 'background')).not.toBeNull()
    const [over, under, share] = [hex(mix![1]), hex(mix![3]), Number(mix![2]) / 100]
    const fill = over.map((c, i) => c * share + under[i] * (1 - share)) as Rgb
    expect(contrast(fill, hex(decl(body, 'color')))).toBeGreaterThanOrEqual(4.5)
  })
})

describe('light mode: words on a picture that stays dark keep the light ink', () => {
  const ON_PICTURE = ':is(.af-cm-msg-author, .af-cm-meta, .af-cm-seenby, .af-cm-day)'
  it.each([
    ['dynasty', CHANNELS, `html[data-mode='light'] [data-dynasty-background=true] [data-testid=league-chat-conversation] ${ON_PICTURE}`, '#0a1018'],
    ['zombie', ZOMBIE, `html[data-mode='light'] .nl-workspace[data-format=zombie] [data-testid=league-chat-conversation] .af-cm-thread ${ON_PICTURE}`, '#081513'],
  ])('%s: names, times and the day', (_name, css, selector, ground) => {
    const body = rule(css, selector)
    for (const t of ['--text', '--text2', '--muted', '--faint']) {
      expect(decl(body, t), t).not.toBe('')
      expect(contrast(hex(decl(body, t)), hex(ground)), t).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('the message box shows focus once', () => {
  it('drops the square outline on the text and marks the rounded field instead', () => {
    expect(decl(rule(COMMS, '.af-cm .af-chat-box textarea:focus-visible'), 'outline')).toBe('none')
    expect(decl(rule(COMMS, '.af-cm .af-chat-box:has(textarea:focus-visible)'), 'border-color')).toContain('var(--accent)')
  })
})
