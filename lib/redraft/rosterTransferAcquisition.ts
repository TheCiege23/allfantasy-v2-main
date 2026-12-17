/** Transfers close and reopen a membership at the same instant. A keeper
 * designation follows the player, but ownership of past games does not. */
export function isRosterTransfer(acquisitionType?: string | null): boolean {
  const kind = String(acquisitionType ?? '').toLowerCase()
  return kind === 'trade' || kind === 'pirate' || kind === 'pirate_trade' || kind === 'pirate_reversal'
}
