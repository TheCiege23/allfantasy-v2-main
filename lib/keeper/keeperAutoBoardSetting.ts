/**
 * The old "place keepers on the draft board automatically" switch. PURE, client-safe.
 *
 * Stored in `League.settings`. Since 2026-12-02 (owner) every keeper league's locked keepers go on the
 * board (./keeperAutoBoard), so nothing reads this to decide placement any more. The key and reader stay
 * so a stored value, and an old client that still sends one, keep validating.
 */

export const KEEPER_AUTO_BOARD_SETTING = 'keeper_auto_place_board'

export function readKeeperAutoBoard(settings: unknown): boolean {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false
  return (settings as Record<string, unknown>)[KEEPER_AUTO_BOARD_SETTING] === true
}
