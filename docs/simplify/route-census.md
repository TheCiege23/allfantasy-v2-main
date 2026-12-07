# AllFantasy route inventory

Snapshot of the App Router in main at `7fa324a19`, December 7, 2026.
The source contains 392 page patterns outside the admin, development and browser fixture paths. Dynamic patterns can serve many leagues or users. Runtime redirects, feature flags and permissions determine which pages visitors can reach.

## Route decisions

| Surface | Decision |
|---|---|
| Home, signup, login, invites | Keep the campaign promise and preserve the league or team destination through sign-in. |
| Core, My Leagues, league, create, import | Keep as main entry points. Reuse the league’s shared phase and role-aware navigation. |
| Commissioner OS and Commissioner Hub | Use the shared league Hub for League Health. Keep the existing redirect for bookmarks; review any remaining duplicate tools with traffic data. |
| Demo and league types | Keep the demo league, standings, trades and format examples. The deprecated player, trade and chat pages already redirect. |
| Find a League and open-team details | Keep discovery, individual team links and the private approval receipt. |
| Clubhouse and Pricing | Keep community and billing as their own pages. Keep secondary details behind disclosures. |
| Specialty formats, tools and support | Preserve entry paths and deep links while the league-format and device passes are outstanding. |
| Admin, development and browser fixtures | Track separately from customer navigation. |

Traffic-based retirement decisions need an authorized report. No route below is a removal candidate based on source count alone.

## Page patterns

<details><summary>(home) (1)</summary>

- `/`

</details>

<details><summary>admin (21)</summary>

- `/admin`
- `/admin/adp-import`
- `/admin/apps`
- `/admin/bootstrap`
- `/admin/cfp-seeding`
- `/admin/chat-photo-migration`
- `/admin/demo-league`
- `/admin/duplicate-manager-verify`
- `/admin/growth`
- `/admin/knockout-brackets`
- `/admin/league-recovery`
- `/admin/leaguesafe/raw`
- `/admin/moderation`
- `/admin/music-search`
- `/admin/notification-volume`
- `/admin/partner-codes`
- `/admin/production-health`
- `/admin/projection-factors`
- `/admin/social-newsroom`
- `/admin/support`
- `/admin/trade-market`

</details>

<details><summary>admin-login (1)</summary>

- `/admin-login`

</details>

<details><summary>af-legacy (2)</summary>

- `/af-legacy`
- `/af-legacy/trade-analyzer`

</details>

<details><summary>af-rankings (1)</summary>

- `/af-rankings`

</details>

<details><summary>ai (4)</summary>

- `/ai`
- `/ai/history`
- `/ai/saved`
- `/ai/tools`

</details>

<details><summary>ai-chat (1)</summary>

- `/ai-chat`

</details>

<details><summary>ai-transparency (1)</summary>

- `/ai-transparency`

</details>

<details><summary>alerts (1)</summary>

- `/alerts/settings`

</details>

<details><summary>all-access (1)</summary>

- `/all-access`

</details>

<details><summary>app (35)</summary>

- `/app/advantage`
- `/app/coach`
- `/app/discover`
- `/app/dynasty-insights`
- `/app/hall-of-fame`
- `/app/league/[leagueId]`
- `/app/league/[leagueId]/awards/[awardId]`
- `/app/league/[leagueId]/broadcast`
- `/app/league/[leagueId]/drama`
- `/app/league/[leagueId]/drama/[eventId]`
- `/app/league/[leagueId]/hall-of-fame/entries/[entryId]`
- `/app/league/[leagueId]/hall-of-fame/moments/[momentId]`
- `/app/league/[leagueId]/legacy/breakdown`
- `/app/league/[leagueId]/news/[articleId]`
- `/app/league/[leagueId]/psychological-profiles`
- `/app/league/[leagueId]/psychological-profiles/[profileId]`
- `/app/league/[leagueId]/psychological-profiles/compare`
- `/app/league/[leagueId]/record-book/[recordId]`
- `/app/league/[leagueId]/relationship-insights`
- `/app/league/[leagueId]/rivalries/[rivalryId]`
- `/app/legacy-score`
- `/app/lineup-optimizer`
- `/app/matchup-simulation`
- `/app/meta-insights`
- `/app/notifications`
- `/app/notifications/compact`
- `/app/share-achievements`
- `/app/simulation-lab`
- `/app/social-content`
- `/app/strategy-meta`
- `/app/trend-feed`
- `/app/zombie-universe`
- `/app/zombie-universe/[universeId]`
- `/app/zombie-universe/[universeId]/forum`
- `/app/zombie-universe/[universeId]/standings`

