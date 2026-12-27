import type { LeagueReportMessages } from '@/lib/i18n/league-report-copy'

/** What the League Health screens send and how they word a failure. Client-safe. */

export type Failure = { message: string; title?: string; retry: boolean }
export type Posted<T> = { ok: true; body: T } | { ok: false; error: string; leagueName?: string }

export async function post<T>(url: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<Posted<T>> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; leagueName?: string } | null
    if (res.ok && data?.ok) return { ok: true, body: data as T }
    return { ok: false, error: data?.error ?? 'FAILED', leagueName: data?.leagueName }
  } catch {
    return { ok: false, error: 'OFFLINE' }
  }
}

/** Failures any step can have, in the reader's words. */
export function sharedFailure(error: string, m: LeagueReportMessages): Failure {
  if (error === 'COOLDOWN') return { message: m.limited, retry: true }
  if (error === 'SLEEPER_UNAVAILABLE' || error === 'BUSY') return { message: m.unavailable, retry: true }
  if (error === 'OFFLINE') return { message: m.offline, retry: true }
  return { message: m.failed, retry: true }
}
