import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useWebPushSubscription } from '@/lib/push-notifications/useWebPushSubscription'

afterEach(() => vi.unstubAllGlobals())

it.each(['default', 'denied', 'granted'] as const)(
  'checks for an existing push subscription only after permission is granted (%s)',
  async (permission) => {
    const getSubscription = vi.fn().mockResolvedValue({ endpoint: '/local' })
    const ready = vi.fn(() => Promise.resolve({ pushManager: { getSubscription } }))
    vi.stubGlobal('navigator', { serviceWorker: { get ready() { return ready() } } })
    vi.stubGlobal('Notification', { permission })
    vi.stubGlobal('PushManager', class {})
    const { result } = renderHook(() => useWebPushSubscription(null))
    expect(result.current.supported).toBe(true)
    expect(result.current.permission).toBe(permission)
    if (permission === 'granted') {
      await waitFor(() => expect(result.current.subscribed).toBe(true))
      expect(getSubscription).toHaveBeenCalledOnce()
    } else {
      expect(ready).not.toHaveBeenCalled()
      expect(getSubscription).not.toHaveBeenCalled()
      expect(result.current.subscribed).toBe(false)
    }
  },
)