</details>

<details><summary>app-start (1)</summary>

- `/app-start`

</details>

<details><summary>auth (3)</summary>

- `/auth/callback`
- `/auth/error`
- `/auth/provider-pending`

</details>

<details><summary>bestball (1)</summary>

- `/bestball/contest/[contestId]`

</details>

<details><summary>big-brother (2)</summary>

- `/big-brother/[bblId]`
- `/big-brother/[bblId]/command`

</details>

<details><summary>blog (3)</summary>

- `/blog`
- `/blog/[slug]`
- `/blog/draft/[articleId]`

</details>

<details><summary>bracket (3)</summary>

- `/bracket`
- `/bracket/[tournamentId]/entries/new`
- `/bracket/[tournamentId]/entry/[entryId]`

</details>

<details><summary>bracket-intelligence (1)</summary>

- `/bracket-intelligence`

</details>

<details><summary>brackets (20)</summary>

- `/brackets`
- `/brackets/cfp/preview`
- `/brackets/discover`
- `/brackets/join`
- `/brackets/leagues/[leagueId]`
- `/brackets/leagues/[leagueId]/entries/[entryId]`
- `/brackets/leagues/[leagueId]/entries/[entryId]/view`
- `/brackets/leagues/new`
- `/brackets/my`
- `/brackets/playoffs/[bracketId]`
- `/brackets/playoffs/create`
- `/brackets/standings`
- `/brackets/tournament/[tournamentId]`
- `/brackets/world-cup`
- `/brackets/world-cup/[bracketId]`
- `/brackets/world-cup/[bracketId]/leaderboard`
- `/brackets/world-cup/[bracketId]/picks`
- `/brackets/world-cup/create`
- `/brackets/world-cup/discover`
- `/brackets/world-cup/join`

</details>

<details><summary>breathing (1)</summary>

- `/breathing`

</details>

<details><summary>c2c (6)</summary>

- `/c2c/[leagueId]`
- `/c2c/[leagueId]/campus`
- `/c2c/[leagueId]/canton`
- `/c2c/[leagueId]/matchup`
- `/c2c/[leagueId]/picks`
- `/c2c/[leagueId]/roster`

</details>

<details><summary>career-share (1)</summary>

- `/career-share`

</details>

<details><summary>check (1)</summary>

- `/check`

</details>

<details><summary>chimmy (2)</summary>

- `/chimmy`
- `/chimmy/chat`

</details>

<details><summary>choose-username (1)</summary>

- `/choose-username`

</details>

<details><summary>clips (2)</summary>

- `/clips`
- `/clips/[id]`

</details>

<details><summary>clubhouse (11)</summary>

- `/clubhouse`
- `/clubhouse/[channel]`
- `/clubhouse/game-day`
- `/clubhouse/ideas`
- `/clubhouse/ideas/new`
- `/clubhouse/ideas/plans`
- `/clubhouse/leaderboard`
- `/clubhouse/moderation`
- `/clubhouse/new`
- `/clubhouse/post/[postId]`
- `/clubhouse/u/[username]`

</details>

<details><summary>commissioner-hub (1)</summary>

- `/commissioner-hub`

</details>

<details><summary>commissioner-os (14)</summary>

- `/commissioner-os`
- `/commissioner-os/activity`
- `/commissioner-os/analytics`
- `/commissioner-os/automations`
- `/commissioner-os/help`
- `/commissioner-os/league-health`
- `/commissioner-os/managers`
- `/commissioner-os/networks`
- `/commissioner-os/notifications`
- `/commissioner-os/recommendations`
- `/commissioner-os/reports`
- `/commissioner-os/search`
- `/commissioner-os/settings`
- `/commissioner-os/workspace`

</details>

<details><summary>commissioner-partners (2)</summary>

- `/commissioner-partners`
- `/commissioner-partners/terms`

