import { NFL_VENUE_COORDS } from '@/lib/openweathermap'
import { resolveVenueForTeam } from '@/lib/weather/venueResolver'
import { MLB_VENUE_COORDS } from '@/lib/weather/weatherService'

/**
 * WHERE A STORED GAME IS PLAYED, AND WHETHER IT HAS A ROOF.
 *
 * Moved out of `weather/refresh-cron` on 2026-12-16 so the job that STORES a forecast and the projection factors that
 * READ it answer from the same stadium. The cron used to keep the coordinates and drop the roof, so every roofed
 * stadium's outdoor forecast was stored as an open-air game and read back as bad weather.
 *
 * A retractable roof counts as a roof, as everywhere else (`lib/core-app/gameWeather.ts`): nothing stored says whether
 * one is open.
 */
export type GameVenue = { lat: number; lng: number; roofed: boolean }

export function venueKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/*
 * Tokens that name a KIND of venue rather than a venue. A provider string reduced to nothing but
 * these ("Stadium", "Field") names no place, and must not be allowed to match a table row.
 */
const GENERIC_VENUE_TOKENS = /\b(stadium|field|park|dome|arena|coliseum|bowl|the|at|of)\b/g

/*
 * 🛑 THIS USED TO MATCH IN BOTH DIRECTIONS, AND THE REVERSE DIRECTION PLACED GAMES IN ARIZONA.
 *
 * `name.includes(venue)` let a provider string of just "Stadium" resolve to the FIRST table row
 * whose name contains it — State Farm Stadium — and write a confident forecast for Glendale onto
 * the key My Team reads for whatever game that row was. Nothing reported it: the row counted as
 * refreshed, not unresolved.
 *
 * The forward direction (the provider string CONTAINS the table name, "GEHA Field at Arrowhead
 * Stadium" ⊇ "Arrowhead Stadium") is safe and kept. The reverse is kept only for a provider string
 * that still says something specific once the generic words are stripped: "Arrowhead" and
 * "Mile High" match, "Stadium" and "Field" do not. Both sides are folded through `venueKey`, so
 * punctuation ("Levi's" vs "Levis", "U.S. Bank" vs "US Bank") no longer decides a match.
 */
function specificVenueKey(venue: string): string {
  return venueKey(venue.toLowerCase().replace(GENERIC_VENUE_TOKENS, ' '))
}

function matchVenueName(venue: string, name: string): boolean {
  const v = venueKey(venue)
  const n = venueKey(name)
  if (!v || !n) return false
  if (v === n || v.includes(n)) return true
  const specific = specificVenueKey(venue)
  return specific.length >= 5 && n.includes(specific)
}

function resolveNamedVenue(venue: string | null | undefined): GameVenue | null {
  if (!venue?.trim()) return null
  const v = venue.trim()
  for (const name of Object.keys(NFL_VENUE_COORDS)) {
    if (matchVenueName(v, name)) {
      const c = NFL_VENUE_COORDS[name]!
      return { lat: c.lat, lng: c.lon, roofed: c.dome }
    }
  }
  for (const name of Object.keys(MLB_VENUE_COORDS)) {
    if (matchVenueName(v, name)) {
      const c = MLB_VENUE_COORDS[name]!
      return { lat: c.lat, lng: c.lng, roofed: c.dome }
    }
  }
  return null
}

/*
 * NFL only, and only when the row carries NO venue. A named venue that does not resolve is
 * usually a neutral or international site, and forecasting the home team's stadium for a London
 * game would write a confident wrong answer. `resolveVenueForTeam` is also what the My Team reader
 * uses, so this lands on the same coords key by construction (see the note in the cron's loop).
 */
export function resolveGameVenue(g: {
  sport: string
  venue?: string | null
  homeTeam: string | null
}): GameVenue | null {
  const byVenue = resolveNamedVenue(g.venue)
  if (byVenue) return byVenue
  if (g.sport === 'NFL' && !g.venue?.trim()) {
    const byTeam = resolveVenueForTeam({ sport: 'NFL', teamAbbrev: g.homeTeam })
    if (byTeam.kind === 'coords') return { lat: byTeam.lat, lng: byTeam.lng, roofed: byTeam.dome }
  }
  return null
}
