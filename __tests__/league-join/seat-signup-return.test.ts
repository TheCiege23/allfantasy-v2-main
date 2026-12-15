import { describe, expect, it } from 'vitest'
import { signupSeatReturnPath } from '@/lib/league-join/joinLanding'

describe('verification email after a seat invitation', () => {
  const seat = '/join?code=TEAM42&team=roster-01234'
  it('preserves only the local invitation, removing automatic join and tracking', () => {
    expect(signupSeatReturnPath(seat)).toBe(seat)
    expect(signupSeatReturnPath('/join?go=1&team=roster-01234&src=chat&code=TEAM42&callbackUrl=//example.com')).toBe(
      seat,
    )
  })
  it.each([
    undefined,
    null,
    5,
    {},
    ['/join'],
    '/import',
    '/join?code=TEAM42',
    '/join?team=roster-01234',
    '/join?code=TEAM42&team=short',
    '/join?code=x%2Fy&team=roster-01234',
    seat + '%0a',
    'https://example.com' + seat,
    '//example.com' + seat,
    seat + '#fragment',
    seat + '&team=roster-12345',
    seat + '&code=ANOTHER',
    seat + '&extra=' + 'a'.repeat(512),
  ])('ignores malformed or unrelated input %j', (value) => {
    expect(signupSeatReturnPath(value)).toBeNull()
  })
})