</details>

<details><summary>commissioner-upgrade (1)</summary>

- `/commissioner-upgrade`

</details>

<details><summary>commissioners (1)</summary>

- `/commissioners`

</details>

<details><summary>contact (1)</summary>

- `/contact`

</details>

<details><summary>copyright (1)</summary>

- `/copyright`

</details>

<details><summary>core (2)</summary>

- `/core/[[...screen]]`
- `/core/connect-leagues`

</details>

<details><summary>create-league (1)</summary>

- `/create-league`

</details>

<details><summary>createor (1)</summary>

- `/createor`

</details>

<details><summary>creator (2)</summary>

- `/creator`
- `/creator/leagues/[leagueId]`

</details>

<details><summary>creator-leagues (1)</summary>

- `/creator-leagues`

</details>

<details><summary>creators (2)</summary>

- `/creators`
- `/creators/[handle]`

</details>

<details><summary>dashboard (3)</summary>

- `/dashboard`
- `/dashboard/admin/world-cup`
- `/dashboard/dispersal`

</details>

<details><summary>data-deletion (1)</summary>

- `/data-deletion`

</details>

<details><summary>demo (7)</summary>

- `/demo`
- `/demo/formats/[format]`
- `/demo/formats/[format]/standings`
- `/demo/redraft/[[...screen]]`
- `/demo/standings`
- `/demo/teams/[slot]`
- `/demo/trades`

</details>

<details><summary>dev (21)</summary>

- `/dev/admin-29a-preview`
- `/dev/brackets-pool-preview`
- `/dev/chat-bubbles-preview`
- `/dev/core-polish-preview`
- `/dev/d6-preview`
- `/dev/decision-os/telemetry`
- `/dev/devy-preview`
- `/dev/draft-music-preview/[[...screen]]`
- `/dev/handoff-preview`
- `/dev/league-layout-preview`
- `/dev/league-mobile-preview`
- `/dev/leagues-preview`
- `/dev/passing-preview`
- `/dev/projections-preview`
- `/dev/spotify-player-preview`
- `/dev/spotify-player-preview/settings`
- `/dev/states-preview`
- `/dev/tournament-divisions-preview`
- `/dev/tournament-hub-preview`
- `/dev/tournament-invite-readiness`
- `/dev/trade-value-preview`

</details>

<details><summary>devy (4)</summary>

- `/devy/[leagueId]/history`
- `/devy/[leagueId]/import`
- `/devy/[leagueId]/picks`
- `/devy/[leagueId]/roster`

</details>

<details><summary>disclaimer (1)</summary>

- `/disclaimer`

</details>

<details><summary>discover (2)</summary>

- `/discover/leagues`
- `/discover/leagues/[sport]`

</details>

<details><summary>donate (2)</summary>

- `/donate`
- `/donate/success`

</details>

<details><summary>draft (9)</summary>

- `/draft/[draftId]`
- `/draft/[draftId]/auction`
- `/draft/[draftId]/bigscreen`
- `/draft/[draftId]/lottery`
- `/draft/[draftId]/recap`
- `/draft/[draftId]/snake`
- `/draft/live/[draftId]`
- `/draft/mock/[draftId]`
- `/draft/room/[draftId]`

</details>

<details><summary>draft-helper (1)</summary>

- `/draft-helper`

</details>

<details><summary>draft-results (1)</summary>

- `/draft-results`

</details>

<details><summary>drafts (2)</summary>

- `/drafts/[draftId]`
- `/drafts/[draftId]/print`

</details>

<details><summary>dynasty-trade-analyzer (1)</summary>

- `/dynasty-trade-analyzer`

</details>

<details><summary>e2e (177)</summary>

