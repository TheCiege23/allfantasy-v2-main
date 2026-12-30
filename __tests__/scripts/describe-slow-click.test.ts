import { describe, expect, it } from 'vitest'
import { describeSlowClick } from '../../scripts/lib/describe-slow-click.mjs'

const event = (startTime: number, duration: number, processingStart: number, processingEnd: number) => ({
  startTime,
  duration,
  processingStart,
  processingEnd,
})

describe('describeSlowClick', () => {
  it('counts the click handler, although the longest event is the empty one before it', () => {
    // pointerover starts first and does nothing; the click in the same frame does the work.
    const [parts] = describeSlowClick([event(700, 320, 701, 701), event(702, 312, 710, 830)])
    expect(parts).toBe('- INP parts (click 700 ms after navigation): waiting 1 ms, handling 129 ms, painting 190 ms')
  })

  it('shows a click that waited for the page to finish starting', () => {
    const [parts] = describeSlowClick([event(500, 304, 760, 770)])
    expect(parts).toContain('waiting 260 ms, handling 10 ms, painting 34 ms')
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
    expect(describeSlowClick([event(1000, 240, 1100, 1110)], [frame(100), frame(980), frame(5000)]).slice(1)).toEqual([
      '  - long frame at 980 ms: 200 ms, styles and layout 50 ms',
      '    - 90 ms B (main.js)',
      '    - 20 ms A (inline)',
    ])
  })

  it('says so when no slow click was recorded', () => {
    expect(describeSlowClick([])).toEqual(['- INP parts: no slow click was recorded'])
  })
})
