import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Two owner decisions from the chat live test (2026-09-25):
 *   - "Full-screen on phones": the chat drawer was an inset card on a phone (page showing around it);
 *   - "Move the tour card": the welcome tour sat on top of the chat bubble, so it could not be tapped.
 *
 * Geometry was measured in Chromium, before and after, at 390x844, 375x667, 820x1180 and 1280x800:
 * phones went from [19,16,354,810] with a 26px radius to [0,0,390,844] with none; tablet and desktop
 * were byte-identical. The welcome guide now sits in document flow at every width, so it cannot
 * cover the content it is introducing or the chat entry point.
 * jsdom applies no media queries, so these pin the rules that produced that — anchored to line
 * starts, so a comment ABOUT a rule cannot satisfy them.
 */

const comms = readFileSync(join(process.cwd(), 'components/core-app/af-comms.css'), 'utf8')
const tour = readFileSync(join(process.cwd(), 'components/core-app/core-welcome-tour.css'), 'utf8')

describe('chat is the whole screen on a phone', () => {
  const layer = comms.slice(comms.lastIndexOf('── Phones: chat is the whole screen ──'))
  const phone = layer.slice(layer.indexOf('@media (max-width: 520px)'))

  it('is the last word in the stylesheet, so no earlier inset-card layer wins', () => {
    expect(comms.lastIndexOf('── Phones: chat is the whole screen ──')).toBeGreaterThan(comms.lastIndexOf('── A short screen'))
    expect(phone.length).toBeGreaterThan(0)
  })

  it('pins the dialog edge to edge with no border or radius', () => {
    const block = phone.slice(phone.indexOf("  .af-cm[data-mode='overlay'] {"), phone.indexOf('  }', phone.indexOf("  .af-cm[data-mode='overlay'] {")))
    for (const rule of ['top: 0;', 'right: 0;', 'bottom: 0;', 'left: 0;', 'width: 100%;', 'border: 0;', 'border-radius: 0;', 'max-height: none;']) {
      expect(block).toContain(rule)
    }
  })

  it('keeps the notch and home bar off the header and footer', () => {
    expect(phone).toMatch(/^\s+\.af-cm\[data-mode='overlay'\] \.af-cm-head \{ padding-top: max\(10px, env\(safe-area-inset-top/m)
    expect(phone).toMatch(/^\s+\.af-cm\[data-mode='overlay'\] \.af-cm-foot \{ padding-bottom: calc\(8px \+ env\(safe-area-inset-bottom/m)
  })

  it('with the keyboard up, fills the visible region with no margins', () => {
    expect(phone).toMatch(/^\s+\.af-cm\[data-mode='overlay'\]\[data-keyboard='open'\] \{$/m)
    expect(phone).toContain('top: var(--af-comms-vv-top, 0px);')
    expect(phone).toContain('height: var(--af-comms-vh, 100dvh);')
  })
})

/*
 * Owner's screenshot, 2026-12-23: 76px of nothing under the message box on an iPhone. The full-screen
 * drawer pads itself for the home bar, and the box, the footer and the header each padded again
 * (34 + 34 + 8). Measured in Chromium with a 34px inset: 76px before, 42px after; 40px and 6px above a
 * keyboard. In `.af-core` on a phone the drawer owns the insets, so nothing inside it may name one.
 */
describe('the home bar and notch are allowed for once', () => {
  const layer = comms.slice(comms.lastIndexOf("── The phone's home bar is allowed for once ──"))
  const rules = layer.slice(layer.indexOf('@media (max-width: 720px)'))

  it('the drawer is the part that pads for them', () => {
    expect(comms).toMatch(
      /^\s+\.af-core \.af-cm\[data-mode='overlay'\] \{[^}]*padding-top: env\(safe-area-inset-top, 0px\); padding-bottom: env\(safe-area-inset-bottom, 0px\)/m,
    )
  })

  it('the message box, footer and header keep only their own spacing', () => {
    expect(rules).toContain("[data-testid='league-chat-composer'],")
    expect(rules).toMatch(/^\s+\.af-core \.af-cm\[data-mode='overlay'\] \.af-cm-foot \{ padding-bottom: 8px; \}$/m)
    expect(rules).toMatch(/^\s+\.af-core \.af-cm\[data-mode='overlay'\] \.af-cm-head \{ padding-top: 10px; \}$/m)
    expect(rules).not.toContain('env(safe-area')
  })

  it('leaves no room for a home bar the keyboard is covering', () => {
    expect(rules).toMatch(/^\s+\.af-core \.af-cm\[data-mode='overlay'\]\[data-keyboard='open'\] \{ padding-bottom: 0; \}$/m)
  })
})

describe('the welcome tour stays out of the chat bubble and page controls', () => {
  const base = tour.slice(tour.indexOf('.af-welcome {'), tour.indexOf('}', tour.indexOf('.af-welcome {')))
  const phoneStart = tour.indexOf('@media (max-width: 720px)')
  const phone = tour.slice(phoneStart, tour.indexOf('}', tour.indexOf('.af-welcome {', phoneStart)))

  it('stays in page flow on desktop, tablet and phones', () => {
    expect(base).toMatch(/^\s+position: relative;$/m)
    expect(base).toMatch(/^\s+width: 100%;$/m)
    expect(base).toMatch(/^\s+margin-bottom: 18px;$/m)
    expect(base).not.toMatch(/^\s+(?:position: fixed|bottom:|right:)/m)
    expect(phone).toContain('position: relative;')
    expect(phone).toContain('bottom: auto;')
    expect(phone).toContain('right: auto;')
  })

  it('does not stack above the top-bar dropdowns that open over it', () => {
    expect(base).not.toMatch(/^\s+z-index:/m)
    expect(phone).not.toMatch(/^\s+z-index:/m)
  })

  it('no longer uses the fixed corner offsets that put it on the bubble', () => {
    expect(base).not.toMatch(/^\s+bottom: 24px;$/m)
    expect(phone).not.toContain('bottom: calc(82px')
  })

  it('lets the full guide scroll with the page on a phone', () => {
    expect(phone).toContain('max-height: none;')
    expect(phone).toContain('margin-bottom: 18px;')
  })
})