- `/e2e/advantage-dashboard`
- `/e2e/af-pro-monetization`
- `/e2e/af-war-room-monetization`
- `/e2e/best-ball-create`
- `/e2e/best-ball-tab/[leagueId]`
- `/e2e/best-ball/[screen]`
- `/e2e/bestball-core`
- `/e2e/big-brother-league/[tab]`
- `/e2e/big-brother/[leagueId]/[view]`
- `/e2e/bracket-challenge`
- `/e2e/bracket-my`
- `/e2e/bracket-paid-settings`
- `/e2e/bracket-pool/[variant]`
- `/e2e/c2c/[leagueId]/[screen]`
- `/e2e/career-guide`
- `/e2e/chimmy-interface`
- `/e2e/chimmy-manager-trades`
- `/e2e/chimmy-music-card`
- `/e2e/chimmy-panel`
- `/e2e/chimmy-settings-card`
- `/e2e/college-pro-roster`
- `/e2e/commissioner`
- `/e2e/commissioner-control-panel`
- `/e2e/commissioner-guide`
- `/e2e/commissioner-hub-guide`
- `/e2e/comms-drawer-preview`
- `/e2e/content-feed`
- `/e2e/decisions`
- `/e2e/defense-hub-guide`
- `/e2e/defense-hub/[screen]`
- `/e2e/demo-league/[[...screen]]`
- `/e2e/devy-league/[tab]`
- `/e2e/devy/[leagueId]/[screen]`
- `/e2e/draft-api-controls`
- `/e2e/draft-board-coverage`
- `/e2e/draft-helper-ai`
- `/e2e/draft-helper-best-ball`
- `/e2e/draft-hq-guide`
- `/e2e/draft-hq-league-guide`
- `/e2e/draft-notifications`
- `/e2e/draft-player-measurement`
- `/e2e/draft-queue`
- `/e2e/draft-room`
- `/e2e/draft-room-fixture`
- `/e2e/draft-room-music`
- `/e2e/draft-settings`
- `/e2e/draft-settings-rounds/[leagueId]`
- `/e2e/dynasty-best-ball`
- `/e2e/dynasty-core/chips/[surface]`
- `/e2e/dynasty-core/draft-hq`
- `/e2e/dynasty-core/home`
- `/e2e/dynasty-core/myteam`
- `/e2e/dynasty-core/standings`
- `/e2e/dynasty-core/trades`
- `/e2e/engagement-notification-routing`
- `/e2e/fantasy-coach-mode`
- `/e2e/fantasy-media`
- `/e2e/fantasy-news`
- `/e2e/format-hubs`
- `/e2e/g32-nfl-redraft-league-home`
- `/e2e/g36-nfl-redraft-schedule`
- `/e2e/g37-nfl-redraft-live-scoring`
- `/e2e/g38-nfl-redraft-waiver-runtime`
- `/e2e/g42-nfl-redraft-communication`
- `/e2e/g43-nfl-redraft-full-season`
- `/e2e/general-settings-context`
- `/e2e/guillotine-home/[leagueId]`
- `/e2e/guillotine-league/[tab]`
- `/e2e/guillotine-rules`
- `/e2e/hall-of-fame`
- `/e2e/hall-of-fame-platform`
- `/e2e/home-chat-dock-audit`
- `/e2e/home-guide`
- `/e2e/home-layout`
- `/e2e/home-trade-evaluator`
- `/e2e/idp-league/[tab]`
- `/e2e/idp/[leagueId]/[screen]`
- `/e2e/import-review`
- `/e2e/import-v5`
- `/e2e/imported-league-workspace`
- `/e2e/invite-open-seats`
- `/e2e/keeper-automation`
- `/e2e/keeper-league/[tab]`
- `/e2e/keeper-window/[leagueId]`
- `/e2e/league-chat-ai`
- `/e2e/league-commissioner-chimmy-settings`
- `/e2e/league-mock-room`
- `/e2e/league-overview-guide`
- `/e2e/league-phase-a`
- `/e2e/league-settings-guide`
- `/e2e/league-settings-hub`
- `/e2e/league-shell-follow-up`
- `/e2e/league-story`
- `/e2e/league-type-skins`
- `/e2e/left-chat-open-query-harness`
- `/e2e/legacy-score`
- `/e2e/legacy-score-platform`
- `/e2e/live-guide`
- `/e2e/matchup-guide`
- `/e2e/matchups`
- `/e2e/mock-draft-production`
- `/e2e/mock-draft-room`
- `/e2e/monetization-in-context`
- `/e2e/my-leagues-core`
- `/e2e/my-team-guide`
- `/e2e/native-readiness`
- `/e2e/native-undo`
- `/e2e/nfl-redraft-league-dashboard`
- `/e2e/notifications-guide`
- `/e2e/onboarding-funnel`
- `/e2e/partner-codes`
- `/e2e/pirate-league/[tab]`
- `/e2e/player-card`
- `/e2e/player-finder-guide`
- `/e2e/player-finder-sports`
- `/e2e/playoff-settings`
- `/e2e/podcast`
- `/e2e/portfolio-guide`
- `/e2e/position-eligibility`
- `/e2e/post-draft-best-ball`
- `/e2e/post-purchase-sync`
- `/e2e/power-rankings`
- `/e2e/pricing`
- `/e2e/profile-avatar-click-audit`
- `/e2e/rankings-guide`
- `/e2e/rankings-v2`
- `/e2e/redraft-core/b5/[screen]`
- `/e2e/redraft-core/home`
- `/e2e/redraft-core/matchup/[screen]`
- `/e2e/redraft-core/myteam/[screen]`
- `/e2e/redraft-core/shell`
- `/e2e/redraft-core/standings/[screen]`
- `/e2e/redraft-core/trades/[screen]`
- `/e2e/redraft-identity`
- `/e2e/redraft-league/[tab]`
- `/e2e/redraft-league/chat`
- `/e2e/redraft-league/deck/[tab]`
- `/e2e/redraft-league/draft-hq`
- `/e2e/redraft-league/football-home`
- `/e2e/redraft-league/home`
- `/e2e/redraft-league/screens/[tab]`
- `/e2e/reputation`
- `/e2e/roster`
- `/e2e/salary-cap-home/[leagueId]`
- `/e2e/salary-cap-league/[tab]`
- `/e2e/schedule-guide`
- `/e2e/schedule-settings`
- `/e2e/scoring-settings`
- `/e2e/screen-guide`
- `/e2e/settings`
- `/e2e/social-clips-grok`
- `/e2e/sports-alerts`
- `/e2e/standings-guide`
- `/e2e/subscription-entitlement`
- `/e2e/survivor-guillotine-league/[screen]`
- `/e2e/survivor-guillotine/[leagueId]`
- `/e2e/survivor/[leagueId]/[screen]`
- `/e2e/switching-league`
- `/e2e/tokens`
- `/e2e/tournament/[tournamentId]/[screen]`
- `/e2e/trade-evaluator`
- `/e2e/trades-guide`
- `/e2e/trades-league-guide`
- `/e2e/universal-preferences`
- `/e2e/user-stats`
- `/e2e/viral-league-invite`
- `/e2e/viral-social-sharing`
- `/e2e/waiver-wire`
- `/e2e/waiver-wire-live`
- `/e2e/waivers-guide`
- `/e2e/war-room-guide`
- `/e2e/week-guide`
- `/e2e/yahoo-paste-waivers`
- `/e2e/yahoo-receive`
- `/e2e/your-week-guide`
- `/e2e/zombie-league/[tab]`
- `/e2e/zombie/[leagueId]/[screen]`

