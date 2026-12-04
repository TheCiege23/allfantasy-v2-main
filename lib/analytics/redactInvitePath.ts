/**
 * `/join/<token>` carries a league's invite token in the PATH, and a product beacon sends the pathname
 * as-is. The token lets anyone holding it claim a team, so it is not kept in analytics rows: the path is
 * stored as `/join/[token]` (2026-12-03, when that page started sending invite open/joined beacons).
 * `/join?code=` keeps its code in the query string, which a beacon never sends, so it is untouched.
 */
const INVITE_TOKEN_PATH = /^\/join\/[^/?#]+/

export function redactInvitePath(path: string | null): string | null {
  if (!path) return path
  return path.replace(INVITE_TOKEN_PATH, '/join/[token]')
}
