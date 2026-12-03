import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Browser code imports lib/redraft/weeklyStoryline.ts for the pure story builder. On 2026-12-03 a chat poster added
 * there (even behind a dynamic import) pulled lib/league-chat/chimmyMoments.ts, which is 'server-only', into a client
 * bundle, and `next build` failed every production deploy. Neither the typecheck nor any unit test could see it.
 * The poster now lives in ./weeklyStorylineChat.ts. This pins the split.
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

describe('weekly storyline stays safe to import in the browser', () => {
  it('does not import chat posting or any server-only module', () => {
    const s = src('lib/redraft/weeklyStoryline.ts')
    expect(s).not.toMatch(/chimmyMoments/)
    expect(s).not.toMatch(/^\s*import\s+['"]server-only['"]/m)
    expect(s).not.toMatch(/import\(\s*['"]@\/lib\/league-chat\//)
  })

  it('the chat poster lives in its own server-only file', () => {
    const s = src('lib/redraft/weeklyStorylineChat.ts')
    expect(s).toMatch(/^import 'server-only'/m)
    expect(s).toMatch(/export async function postNativeWeeklyStorylineToChat/)
  })
})