</details>

<details><summary>early-access (1)</summary>

- `/early-access/confirm`

</details>

<details><summary>fantasy-baseball (1)</summary>

- `/fantasy-baseball/leagues`

</details>

<details><summary>fantasy-basketball (1)</summary>

- `/fantasy-basketball/leagues`

</details>

<details><summary>fantasy-coach (1)</summary>

- `/fantasy-coach`

</details>

<details><summary>fantasy-football (1)</summary>

- `/fantasy-football/leagues`

</details>

<details><summary>fantasy-media (2)</summary>

- `/fantasy-media`
- `/fantasy-media/[id]`

</details>

<details><summary>fantasy-ncaa (1)</summary>

- `/fantasy-ncaa`

</details>

<details><summary>fantasy-news (1)</summary>

- `/fantasy-news`

</details>

<details><summary>fantasy-os (2)</summary>

- `/fantasy-os`
- `/fantasy-os/executive`

</details>

<details><summary>feed (1)</summary>

- `/feed`

</details>

<details><summary>find-league (2)</summary>

- `/find-league`
- `/find-league/open-team/[listingId]`

</details>

<details><summary>forgot-password (1)</summary>

- `/forgot-password`

</details>

<details><summary>formats (1)</summary>

- `/formats/[format]`

</details>

