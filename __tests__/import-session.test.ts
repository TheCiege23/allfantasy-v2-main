// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useBackgroundBatch } from '@/components/core-app/import/useBackgroundBatch'

const id = '01234567-89ab-4def-89ab-012345678901'
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  history.replaceState(null, '', '/')
})

it.each([id, 'invalid'])('stops polling after 401 and preserves only a valid receipt (%s)', async batch => {
  vi.useFakeTimers()
  history.replaceState(null, '', '/import?batch=' + batch)
  const request = vi.fn().mockResolvedValue({ status: 401, ok: false })
  vi.stubGlobal('fetch', request)
  const { result } = renderHook(() => useBackgroundBatch(vi.fn()))
  await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
  expect(request).toHaveBeenCalledTimes(1)
  expect(result.current.loginHref).toBe('/login?callbackUrl=' +
    encodeURIComponent(batch === id ? '/import?batch=' + id : '/import'))
  expect(result.current.offline).toBe(false)
})

it('does not invent a receipt or retry when enqueue requires sign-in', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ enabled: true, ready: true }) })
    .mockResolvedValueOnce({ status: 401, ok: false })
  vi.stubGlobal('fetch', request)
  const { result } = renderHook(() => useBackgroundBatch(vi.fn()))
  await act(async () => {})
  await act(async () => { await result.current.start('sleeper', [{ sourceId: '1', name: 'Test' }]) })
  expect(result.current.loginHref).toBe('/login?callbackUrl=%2Fimport')
  expect(result.current.sending).toBe(false)
  expect(request).toHaveBeenCalledTimes(2)
})
