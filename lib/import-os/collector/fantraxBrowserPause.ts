/**
 * The Fantrax browser connector (tools/fantrax-browser-connector) is paused: owner's decision, 2026-12-24.
 *
 * It downloads Fantrax pages with a commissioner's login, and Fantrax's terms (updated 2026-12-15) may not allow that.
 * It stays paused until Fantrax confirms they do.
 *
 * The connector asks our route for the league's download addresses before it contacts Fantrax, for scores, transactions
 * and logos alike. Refusing there stops every installed copy, whatever its version, before it sends Fantrax anything.
 * Data already imported stays. To bring it back, set this to false.
 */
export const FANTRAX_BROWSER_CONNECTOR_PAUSED: boolean = true

/** Shown as is in the connector's popup. */
export const FANTRAX_BROWSER_CONNECTOR_PAUSED_MESSAGE =
  'The AllFantasy Fantrax connector is paused until Fantrax confirms it is allowed. Nothing was downloaded or changed. Scores, trades and logos you already imported are still in AllFantasy.'
