import { expect, it, vi } from 'vitest'
import { retryDraftTransaction } from '@/lib/live-draft-engine/retryDraftTransaction'

it('restarts the transaction after a confirmed conflict', async () => {
  const run = vi.fn().mockRejectedValueOnce({ code: 'P2034' }).mockResolvedValueOnce('committed')
  await expect(retryDraftTransaction(run)).resolves.toBe('committed')
  expect(run).toHaveBeenCalledTimes(2)
})

it('hands persistent contention back to journal recovery', async () => {
  const error = { code: 'P2034' }
  const run = vi.fn().mockRejectedValue(error)
  await expect(retryDraftTransaction(run)).rejects.toBe(error)
  expect(run).toHaveBeenCalledTimes(3)
})

it.each(['P2025', 'P2028', 'P1001', 'superseded'])('does not replay %s', async code => {
  const error = { code }
  const run = vi.fn().mockRejectedValue(error)
  await expect(retryDraftTransaction(run)).rejects.toBe(error)
  expect(run).toHaveBeenCalledTimes(1)
})
