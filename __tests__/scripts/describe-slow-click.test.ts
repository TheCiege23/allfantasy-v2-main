import { describe, expect, it } from 'vitest'
import { describeSlowClick } from '../../scripts/lib/describe-slow-click.mjs'

const event = (
  name: string,
  startTime: number,
  duration: number,
  processingStart: number,
  processingEnd: number,
  interactionId = 1,
) => ({ name, startTime, duration, processingStart, processingEnd, interactionId })

describe('describeSlowClick', () => {
  it('counts the click handler, although the longest event is the empty one before it', () => {
    // pointerover starts first and does nothing; the click in the same frame does the work.
    const [parts, real] = describeSlowClick([event('pointerover', 700, 320, 701, 701, 0), event('click', 702, 312, 710, 830)])
    expect(parts).toBe(
      '- Slowest event (pointerover, not a real interaction, 700 ms after navigation): 320 ms = waiting 1 ms, handling 129 ms, painting 190 ms',
    )
    expect(real).toBe(
      '- Slowest real interaction (click, 702 ms after navigation): 312 ms = waiting 8 ms, handling 120 ms, painting 184 ms',
    )
  })

  it('separates an event from the page starting up from the click that came later', () => {
    const [parts, real] = describeSlowClick([event('pointerenter', 72, 112, 181, 181, 0), event('click', 900, 40, 902, 910)])
    expect(parts).toContain('pointerenter, not a real interaction, 72 ms after navigation): 112 ms = waiting 109 ms')
    expect(real).toContain('click, 900 ms after navigation): 40 ms = waiting 2 ms, handling 8 ms, painting 30 ms')
  })

  it('never prints a negative time when the browser rounded the duration down', () => {
    expect(describeSlowClick([event('pointerover', 214, 248, 464, 464, 0)])[0]).toContain(
      '248 ms = waiting 248 ms, handling 0 ms, painting 0 ms',
    )
  })

  it('says so when nothing slow was a real interaction', () => {
    expect(describeSlowClick([event('pointerenter', 72, 112, 181, 181, 0)])[1]).toBe(
      '- Slowest real interaction: none took 16 ms or more',
    )
  })

  it('lists only the frames the click overlapped, with their longest scripts', () => {
    const frame = (startTime: number) => ({
      startTime,
      duration: 200,
      styleAndLayoutStart: startTime + 150,
      scripts: [
        { duration: 20, invoker: 'A', source: '' },
        { duration: 90, invoker: 'B', source: 'http://x/_next/static/chunks/main.js?v=1' },
      ],
    })
    expect(describeSlowClick([event('click', 1000, 240, 1100, 1110)], [frame(100), frame(980), frame(5000)]).slice(2)).toEqual([
      '  - long frame at 980 ms: 200 ms, styles and layout 50 ms',
      '    - 90 ms B (main.js)',
      '    - 20 ms A (inline)',
    ])
  })

  it('says so when no slow event was recorded', () => {
    expect(describeSlowClick([])).toEqual(['- Slowest event: no slow event was recorded'])
  })
})
