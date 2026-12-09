import { describe, expect, it } from 'vitest'
import { hasHordeTakenOver, isAfterHordeTakeover } from '@/lib/zombie/hordeTakeover'

describe('Horde takeover', () => {
  it('requires a Zombie and an entirely converted field', () => {
    expect(hasHordeTakenOver([])).toBe(false)
    expect(hasHordeTakenOver(['Whisperer'])).toBe(false)
    expect(hasHordeTakenOver(['Whisperer', 'Zombie', 'Survivor'])).toBe(false)
    expect(hasHordeTakenOver(['Whisperer', 'Zombie', 'Revived Survivor'])).toBe(false)
    expect(hasHordeTakenOver(['Whisperer', 'Zombie', 'Zombie'])).toBe(true)
    expect(hasHordeTakenOver(['Zombie', 'Zombie'])).toBe(true)
  })
  it('allows settlement of the takeover week itself', () => {
    expect(isAfterHordeTakeover(null, 7)).toBe(false)
    expect(isAfterHordeTakeover(7, 6)).toBe(false)
    expect(isAfterHordeTakeover(7, 7)).toBe(false)
    expect(isAfterHordeTakeover(7, 8)).toBe(true)
  })
})
