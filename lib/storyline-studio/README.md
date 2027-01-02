# Storyline Studio

The Commissioner Hub and League Settings share the same Studio. Both read the league's settings and call the same membership, commissioner chat and plan checks. No schema change or additional model key is required.

## Running a season

1. Open Storyline Studio and choose coverage. Top story keeps the previous weekly behavior. One per matchup selects the highest-ranked eligible story for each pair plus one league headline. Approved stories only uses individual or batch decisions. All except excluded can publish multiple stories about the same matchup.
2. Select Approve all for the displayed season to expire automatic coverage at rollover. Remove the limit to return to review mode. Set a week theme before reviewing. A changed text, theme or supporting fact invalidates the old approval.
3. Enable the weekly schedule and set the local day and hour. Skip this week pauses scheduled delivery for that period. Direct posts are still available. To send edited text immediately use Post. Scheduled review sends the original approved version.
4. Turn on offseason delivery separately. The default publishes one qualifying recent event per UTC day. Every significant move permits multiple posts and attempts immediate delivery for processed native AF trades. The sweep retries by event identity. Review mode waits for explicit approval. The independent Chimmy trade card still has its own control.
5. Manager mentions and offseason trade @everyone are opt-in. Only claimed members and the league owner can receive an in-app mention. The sender is excluded from badge recipients. Imported league stories stay in AllFantasy. Native posts use the existing notification and Discord path. Notification preferences still apply.

## Evidence boundaries

- Head-to-head, keeper, dynasty, redraft and category stories use that week's opponents. Historical comparisons need stable roster mappings. A past mention comes from public Studio chat metadata, never private messages.
- Trade lookbacks read up to three previous seasons where available. The generic AF ledger uses processing years. Pick attribution needs a matching unique pick number, round, year and recipient. Later starter points are observed production, not a causal estimate of wins or an assertion that a team won the trade.
- Salary Cap uses stored cap-year ledgers. King of the Hill uses the crown ledger. Pirate needs a transferred, unreversed claim and a player name. Guillotine uses recorded cuts. Survivor uses a published verdict and scrolls without voter names. Hybrid results, Big Brother evictions, Zombie changes, best ball, IDP, keeper, devy and C2C require their respective recorded facts. Unsupported or incomplete feeds can yield no story.
- Scheduled Chimmy rewrites use the league writing allowance and fact guard. Review mode skips rewriting. The original copy is used on a refusal or an unsupported response.
- No league data goes to a public Hugging Face Space.

## Verification

Run the tests in `__tests__/storyline-studio` with the repository Vitest configuration. The editorial flow mounts the Studio in jsdom, routes its requests through actual handlers and runs the publishing sweep with fixture storage, identity, entitlement, notification and model boundaries. Separate release tests exercise the data loaders. Live push, Discord, billing, scheduler timing and real provider synchronization require a staging league.
