/**
 * The home's other cards wait for its headline (lib/core-app/headlineFirst.ts): their reads start once the headline has
 * been drawn and written out, at once when there is nothing to draw yet, and on their own after the maximum wait.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHeadlineGate, HEADLINE_FIRST_MAX_WAIT_MS, openHeadlineGate } from '@/lib/core-app/headlineFirst'

afterEach(() => vi.useRealTimers())

const never = () => new Promise<never>(() => {})
const turns = async (count: number) => {
  for (let i = 0; i < count; i += 1) await new Promise<void>((resolve) => setImmediate(resolve))
}

describe('the other cards wait for the headline', () => {
  it('starts nothing while the headline has its answer but is not drawn, then starts once it is', async () => {
    const gate = createHeadlineGate()
    const load = vi.fn(async () => 'cards')
    const started = gate.after(load)
    gate.waitsFor(Promise.resolve('checked'), Promise.resolve(null))
    await turns(30)
    expect(load, 'the answer is ready, but nobody has drawn it').not.toHaveBeenCalled()

    gate.drawn()
    await turns(1)
    expect(load, 'drawn, but still on its way out').not.toHaveBeenCalled()
    await expect(started).resolves.toBe('cards')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('waits for saved lineups to be drawn while the check is still running', async () => {
    const gate = createHeadlineGate()
    const load = vi.fn(async () => 'cards')
    const started = gate.after(load)
    gate.waitsFor(never(), Promise.resolve({ savedAt: 'x' }))
    await turns(30)
    expect(load).not.toHaveBeenCalled()
    gate.drawn()
    await expect(started).resolves.toBe('cards')
  })

  it.each([
    ['nothing is saved', () => Promise.resolve(null)],
    ['the saved lineups cannot be read', () => Promise.reject(new Error('database down'))],
  ])('does not hold the page for a check that is still running when %s', async (_label, saved) => {
    const gate = createHeadlineGate()
    gate.waitsFor(never(), saved())
    await expect(gate.after(async () => 'cards')).resolves.toBe('cards')
  })

  it('keeps waiting when the check failed first: that headline is the "could not read" panel, and it goes out first too', async () => {
    const gate = createHeadlineGate()
    const load = vi.fn(async () => 'cards')
    void gate.after(load)
    gate.waitsFor(Promise.reject(new Error('sleeper down')), Promise.resolve(null))
    await turns(30)
    expect(load).not.toHaveBeenCalled()
    gate.drawn()
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1))
  })

  it('starts on its own after the maximum wait when the headline is never drawn', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const gate = createHeadlineGate()
    const load = vi.fn(async () => 'cards')
    void gate.after(load)
    gate.waitsFor(never(), Promise.resolve({ savedAt: 'x' }))
    await vi.advanceTimersByTimeAsync(HEADLINE_FIRST_MAX_WAIT_MS - 1)
    expect(load).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('hands a failed read back to its own card', async () => {
    const gate = createHeadlineGate()
    gate.drawn()
    await expect(gate.after(async () => { throw new Error('read failed') })).rejects.toThrow('read failed')
  })

  it('an open gate starts a read on the spot', () => {
    const load = vi.fn(async () => 'cards')
    void openHeadlineGate().after(load)
    expect(load).toHaveBeenCalledTimes(1)
  })
})