<details><summary>geo-blocked (1)</summary>

- `/geo-blocked`

</details>

<details><summary>guilly (1)</summary>

- `/guilly/[[...view]]`

</details>

<details><summary>help (1)</summary>

- `/help`

</details>

<details><summary>horoscope (1)</summary>

- `/horoscope`

</details>

<details><summary>idp (3)</summary>

- `/idp/cap/[leagueId]`
- `/idp/contracts/[leagueId]`
- `/idp/defense-hub/[leagueId]`

</details>

<details><summary>import (4)</summary>

- `/import`
- `/import/[platform]`
- `/import/c2c`
- `/import/yahoo-receive`

</details>

<details><summary>import-loading (1)</summary>

- `/import-loading`

</details>

<details><summary>install (1)</summary>

- `/install`

</details>

<details><summary>invite (1)</summary>

- `/invite/accept`

</details>

<details><summary>ios-app (1)</summary>

- `/ios-app/plans`

</details>

<details><summary>join (3)</summary>

- `/join`
- `/join/[token]`
- `/join/bracket/[inviteCode]`

</details>

<details><summary>l (2)</summary>

- `/l/[leagueSlug]/moment/[momentId]`
- `/l/[leagueSlug]/watch`

</details>

<details><summary>leaderboards (1)</summary>

- `/leaderboards`

</details>

<details><summary>league (25)</summary>

- `/league/[leagueId]`
- `/league/[leagueId]/chop-auction`
- `/league/[leagueId]/commissioner/integrity`
- `/league/[leagueId]/constitution`
- `/league/[leagueId]/dispersal-draft/[draftId]`
- `/league/[leagueId]/dispersal-draft/setup`
- `/league/[leagueId]/disputes`
- `/league/[leagueId]/downsize`
- `/league/[leagueId]/draft`
- `/league/[leagueId]/draft-hq`
- `/league/[leagueId]/draft-results`
- `/league/[leagueId]/feed`
- `/league/[leagueId]/guillotine-tiebreak`
- `/league/[leagueId]/intelligence`
- `/league/[leagueId]/log`
- `/league/[leagueId]/manager-hub`
- `/league/[leagueId]/matchups`
- `/league/[leagueId]/orphan-teams`
- `/league/[leagueId]/rate-commissioner`
- `/league/[leagueId]/settings`
- `/league/[leagueId]/standings`
- `/league/[leagueId]/supplemental-draft/setup`
- `/league/[leagueId]/tanking-flag/[flagId]`
- `/league/[leagueId]/zombie-commissioner`
- `/league/[leagueId]/zombie-tracker`

</details>

<details><summary>league-groups (1)</summary>

- `/league-groups`

</details>

<details><summary>league-templates (1)</summary>

- `/league-templates`

</details>

<details><summary>league-transfer (1)</summary>

- `/league-transfer`

</details>

<details><summary>league-types (3)</summary>

- `/league-types`
- `/league-types/[type]`
- `/league-types/faq`

</details>

<details><summary>leagues (4)</summary>

- `/leagues`
- `/leagues/[leagueId]`
- `/leagues/[leagueId]/admin/model`
- `/leagues/[leagueId]/rivalries/[rivalryId]`

</details>

<details><summary>legacy (1)</summary>

- `/legacy`

</details>

<details><summary>legacy-import (1)</summary>

- `/legacy-import`

</details>

<details><summary>live (1)</summary>

- `/live`

</details>

<details><summary>login (1)</summary>

- `/login`

</details>

<details><summary>logout (1)</summary>

- `/logout`

</details>

<details><summary>madness (1)</summary>

- `/madness/leagues/create`

</details>

<details><summary>manager-compare (1)</summary>

- `/manager-compare`

</details>

<details><summary>manager-hub (1)</summary>

- `/manager-hub`

</details>

<details><summary>market-movers (1)</summary>

- `/market-movers`

</details>

<details><summary>matchup-simulator (1)</summary>

- `/matchup-simulator`

</details>

<details><summary>media (1)</summary>

- `/media`

</details>

<details><summary>meditation (1)</summary>

- `/meditation`

</details>

<details><summary>messages (1)</summary>

- `/messages`

