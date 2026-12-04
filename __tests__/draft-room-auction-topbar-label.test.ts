/**
 * NFL auction pass (2026-11-29): an auction has no rounds, so the top bar's "2.04 #14" read as a snake pick. In an
 * auction it says which player up for bid this is ("Nomination 14"); snake and linear keep round.pick and #overall.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = readFileSync(resolve(process.cwd(), 'components/app/draft-room/DraftRoomPageClient.tsx'), 'utf8')

describe('draft room top bar: the pick label by draft type', () => {
  it('an auction shows "Nomination N" and no #overall chip', () => {
    expect(src).toMatch(/pickLabel=\{currentPick \? \(String\(session\.draftType\)\.toLowerCase\(\) === 'auction' \? `Nomination \$\{currentPick\.overall\}` : currentPick\.pickLabel \?\? null\) : null\}/)
    expect(src).toMatch(/overallPickNumber=\{String\(session\.draftType\)\.toLowerCase\(\) === 'auction' \? null : \(currentPick\?\.overall \?\? null\)\}/)
  })
})
