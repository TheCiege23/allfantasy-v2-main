import { formatDraftStatDisplay, getDraftStatColumnsForSport, getStatValueForDraftPlayer } from '@/lib/draft-room/draftSportStatColumns'
import type { DraftPlayerRow } from '../types'

export function draftSeasonHighlights(player: DraftPlayerRow, sport: string) {
  return getDraftStatColumnsForSport(sport, { position: player.position }).flatMap((column) => {
    if (column.key.includes('adp') || column.key.includes('proj')) return []
    const value = getStatValueForDraftPlayer(player, column)
    return value == null ? [] : [{ label: column.label, value: formatDraftStatDisplay(value, column) }]
  })
}
