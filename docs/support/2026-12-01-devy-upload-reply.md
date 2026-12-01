# Support ticket #gqog8u — devy upload question

**League:** Down on the Farm Devy (Sleeper import) · **Page:** /core/my-team

> "If I uploaded the Devy players already drafted from college but are still in college, would that work?"

## Suggested reply

Hi! Thanks for asking before trying it.

Short answer: not yet, at least not in a way you'd see. AllFantasy has a devy import tool. It takes a spreadsheet (CSV) with one row per player: name, position, school and owner. But right now it's built for leagues created on AllFantasy. Your league comes from Sleeper, and Sleeper doesn't track college players. So an upload wouldn't show your devy guys on My Team yet. It also wouldn't move them to your NFL roster after they're drafted.

We're building this for imported devy leagues like yours. Once it's ready, your commissioner (or you, if that's you) can upload the league's devy rosters once. After that, each player stays on your team as a college prospect and moves to your NFL side automatically when he's drafted.

Could you send the sheet you keep your devy rosters in (Google Sheet or CSV is fine)? Then we can make sure it imports cleanly on day one. I'll let you know as soon as it's live.

— AllFantasy Support

## What the code says (for us)

- The import tool is at `/devy/[leagueId]/import`. It accepts a Sleeper ID, a CSV file or pasted CSV, and only the **commissioner** can run it (`assertLeagueCommissioner`).
- The merge step (`lib/devy/mergeExecutionEngine.ts`) needs a `DevyLeague` config, a native `RedraftSeason` and a `RedraftRoster` for each owner. A Sleeper-imported league usually has none of these, so the merge fails.
- Even when the merge succeeds, it writes `DevyDevySlot`/`DevyPlayerState`. The Devy tab (`lib/core-app/devyLeagueTab.ts`) and the promotion lifecycle read **`DevyRights`**. So imported devy players would not show up and would never be promoted.
- My Team marks prospects only from Sleeper's own roster data, which has no college players.

**What it takes to make the answer "yes":** an imported-league path that writes `DevyRights`, keyed to the league's own team rows instead of `RedraftRoster`. The CSV parser also needs to handle quoted fields. That's a feature-sized change and isn't in this PR.