</details>

<details><summary>mission (1)</summary>

- `/mission`

</details>

<details><summary>mock-draft (5)</summary>

- `/mock-draft`
- `/mock-draft/[draftId]/replay`
- `/mock-draft/join`
- `/mock-draft/share/[shareId]`
- `/mock-draft/share/[shareId]/replay`

</details>

<details><summary>mock-draft-simulator (1)</summary>

- `/mock-draft-simulator`

</details>

<details><summary>my-players (1)</summary>

- `/my-players`

</details>

<details><summary>no-gambling-policy (1)</summary>

- `/no-gambling-policy`

</details>

<details><summary>offline (1)</summary>

- `/offline`

</details>

<details><summary>onboarding (2)</summary>

- `/onboarding`
- `/onboarding/funnel`

</details>

<details><summary>orphan-teams (1)</summary>

- `/orphan-teams`

</details>

<details><summary>paid-restricted (1)</summary>

- `/paid-restricted`

</details>

<details><summary>partner-code (1)</summary>

- `/partner-code`

</details>

<details><summary>partners (2)</summary>

- `/partners`
- `/partners/portal`

</details>

<details><summary>player (1)</summary>

- `/player/[playerId]`

</details>

<details><summary>player-command-center (1)</summary>

- `/player-command-center`

</details>

<details><summary>player-compare (1)</summary>

- `/player-compare`

</details>

<details><summary>player-comparison (1)</summary>

- `/player-comparison`

</details>

<details><summary>player-comparison-lab (1)</summary>

- `/player-comparison-lab`

</details>

<details><summary>player-values (1)</summary>

- `/player-values`

</details>

<details><summary>players (2)</summary>

- `/players`
- `/players/[slug]`

</details>

<details><summary>podcast (2)</summary>

- `/podcast`
- `/podcast/[id]`

</details>

<details><summary>power-rankings (1)</summary>

- `/power-rankings`

</details>

<details><summary>pricing (1)</summary>

- `/pricing`

</details>

<details><summary>privacy (2)</summary>

- `/privacy`
- `/privacy/choices`

</details>

<details><summary>pro (1)</summary>

- `/pro`

</details>

<details><summary>profile (2)</summary>

- `/profile`
- `/profile/[username]`

</details>

<details><summary>projections (1)</summary>

- `/projections`

</details>

<details><summary>rankings (1)</summary>

- `/rankings`

</details>

<details><summary>referral (1)</summary>

- `/referral`

</details>

<details><summary>referrals (1)</summary>

- `/referrals`

</details>

<details><summary>reset-password (1)</summary>

- `/reset-password`

</details>

<details><summary>season-strategy (1)</summary>

- `/season-strategy`

</details>

<details><summary>settings (3)</summary>

- `/settings`
- `/settings/connect/sleeper`
- `/settings/security`

</details>

<details><summary>share (2)</summary>

- `/share/[shareId]`
- `/share/achievements`

</details>

<details><summary>signin (1)</summary>

- `/signin`

</details>

<details><summary>signup (1)</summary>

- `/signup`

</details>

<details><summary>sms-terms (1)</summary>

- `/sms-terms`

</details>

<details><summary>social-clips (2)</summary>

- `/social-clips`
- `/social-clips/[assetId]`

</details>

<details><summary>social-pulse (1)</summary>

- `/social-pulse`

</details>

<details><summary>sports (1)</summary>

- `/sports/[sport]`

</details>

<details><summary>standings (1)</summary>

- `/standings/[leagueId]`

</details>

<details><summary>startup-dynasty (1)</summary>

- `/startup-dynasty`

</details>

<details><summary>submit-league (1)</summary>

- `/submit-league`

</details>

<details><summary>success (1)</summary>

- `/success`

</details>

<details><summary>support (4)</summary>

- `/support`
- `/support/sign-in`
- `/support/success`
- `/support/welcome`

</details>

<details><summary>survivor (18)</summary>

