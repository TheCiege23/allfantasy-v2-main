import { useCallback, useEffect, useMemo, useState } from 'react'
import { orderPlaces, unreadPlaceKey, type UnreadPlace } from '@/lib/chat-core/unreadPlace'

/**
 * Which unread places the open drawer still has to tell you about (UnreadPlaces draws them).
 *
 * The server's list is up to 30 seconds old, so three things are decided here instead of waiting:
 *   - the conversation on screen is never listed, and one you opened stays gone unless something newer
 *     arrives in it;
 *   - a tab that already lists its unread conversations (DMs, Huddle) is not repeated above itself;
 *   - Chimmy's checks stay for as long as the drawer is open. Opening the Chimmy tab, which is where a
 *     first open lands, marks them seen on the server, and the next read would take the row away
 *     before anybody had read it.
 *
 * All of it is forgotten when the drawer closes, so the next open starts from what the bubble counted.
 */
export function useUnreadList({
  open,
  places,
  onScreen,
  listedKind,
}: {
  open: boolean
  places: readonly UnreadPlace[]
  /** `unreadPlaceKey` of the conversation being read, or null. */
  onScreen: string | null
  /** The kind the open tab is already listing. */
  listedKind: 'dm' | 'group' | null
}) {
  const [readAt, setReadAt] = useState<Record<string, string>>({})
  const [checks, setChecks] = useState<UnreadPlace[]>([])
  const [picked, setPicked] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const markRead = useCallback((place: UnreadPlace) => {
    const key = unreadPlaceKey(place)
    setReadAt((prev) => (prev[key] === place.at ? prev : { ...prev, [key]: place.at }))
  }, [])

  useEffect(() => {
    if (open) return
    setReadAt({})
    setChecks([])
    setPicked(false)
    setExpanded(false)
  }, [open])

  useEffect(() => {
    if (!open) return
    const arrived = places.filter((p) => p.kind === 'chimmy')
    if (arrived.length === 0) return
    setChecks((held) => {
      const known = new Set(held.map((p) => p.id))
      const added = arrived.filter((p) => !known.has(p.id))
      return added.length > 0 ? [...held, ...added] : held
    })
  }, [open, places])

  useEffect(() => {
    if (!open || !onScreen) return
    const place = places.find((p) => unreadPlaceKey(p) === onScreen)
    if (place) markRead(place)
  }, [open, onScreen, places, markRead])

  const list = useMemo(() => {
    const listed = new Set(places.map(unreadPlaceKey))
    return orderPlaces([...places, ...checks.filter((p) => !listed.has(unreadPlaceKey(p)))]).filter((p) => {
      const key = unreadPlaceKey(p)
      const seen = readAt[key]
      return key !== onScreen && p.kind !== listedKind && (seen == null || p.at > seen)
    })
  }, [places, checks, readAt, onScreen, listedKind])

  return {
    list,
    /** Something was opened from the list: from here on it is a reminder, one row tall. */
    compact: picked,
    expanded,
    setExpanded,
    pick: useCallback((place: UnreadPlace) => {
      markRead(place)
      setPicked(true)
      setExpanded(false)
    }, [markRead]),
  }
}
