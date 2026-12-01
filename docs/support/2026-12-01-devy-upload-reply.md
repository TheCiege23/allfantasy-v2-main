# Support ticket #gqog8u — devy upload question

**League:** Down on the Farm Devy (Sleeper import) · **Page:** /core/my-team

> "If I uploaded the Devy players already drafted from college but are still in college, would that work?"

## Suggested reply (send once the import is live)

Hi! Yes, that works now.

Open your league in AllFantasy, go to the **Devy** tab and tap **Import from a sheet**. Paste your devy roster straight out of Google Sheets or Excel, or choose a .csv file. Use one player per row with a header row: **Player, Position, School, Owner**. If you're only adding your own players, leave Owner blank. Your commissioner can load every team at once.

Tap **Check my sheet** first. You'll see every row matched to a college player and a team. Anything we can't place is listed with the reason, for example two players with the same name. Add the school to that row and check again. Nothing is saved until you tap **Add**.

After that, your prospects show on your Devy tab and count in trade values. When one gets drafted into the NFL, he leaves your devy list. Add him to your Sleeper roster the way your league normally does.

Let us know how it goes!

— AllFantasy Support

## What changed (for us)

- New: `POST /api/leagues/[leagueId]/devy/import-rights`. A preview returns every row matched, or the reason it can't be. A commit writes a `DevyRights` row through `recordDraftedDevyRights`, the same writer the live draft uses.
- Rows are keyed on the league's own `Roster`, so it works for Sleeper/ESPN imports and needs no native `RedraftRoster`.
- The commissioner can load every team. Any other member can load only their own team.
- Nothing is guessed. Ambiguous names, unknown players, players already in the NFL, prospects another team holds, and owners that can't be placed are each reported as a row to fix.
- The Devy tab shows the import card. It also shows its populated view once a team holds an imported prospect, even if the league set no devy slots here.
