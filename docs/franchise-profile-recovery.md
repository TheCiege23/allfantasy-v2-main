# D3.4 · Franchise profiles and public career rankings

## Why the rankings were empty

The rank pipeline merges provider imports, linked legacy teams, claimed teams, historical standings and native results in the career ledger. The GM writer ran separately on request, and its platform roster lookup could miss app accounts. It was possible for every public career ranking to be empty while the main career screen showed results.

Titles and Win % now read the same one-minute community snapshot as Core Rankings. Reads do not create profiles. After a successful rank save, imports and the daily stale-level refresh reuse the same ledger rows to upsert a GM profile for eligible accounts. A failed GM write cannot invalidate the rank. An explicit GM refresh for an app account also uses its ledger. The existing provider-only path remains available for external managers. Neither an empty account ledger nor a placeholder can replace a profile through that refresh.

## Rules

- Count each manager and provider league-season once. Use recorded championship decisions. A live standing is insufficient.
- Skip unplayed entries unless they record a completed title or completed survival result. Count a returning league once toward league eligibility, even across seasons.
- For Win %, require games in five distinct provider leagues. Each tie earns half a win. Divide the combined wins and half-ties by the combined game count. Rank before rounding and break equal results by manager ID. Zero wins with recorded games is a valid result.
- Count the eligible population before limiting the displayed page. The public page shows up to 25 rows per view.
- Profile values use the existing GM prestige and franchise value calculators. A profile can have a title without a head-to-head game. The Win % board requires actual games.

## One-time profile recovery

Use a trusted environment with the selected database already configured. Run the preview first.

```sh
node --conditions=react-server --import tsx scripts/recover-franchise-profiles.ts
```

Compare the aggregate output with the underlying ledger. Check for source errors, unclaimed teams, duplicate ownership, completed championships, tie handling, and missing accounts. Resolve discrepancies before approving the fingerprint. A fingerprint matches the proposed data, not the database identity. Verify the target separately.

For an approved empty target, take a backup first. Pass the preview fingerprint to `--rehearse=<fingerprint>` on the same command. This takes a short write lock, inserts the batch in a transaction, checks every stored value and rolls back. Verify the final count is zero. Only then run the command with `--apply=<fingerprint>` for the same reviewed batch. Both commands reject nonempty targets and changed batches. Never clear existing profiles to rerun this recovery.

After applying, compare the saved numeric values to the approved batch. Verify both public boards, including all entries through the limit of 100, and check the count before pagination. If a reversal is required, compare against the backup and reverse only reviewed, unchanged inserts. Preserve any subsequent edits. This procedure does not recalculate XP, issue awards, create progression events or modify league or draft data.
