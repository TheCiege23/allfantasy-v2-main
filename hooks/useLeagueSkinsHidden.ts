'use client'

/**
 * "Show league skins" — a manager's own switch, free on every plan (owner, 2026-12-20).
 *
 * A commissioner's skin is put on everyone, and a loud one can be hard to read; this lets one
 * manager turn every picked skin off for themselves. The league TYPE's own look (Pirate, Zombie…)
 * is not a picked skin and is never affected.
 *
 * Stored on the device (localStorage), not on the account: there is no per-user display-settings
 * column to put it in, and adding one is a schema migration. It therefore does not follow the
 * manager to another phone or browser.
 */
import { useCallback, useSyncExternalStore } from 'react'

export const LEAGUE_SKINS_HIDDEN_STORAGE_KEY = 'af_league_skins_hidden'
const CHANGE_EVENT = 'af-league-skins-visibility'

function read(): boolean {
  try {
    return window.localStorage.getItem(LEAGUE_SKINS_HIDDEN_STORAGE_KEY) === '1'
  } catch {
    return false // storage blocked (private mode): skins simply stay on
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('storage', onChange)
  window.addEventListener(CHANGE_EVENT, onChange)
  return () => {
    window.removeEventListener('storage', onChange)
    window.removeEventListener(CHANGE_EVENT, onChange)
  }
}

/** `[hidden, setHidden]`. Renders as "not hidden" on the server and until the device setting is read. */
export function useLeagueSkinsHidden(): [boolean, (hidden: boolean) => void] {
  const hidden = useSyncExternalStore(subscribe, read, () => false)
  const setHidden = useCallback((next: boolean) => {
    try {
      if (next) window.localStorage.setItem(LEAGUE_SKINS_HIDDEN_STORAGE_KEY, '1')
      else window.localStorage.removeItem(LEAGUE_SKINS_HIDDEN_STORAGE_KEY)
    } catch {
      return // nothing saved, so nothing to announce
    }
    window.dispatchEvent(new Event(CHANGE_EVENT))
  }, [])
  return [hidden, setHidden]
}
