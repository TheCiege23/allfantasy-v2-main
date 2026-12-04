/**
 * Best ball audit item J (2026-12-04): five best ball Chimmy tools were placeholders that no screen called.
 *
 * `grade` returned "B" for every line of every roster and saved it to BestBallAIInsight; `leverage`, `power-rankings`,
 * `weekly-health` and `storyline` returned fixed "Preview only ... not production-ready" text. All five sat behind
 * the paid gate, so anything that ever called them would have charged for a canned answer. They were deleted, not
 * wired: wiring them would have put that canned answer on a screen.
 *
 * These checks keep it that way: no best ball file ships placeholder text, and the deleted tools stay deleted until
 * someone builds a real one (and removes it from the list below on purpose).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')

function sourceFiles(dir: string): string[] {
  const abs = join(ROOT, dir)
  if (!existsSync(abs)) return []
  return readdirSync(abs).flatMap((name) => {
    const rel = `${dir}/${name}`
    if (statSync(join(ROOT, rel)).isDirectory()) return sourceFiles(rel)
    return /\.(ts|tsx)$/.test(name) ? [rel] : []
  })
}

const PLACEHOLDER = /preview only|not production-ready|non-production stub/i

describe('best ball Chimmy tools (audit item J)', () => {
  it('no best ball route or module ships placeholder text', () => {
    const files = [...sourceFiles('app/api/bestball'), ...sourceFiles('lib/bestball')]
    expect(files.length).toBeGreaterThan(20)
    const offenders = files.filter((f) => PLACEHOLDER.test(readFileSync(join(ROOT, f), 'utf8')))
    expect(offenders).toEqual([])
  })

  it('the five deleted placeholder tools stay deleted', () => {
    const deleted = [
      'app/api/bestball/ai/grade/route.ts',
      'app/api/bestball/ai/leverage/route.ts',
      'app/api/bestball/ai/power-rankings/route.ts',
      'app/api/bestball/ai/storyline/route.ts',
      'app/api/bestball/ai/weekly-health/route.ts',
      'lib/bestball/ai/rosterGrader.ts',
      'lib/bestball/ai/tournamentLeverage.ts',
      'lib/bestball/ai/powerRankings.ts',
      'lib/bestball/ai/weeklyHealthReport.ts',
      'lib/bestball/ai/storylineGenerator.ts',
    ]
    expect(deleted.filter((f) => existsSync(join(ROOT, f)))).toEqual([])
  })

  it('the real draft engine stays', () => {
    expect(existsSync(join(ROOT, 'lib/bestball/ai/draftAssistant.ts'))).toBe(true)
    expect(existsSync(join(ROOT, 'app/api/bestball/ai/draft-rec/route.ts'))).toBe(true)
  })
})
