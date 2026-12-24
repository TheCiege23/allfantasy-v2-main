# Yahoo contract — gaps and decisions

Nothing is captured yet. Every item below is **awaiting the owner's capture** from the admin
button (README). Do not probe to resolve any of them.

🛑 `--hidden--` IS NOT AN ID. Yahoo writes that one string in place of every `guid` (and sometimes
`nickname`) it does not share. Stored as a manager id it makes every manager in a league the same
person. Read it through `realYahooValue` / `yahooManagerKey`, never raw. See `Y-04`.

## Open — awaiting owner capture (2026-11-25)

- `Y-01` OPEN: the per-player weekly points shape. No committed capture shows
  `team/{key}/roster;week=N/players/stats;type=week;week=N` — whether bench players carry
  `player_points` for the week, whether the total is the league's own scoring, and the exact
  nesting of `selected_position` vs the stats block. Blocks a Yahoo writer for
  `league_player_weekly_scores` and so Yahoo bench grading. **Needed:** the owner's capture of a
  FINISHED week.
- `Y-02` OPEN: `league/{key}/scoreboard;week=N` for a finished week — team totals and matchup
  status values. `fetchYahooCategoryMatchupForWeek` already parses it with no fixture behind it.
- `Y-03` OPEN (shape) / DECIDED (privacy): pending trade offers
  (`transactions;types=pending_trade;team_key=`). `scanPendingYahooTrades` already reads them;
  the status vocabulary, whether a proposer is named (the scanner assumes not) and the trade-note
  field are uncaptured.

- `Y-04` MEASURED (the hidden guid) / OPEN (which marker names the signed-in account's team).
  **Measured 2026-12-23, from rows the first API import stored, not from a probe:** every one of
  ten teams was stored with the manager id `--hidden--`, and the importer was handed all ten, which
  can only happen if the importer's own id (the `guid` in `users;use_login=1`) was the same string.
  So Yahoo hides guids from this app, the signed-in account's included, and a guid cannot be what
  tells us which team is the caller's. `lib/league-import/yahoo/yahooManagerIdentity.ts` now treats
  the placeholder as no value and reads the caller's team from, in order:
  1. `is_owned_by_current_login` on the team (listed among a team's keys in the docstring of
     PyPI `yahoo_fantasy_api` `League.teams()`), or `is_current_login` on one of its managers.
     ⚠ The manager-level field is from memory of Yahoo's guide; no source read for this change
     shows it (developer.yahoo.com is not reachable from the build environment).
  2. a real, non-hidden guid that matches exactly one team;
  3. the account's own team list, asked two ways because neither is captured:
     `users;use_login=1/games;game_keys={game}/teams` (the form our league list already uses), then
     `users;use_login=1/games/teams`, which is how `yahoo_fantasy_api` finds "my team"
     (`League.team_key()` takes the team key that starts with the league id). The second is asked
     only when the first names no team in the league.
  If none names exactly one team the import is refused, never guessed. **Unverified against a real
  response:** the type of the flags (`1` vs `"1"`), whether both the teams and standings responses
  carry them, and the nesting of the team list (the reader is deliberately shape-blind: it collects
  `team_key` strings at any depth). **Needed:** the owner's capture of `league/{key}/teams`, which
  the capture tool already targets. Until then the production logs answer it without a probe:
  `[yahoo-import] released teams ...` carries `viewerSignal` (which signal fired, and which form of
  the list), and `[yahoo-import] the signed-in account's team could not be identified` carries
  counts only, including how each form of the list answered.

- `Y-05` BASKETBALL SETTLED 2026-12-24, baseball and hockey OPEN. The owner imported a real 10-team NBA
  points league the day it was drafted. Read back from what we stored: `season` is `2026` for 2026-27, the
  year it begins (item 2); all 30 clubs mapped one to one and all 130 players matched (item 3); the lineup
  slots agree with Yahoo's screen (item 1). Basketball is open to everyone. Not settled for basketball: a
  categories league, a two-club trade in progress, and the page addresses in item 5.
  For baseball and hockey no Yahoo league has been read, so the importer follows the published clients
  and our own registry. They are open to the preview list only
  (`previewSports` in `lib/league-import/provider-ui-config.ts`). **Needed:** one real import per sport,
  or the owner's captures, to confirm:
  1. what `is_starting` means on a daily roster. The lineup slot decides who starts; the flag is used
     only when there is no slot;
  2. the year in `season` for a season that spans two (believed to be the year it begins);
  3. club spellings. "Anh" (Anaheim) and "LA" (Kings) are known; the rest are matched by abbreviation,
     then by full club name;
  4. two-way players. Yahoo lists "Shohei Ohtani (Batter)" and "(Pitcher)" separately, and both are left
     unmatched so that one projection is not counted twice;
  5. league page addresses: `basketball…/nba/<id>`, `baseball…/b1/<id>`, `hockey…/hockey/<id>`. Their
     lineup, players and trade screens are unverified, so those buttons open the league page.
  A player Yahoo shows on a new club stays unmatched until our own registry has the move.

## Interim shape source (2026-12-22)

Until a capture lands, `YahooLeagueFetchService` follows the nesting two published clients read (npm
`yahoo-fantasy` 5.4.1, PyPI `yahoo_fantasy_api` 2.12.3): subresources sit outside an entity's inner
metadata array, `roster` / `scoreboard` / `matchup` hold their collection under `"0"`, and settings
lists are plain arrays. `__tests__/league-import/yahoo-published-shapes.test.ts` pins that layout with
synthetic values. It is second-hand evidence, not a capture; Y-01 to Y-03 stay open.

## Decision — pending trade offers are private to the people in them (owner, 2026-11-25)

**AllFantasy may read pending trade offers, but must keep and show ONLY offers the signed-in user
sent or received.** An offer between two other managers in the same league is not shown to, or
kept for, anyone else — not to the commissioner, not to league-mates, not in an aggregate.

- Applies to Yahoo, ESPN (`contracts/espn/GAPS.md` T-03) and Fleaflicker
  (`contracts/fleaflicker/GAPS.md` G-07) alike.
- Yahoo already reads with `team_key=` set to the reader's own team, and the scanner re-checks
  `teamKeys.includes(teamKey)`; keep both.
- A capture committed to `fixtures/` is redacted (names, guids, team names, league key) and holds
  only the capturing owner's own offers.
