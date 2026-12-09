import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { parseNflDraftDeclarationTracker } from '@/lib/devy/nflDraftDeclarationTracker'

const tracker = `
  <h2>Draft eligibility Q&amp;A</h2><h3>School</h3><ul><li>Namesake, WR</li></ul>
  <h2>Prospects who intend to enter the 2027 NFL Draft</h2>
  <div><h4>EXAMPLE STATE</h4><ul><li><a href="https://example.invalid">Sam O&#39;Neil, WR</a></li><li>Narrative only.</li></ul></div>
  <h4>EXAMPLE TECH</h4><ul><li><a href="https://example.invalid">Alex Doe, LB</a></li></ul>
  <h2>Related Content</h2><h4>Example State</h4><ul><li>Wrong List, QB</li></ul>
`

it('accepts only player entries inside the article’s draft tracker and decodes their names', () => {
  expect(parseNflDraftDeclarationTracker(tracker, 2027)).toEqual([
    { school: 'EXAMPLE STATE', name: "Sam O'Neil", position: 'WR' },
    { school: 'EXAMPLE TECH', name: 'Alex Doe', position: 'LB' },
  ])
  expect(parseNflDraftDeclarationTracker(tracker, 2028)).toEqual([])
})