- `/survivor/[leagueId]`
- `/survivor/[leagueId]/challenges`
- `/survivor/[leagueId]/chat`
- `/survivor/[leagueId]/chimmy`
- `/survivor/[leagueId]/commissioner`
- `/survivor/[leagueId]/episodes`
- `/survivor/[leagueId]/exile`
- `/survivor/[leagueId]/exile/tokens`
- `/survivor/[leagueId]/finale`
- `/survivor/[leagueId]/intel`
- `/survivor/[leagueId]/jury`
- `/survivor/[leagueId]/merge`
- `/survivor/[leagueId]/rules`
- `/survivor/[leagueId]/settings`
- `/survivor/[leagueId]/story`
- `/survivor/[leagueId]/swap`
- `/survivor/[leagueId]/tribal`
- `/survivor/[leagueId]/tribe`

</details>

<details><summary>survivor-guillotine (2)</summary>

- `/survivor-guillotine/[leagueId]`
- `/survivor-guillotine/setup`

</details>

<details><summary>team-invitation (1)</summary>

- `/team-invitation/[leagueId]`

</details>

<details><summary>terms (1)</summary>

- `/terms`

</details>

<details><summary>tokens (1)</summary>

- `/tokens`

</details>

<details><summary>tools (5)</summary>

- `/tools`
- `/tools/[tool]`
- `/tools/matchup-simulator`
- `/tools/player-decision`
- `/tools/public-league-discovery-harness`

</details>

<details><summary>tools-hub (1)</summary>

- `/tools-hub`

</details>

<details><summary>tournament (11)</summary>

- `/tournament`
- `/tournament/[tournamentId]`
- `/tournament/[tournamentId]/commissioner`
- `/tournament/[tournamentId]/control`
- `/tournament/[tournamentId]/drafts`
- `/tournament/[tournamentId]/forum`
- `/tournament/[tournamentId]/history`
- `/tournament/[tournamentId]/league`
- `/tournament/[tournamentId]/progress`
- `/tournament/[tournamentId]/standings`
- `/tournament/create`

</details>

<details><summary>tournament-entry (1)</summary>

- `/tournament-entry/[tournamentId]`

</details>

<details><summary>tournament-hub (6)</summary>

- `/tournament-hub`
- `/tournament-hub/[tournamentId]`
- `/tournament-hub/[tournamentId]/control`
- `/tournament-hub/[tournamentId]/join`
- `/tournament-hub/[tournamentId]/reveal`
- `/tournament-hub/new`

</details>

<details><summary>tournament-trophy (1)</summary>

- `/tournament-trophy/[tournamentId]`

</details>

<details><summary>track-record (1)</summary>

- `/track-record`

</details>

<details><summary>trade (1)</summary>

- `/trade/[id]`

</details>

<details><summary>trade-analyzer (1)</summary>

- `/trade-analyzer`

</details>

<details><summary>trade-evaluator (1)</summary>

- `/trade-evaluator`

</details>

<details><summary>trade-finder (1)</summary>

- `/trade-finder`

</details>

<details><summary>trade-history (1)</summary>

- `/trade-history`

</details>

<details><summary>upgrade (1)</summary>

- `/upgrade`

</details>

<details><summary>user (1)</summary>

- `/user/stats`

</details>

<details><summary>verify (1)</summary>

- `/verify`

</details>

<details><summary>vpn-blocked (1)</summary>

- `/vpn-blocked`

</details>

<details><summary>waiver-ai (1)</summary>

- `/waiver-ai`

</details>

<details><summary>waiver-wire (1)</summary>

- `/waiver-wire`

</details>

<details><summary>wallet (1)</summary>

- `/wallet`

</details>

<details><summary>war-room (1)</summary>

- `/war-room`

</details>

<details><summary>world-cup (3)</summary>

- `/world-cup`
- `/world-cup/create`
- `/world-cup/finish`

</details>

<details><summary>world-cup-intro (1)</summary>

- `/world-cup-intro`

</details>

<details><summary>zen (1)</summary>

- `/zen`

</details>

<details><summary>zombie (9)</summary>

- `/zombie/[leagueId]`
- `/zombie/[leagueId]/chat`
- `/zombie/[leagueId]/history`
- `/zombie/[leagueId]/items`
- `/zombie/[leagueId]/matchups`
- `/zombie/[leagueId]/rules`
- `/zombie/[leagueId]/settings`
- `/zombie/[leagueId]/standings`
- `/zombie/universe/[universeId]`

</details>
