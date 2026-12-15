'use client'

import { useEffect, useRef, useState } from 'react'
import { isImportBatchId } from '@/lib/league-import/importBatchId'
import type { BulkStatus } from './BulkImportProgress'

export type StoredBatch = {
  id: string
  provider: 'sleeper' | 'fantrax'
  items: { name: string; sourceId: string; previouslyDeleted?: boolean }[]
  outcomes: BulkStatus[]
  active: boolean
  finished: boolean
  backingOff: boolean
}
const path = '/api/leagues/import/batches'
const send = (body: object) => fetch(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

export function useBackgroundBatch(onFinish: (job: StoredBatch) => void) {
  const [ready, setReady] = useState(false)
  const [job, setJob] = useState<StoredBatch | null>(null)
  const [sending, setSending] = useState(false)
  const [offline, setOffline] = useState(false)
  const [check, setCheck] = useState(0)
  const [missing, setMissing] = useState(false)
  const [loginHref, setLoginHref] = useState<string | null>(null)
  function requireLogin(id: string) {
    const target = isImportBatchId(id) ? '/import?batch=' + id : '/import'
    setLoginHref('/login?callbackUrl=' + encodeURIComponent(target))
    setJob(null)
    setReady(false)
    setOffline(false)
  }
  const finish = useRef(onFinish)
  useEffect(() => { finish.current = onFinish })
  const requestId = useRef('')
  const generation = useRef(0)
  const [uncertain, setUncertain] = useState(false)

  useEffect(() => {
    const version = ++generation.current
    let timer: ReturnType<typeof setTimeout>
    const query = new URLSearchParams(window.location.search).get('batch')
    let tracking = Boolean(requestId.current || query)
    async function poll() {
      try {
        const id = requestId.current || query || ''
        const res = await fetch(path + (id ? '?id=' + encodeURIComponent(id) : ''), { cache: 'no-store' })
        if (version !== generation.current) return
        if (res.status === 401) {
          requireLogin(id)
          return
        }
        if (!res.ok) throw new Error()
        const data = await res.json()
        if (version !== generation.current) return
        setReady(Boolean(data.enabled && data.ready))
        const current: StoredBatch | undefined = data.job
        if (!current) {
          if (tracking) { setMissing(true); setOffline(true); setUncertain(true) }
          return
        }
        setMissing(false)
        setUncertain(false)
        setOffline(!data.ready && !current.finished)
        if (current.finished && tracking) {
          finish.current(current)
          setJob(null)
          requestId.current = ''
          return
        }
        setJob(current)
        if (current.finished) return
        tracking = true
        requestId.current = current.id
      } catch {
        if (version !== generation.current || !tracking) return
        if (!requestId.current && query) setUncertain(true)
        setOffline(true)
      }
      timer = setTimeout(poll, 2500)
    }
    void poll()
    return () => { generation.current++; clearTimeout(timer) }
  }, [check])

  async function start(provider: string, items: StoredBatch['items']) {
    if (sending || requestId.current) return
    generation.current++
    setSending(true)
    try {
      requestId.current = crypto.randomUUID()
      const response = await send({ id: requestId.current, provider,
        items: items.map(({ name, sourceId, previouslyDeleted }) => ({ name, sourceId, previouslyDeleted })) })
      if (response.status === 401) {
        // The enqueue request was refused. No receipt exists to reopen.
        requestId.current = ''
        requireLogin('')
        return
      }
      const data = await response.json()
      if (!data.job) {
        if ((!response.ok && response.status < 500) || response.status === 503) {
          requestId.current = ''
          setReady(false)
          setOffline(true)
          return
        }
        throw new Error()
      }
      requestId.current = data.job.id
      setJob(data.job)
      setOffline(false)
      setCheck(n => n + 1)
    } catch {
      setOffline(true)
      setUncertain(true)
      setCheck(n => n + 1)
    } finally {
      setSending(false)
    }
  }

  function dismiss(current: StoredBatch) {
    void send({ dismiss: current.id }).catch(() => undefined)
    generation.current++
    setJob(null)
    requestId.current = ''
    setOffline(false)
    const currentUrl = new URL(window.location.href)
    if (currentUrl.searchParams.has('batch')) {
      currentUrl.searchParams.delete('batch')
      window.history.replaceState(window.history.state, '', currentUrl)
    }
  }

  return { loginHref, ready, job, start, sending, offline, missing, dismiss, refresh: () => setCheck(n => n + 1), uncertain }
}
