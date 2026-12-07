# Simplify AllFantasy — project plan

Started 2026-12-03. Owner's goal: **simple, simple, simple.** Every page shows only what the person
needs right now, and depth is a journey the person *chooses* to start — never one we start for them.

Why now: ad traffic reaches the first signup page and leaves. A reviewer from another fantasy app put
it plainly: too much information on each screen; commissioners and players are new to what we built;
oversimplify until they are used to it, then add complexity.

---

## The rules every page must pass

A page is not done until it passes all ten. Review each change against this list, with screenshots.

1. **One job.** The headline says what the page is for, in plain words. If it needs two headlines, it is two pages.
2. **One main button** the user can see without scrolling, on a phone. Everything else is visibly secondary.
3. **Three decisions or fewer before the user gets something.** Everything else gets a sensible default.
4. **More is opt-in.** Extra settings, charts, history and explanations sit behind a closed door that says
   what is behind it ("Customize scoring, rosters and waivers"). Opening it is the user saying "yes, I want
   the journey". It stays open for them next time.
5. **Say each number once.** No repeated counts, no methodology on the main view, no internal terms.
6. **Mistakes show where they are.** A blocked button scrolls to and focuses the field that needs fixing.
7. **Never offer what cannot work now.** Out-of-season formats say when they return ("Back for the 2027
   NFL season") instead of failing at the end.
8. **Phone first.** One column, main action within thumb reach.
9. **At most one upgrade ask per screen**, and only after the page has helped. Never in someone's first minute.
10. **Shown, not claimed.** Before/after screenshots on desktop and phone, light and dark, for every change.

## Every device: phone, tablet and PC

"Phone first" (rule 8) is where a page starts, not the only screen it has to work on. Added 2026-12-04
after the first tablet and PC pass found problems that phone-only checks cannot see.

- **Measure every size class before calling a page done.** The 19 phone, foldable and Duo sizes
  (memory: fit-every-device), plus:
  - **Tablets, portrait:** iPad mini 744x1133, iPad Air 11" 820x1180, iPad Pro 13" 1032x1376,
    Galaxy Tab S9 800x1280.
  - **Tablets, landscape:** iPad Air 11" 1180x820, Galaxy Tab S9 1280x800.
  - **PCs:** 1280x800, 1366x768, 1440x900, 1920x1080.
  - **Phones in landscape:** iPhone 17 874x402, Galaxy S25 780x360.
- **Check the whole page, not just the part you changed.** Every visible control is at least 44px on
  a touch screen, all visible text is at least 12px, and nothing runs past the edge. The first
  checks looked only at new elements, and that is how 11px sign-in labels were marked as passing.
- **Touch is about the input, not the width.** An iPad in landscape is wide enough to get the
  desktop layout, but it is still a finger. Touch rules apply on any touch screen at any width.
- **Hover is never the only way to learn something.** A `title` tooltip cannot be opened by a
  finger. If words matter, put them on screen.
- **Light and dark, on every page.** Screenshot both. A page that keeps a dark background while its
  text follows light mode is unreadable.
- **PC gets a keyboard path.** Tab reaches every control in order, Enter submits, Esc closes,
  and focus is visible. Hover effects only under `(hover: hover)`, so they don't stick after a tap.
- **Use the width sensibly on PC.** Forms stay a narrow, centred card (the usual pattern). Lists and
  dashboards may add a second column on PC instead of stretching one column across 1920px.

## The journey pattern

Every flow has a **simple path** that finishes fast, and a **door** to depth.

```
Simple path (default)                    Door (user opts in)
---------------------------------        -----------------------------------------
Answer 1-3 questions -> done            "Want to fine-tune it?  [Yes, show me]"
Land on a page with ONE next step        -> one topic per screen, can stop any time
Defaults are good enough to play         -> "Done" returns to the simple view
```

Examples:
- **League creation:** sport -> format -> name -> **Create**. Customizing is offered on the new league's
  home, any time before the draft, one topic at a time.
- **League Health:** "2 managers need you" with one action each (copy the message). The score, charts and
  history are behind "See the details".
- **Signup:** Continue with Google / Apple. Email is behind "Use email instead".

## Phases

Each phase runs the same way: **mockup -> owner approves -> build -> screenshots -> ship -> measure.**
Nothing is rebuilt before its mockup is approved.

### Phase 1 — The front door (start here)
- **Landing:** hero leads with "Is he playing?" for every sport an injury feed covers (NBA, NHL,
  MLB, NFL — college sports and soccer publish no injury reports, so they get no chip), one
  button. Guests can try a player search without an account. Seven sections become three: hero,
  "for commissioners", FAQ (collapsed).
- **Signup:** one headline matching the ad, Google/Apple first, email behind a link, no "confirm
  password", name asked later. Ads pass `?from=` so the page matches what they clicked.
- **League invite page:** league name, who invited them, one-tap Google/Apple join, league kept in view
  through signup.
- **Measure:** landing -> signup start, signup completion, invite -> joined. Take a baseline first.

### Phase 2 — League creation
- First question: **"What do you want to do?"** Join a league (code) / Bring my league (import) /
  Start a new one.
- Start new: sport -> format -> name -> Create. Redraft, dynasty, keeper and best ball first;
  specialty formats behind "Try something different". Out-of-season formats greyed with their return date.
- Fixes already found: Next that does nothing on a phone (no scroll to the empty name field,
  `CreateLeagueWizard.tsx` `goNext`); Survivor's "not enough season" shown only after the draft date
  (`form-completion.ts`).
- Customizing moves to the league's home as an opt-in journey, available until the draft.

### Phase 3 — Commissioner: League Health and the Hub
- One League Health, not four (`commissioner-os/league-health`, `core-app/commissioner`, `dash-v2`,
  `league/native` — confirm which are live first).
- Main view: "N managers need you", each with the step (nudge / warn / find a replacement) and
  the copy-ready message. Score and charts behind "See the details".
- Hub: one "this week" list of what needs the commissioner; automations as plain on/off switches.
- **Hub built 2026-12-05, following the mockup** (the user chose it over the 2026-12-02 "every card
  open, League health first"). On the league page's Commissioner Hub, "N things this week" leads, and
  its first row is "N managers need you" with their names; Open goes to League health. Everything
  else sits behind four closed sections: **Automations · N on** (each switch is a name and one line),
  **Managers and who can run the league** (League health, Member Settings, autopilot and open seats),
  **Rules and settings**, and **Reports and history** (the recap, disputes and the activity log).
  "League care" is split across them. An old `#af-lsh-…` link opens the section holding its card.
- **Signed off by the owner 2026-12-05**, on screenshots of `main` (d2f8405d2): phone light and dark,
  tablet, PC, before the first season, and the My Leagues chip in season and before it. Fit at 31 sizes:
  no text under 12px, nothing past the edge. Two items left open:
  - The upgrade buttons "Unlock with AF Commissioner" and "Get AF Commissioner" are 36px tall (44px
    is the floor), and the two of them sit on one page (rule 9: at most one upgrade ask).
  - "Nudge all" still sits beside each manager's own step on League health (rule 2). The owner's call.

### Phase 4 — Everyday screens
Core home, import, league page, players. Align with work already planned, don't fork it: the league
page Sleeper-tabs plan, the Guillotine and Redraft redesigns.

### Phase 5 — Specialty formats and settings
Survivor (18 pages), brackets (20), Zombie (9), tournaments (17), settings.

### Phase 0 — Page census (runs alongside, read-only)
377 user-facing pages today. Mark each **keep / merge / retire** with its traffic and links in. Duplicates
are the cheapest simplification there is (four League Health views; `commissioner-os` 14 pages beside
`commissioner-hub`; `demo` 10). Nothing is deleted without the owner's yes.

#### `/demo` census, 2026-12-04, done the same day

**Traffic is close to zero.** Over the last 30 days `AnalyticsEvent` shows these opens on any
`/demo` page:
- 34 on 2026-12-04 in one burst from two desktop browsers, one open per page (every team, every
  format), which looks like a walk-through rather than visitors;
- 5 from Google's ad crawler (`AdsBot-Google`);
- 2 others.

The 142 `meta.PageView` rows come from 4 signed-in accounts. For scale, the landing page had 138
opens in the same window. The whole `/demo` tree is `noindex`, so search sends no one.

**Links in:**
- `/demo` is linked from the landing nav (top bar and phone menu), the import page ("Try the demo")
  and pricing.
- `/demo/formats/<type>` is linked from each of the 13 `/league-types/<type>` SEO pages.
- Every other page is reached only from inside the demo.

| Page | What it is | Recommendation |
|---|---|---|
| `/demo` | the live demo league's Home, on the real `LeagueHome` screen | **Keep.** It is the only one linked from outside |
| `/demo/standings` | that league's standings | **Keep** |
| `/demo/teams/[slot]` (12) | one team's roster | **Keep.** They open from team names on Home and Standings |
| `/demo/trades` | the league's trade feed | **Keep** |
| `/demo/formats/[type]` and `…/standings` (14 types; 13 have an SEO page) | a sample league per league type | **Keep.** These are the SEO pages' "see an example" target |
| `/demo/redraft/[[...screen]]` | the redraft league's own screens: draft day, draft room, players, trades, news, dues | **Merge with `/demo/formats/redraft`.** The rail lists "Redraft league" and "Redraft example" as two separate leagues. Keep the richer `/demo/redraft` and point the other at it |
| `/demo/formats` | a grid of every league type | **Merge into `/league-types`**, the public hub that already lists them. The demo rail lists every type too |
| `/demo/players` | Player Finder against demo rosters | **Retire.** It is a tool, not the league; the public `/players` exists. Rule 1: the demo's one job is "see what a league looks like" |
| `/demo/trade-evaluator` | what-if trade between demo teams | **Retire**, for the same reason; the public `/trade-evaluator` exists |
| `/demo/chimmy` | Chimmy chat on demo data (calls `/api/demo/chimmy`) | **Retire**, for the same reason; the public `/chimmy` exists. It is also the one demo page that spends AI calls on anonymous visitors |

**Done 2026-12-04, with the owner's yes.**
- The demo menu is now Home, Standings and Trades, plus the rail. The rail lists one redraft
  league.
- Each retired or merged page redirects (temporary, exact paths in `next.config.js`):
  - `/demo/chimmy` to `/chimmy`;
  - `/demo/players` to `/players`;
  - `/demo/trade-evaluator` to `/trade-evaluator`;
  - `/demo/formats` to `/league-types`;
  - `/demo/formats/redraft` to `/demo/redraft`, and its standings to `/demo/redraft/league`.
- Removed with them: the `/api/demo/chimmy`, `/api/demo/players` and `/api/demo/trade`
  routes; the components for those pages; the unused `DemoNav`; `lib/demo-league/chimmy.ts`
  and `trade.ts`; and the three demo Chimmy test files.
- `__tests__/demo-league/demo-census-retired.test.ts` pins the redirects and that no demo link
  points at a retired page.

## How it is worked

- Each phase is its own branch and PR. Build worktrees on C:, not G: (exFAT).
- Spanish copy changes with English (`lib/i18n/landing-copy.ts` and the other i18n files).
- Tests that assert on copy will change with it; update them in the same PR.
- Positioning to keep: "Is he playing?" is an all-sports alert hub; League Health saves commissioners
  work; commissioner pitch = automation (specialty leagues, keepers on the board, auto rookie draft, the Hub)
  plus the affiliate program.

## Status

Updated 2026-12-04, after #4588, #4589 and #4592. "Done" means: the ten rules, the UX-pattern list, the fit check above and
screenshots, with every high, medium and low audit finding fixed.

| Phase | State |
|---|---|
| 0 Census | **`/demo` done 2026-12-04**: keep 5, merge 2, retire 3, all applied (see the census under Phase 0). The four League Health views and the rest of the 377 pages are not started |
| 1 Front door | **done** 2026-12-04, including the light-mode invite page (backlog #1, ce779b7b). Landing, sign-up, sign-in and the invite page (#4536, #4537, #4542, #4545, #4552, #4562). Sign-up and invite tracking live from 2026-12-04 (#4544). Left: measure against that baseline |
| 2 League creation | **done** 2026-12-04. Three questions, classics first, out-of-season greyed, fine-tune one topic per screen, all audit findings fixed (#4538, #4539, #4540, #4541, #4543, #4555, #4559, #4560) |
| 3 Commissioner | **Built and audited 2026-12-05 (#4600, #4604, then the audit PR).** Screenshots taken on phone (390px) and desktop (1440px); the Hub is dark in every mode by design. The audit found and fixed: sections a commissioner opens now stay open next time, per league (rule 4; a section opened by a link is not remembered); badges, task tags, small buttons and automation descriptions went from 11-11.5px to 12px; buttons and tabs are 44px (sheet actions 48px) on touch screens, mouse sizes unchanged. Mockup approved (all four questions yes). One League Health: the shared card now leads with "N managers need you", each with one step (Nudge, then Warn with a copy-ready message the commissioner can send in-app, then Find a replacement after 14 idle days or a warning this week). Score, trend and charts sit behind "See the details". The Core Commissioner Hub uses that same card as the first fold under Managers. `/commissioner-os/league-health` redirects to the league page's Commissioner Hub, where the same card sits after "Needs you" (the Core Hub forwards commissioners there too), and its sidebar entry stays as a link to the redirect, because removing it broke the shell's module tests. The Core home Health tile is gone. "Message the whole league" moved under More tools, on both the Hub and the Overview. "Find a replacement" opens the league's Manage members editor; it does not post an open-seat invite yet. Left on disk, unused, for the owner to rule on deletion: `LeagueHealthView` (Commissioner OS) and the old Core `HealthPanel`. The Hub's single "N things this week" list, with automations, managers, rules and reports behind four sections, landed in #4604 |
| 4 Everyday screens | **League list done**: side list, phone tray and pager, `/leagues` (#4546, #4548, #4561, #4563, #4567). Audit item 13, which looks like the iOS back-swipe, was left as the audit suggested. **Core home done**: the approved v1 mockup from #4547 landed in #4548 (3ffb03d0), with `HomeGlance` in `components/core-app/home/HomeCards.tsx`. **Import done** (#4592): "Where do you play?" first, then one field per platform with help behind doors, all ticked by default, and a "Your N leagues are in" screen. **League page: mockup approved 2026-12-05**, with all four answers: the first phone tab follows the season (Draft, then Matchup); on PC the middle menu column and the "Viewing" switcher go and the tabs run across the top; "Enter draft room" shows only once the league is full or has a draft time; in season with nothing to fix there is no main button, just the score. Built in four steps. **Step 1, before the draft, done:** the Draft tab leads with "Fill your league" (one main button, Share invite link, and a seat bar) or "Draft day" (a countdown and Enter draft room), says the team count once, and puts the seats, the draft, the league settings and fine-tuning behind doors that stay open for whoever opened them (`components/league/draft-home/PredraftDraftHome.tsx`). **Step 2, in season, done:** the Matchup tab reads "This week" with the week and record above it, keeps the one score card, asks for a tap only when a starter cannot play (out, IR, suspended, bye or an empty slot, game not started: an alert with "Set lineup"), and puts the starters and bench and every matchup of the week behind doors remembered per league (`components/league/native/screens/NativeMatchupScreen.tsx`). The owner kept the "Every matchup this week" door (2026-12-05). Step 3, the phone top bar (back, league name, settings), is in its own PR. **PC tabs done** (#4614): on a PC the sections run as tabs across the top bar and the middle column (league card, "Viewing" switcher, section list) is gone; the league rail stays. **Players: mockup approved 2026-12-05, built** (PR pending): one list with Add (free agent, now) or Claim (on waivers, outlined) on each row, sorted by this week's projection; headline "Players" with the week and open bench spots; a "N claims waiting · See them" line only when claims exist, opening the claims view in run order with Up, Down and Cancel; one search (player or team), position chips, and a Filters door remembered per league holding the list (Available, Trending, All players), sort, rookies and watchlist; a full roster's Add opens "Who goes?" with the three weakest bench players first and everyone else behind a door; the watchlist star stays; Start A vs B left only on the Team tab |
| 5 Formats and settings | not started |

## Release follow-through

The open-team web release is live (#4639 and #4642). The passkey, invite and Zombie follow-through
(#4638), and the Players list and claim redesign (#4617), are merged. Track live status in the production
Railway release workflow.

| Journey | Scope |
|---|---|
| Landing → signup → Core | Keep the campaign message and signup intent through provider sign-in; measure signup start and completion by device. |
| Private invites and Find a League | Keep the same invite or team URL through the web and installed-app entry points. A Career Level difference is a commissioner alert. |
| Pricing and Clubhouse | Lead with each plan's most important benefits and the Clubhouse visitor's next action. Keep comparison, detailed benefits and community activity available on demand. |
| League pages | Use the same phase for the starting screen and the phone bar. Keep role-specific and specialty tools one tap away under More. |
| Tournament | Open a child league on its shared Settings and keep the hub on the tournament page. Edit tournament-wide rules through the existing owner-authorized save route. |
| Mobile releases | Web UI and server-side association fixes use the existing production release. Build new store binaries when the installed wrapper needs a change, following each store runbook. |

## Recommendations backlog: phone, tablet and PC

From the 2026-12-04 device pass: 5 public pages at 12 tablet, PC and phone-landscape sizes, on
production (read-only), plus code checks. Screenshots are in `artifacts/device-pass/`. Ranked by
harm to a real user.

1. **Done 2026-12-04 (ce779b7b).** **The invite page is unreadable in light mode, on every device.** `/join/[token]` keeps a dark
   background while its text follows light mode. The league name, "Mike invited you to join",
   "Have an account? Sign in", the step list and the Home link are near-black on navy. It affects
   anyone who has chosen light mode (a first visit defaults to dark). This is the main sign-up path
   for invited players.
2. **Done 2026-12-04 (8dac09ca).** **Text under 12px on every device.**
   - **Sign-in:** field labels ("Email, username or phone", "Password"), "Forgot password?",
     "Show password" and "Or use your email" are 11px.
   - **Sign-up:** the legal lines are 11 to 11.5px.
   - **Landing:** the footer and two labels in the example card are 11 to 11.5px.

   Fix once in the shared auth and legal styles.
3. **Done 2026-12-04 (8dac09ca).** **Touch targets under 44px on touch screens:**
   - the floating theme button (34px);
   - the Terms, Privacy and State notice links (15 to 16px tall) on sign-up and the invite page;
   - the landing's top Sign in and Sign up buttons in iPad landscape (36px), where the desktop nav
     appears under a finger.
4. **Done 2026-12-04 (#4576): the collapsed league list says what a dot means.** On a touch tablet
   a flagged league showed its status by colour alone; the words were in a hover tooltip a finger
   cannot open. Each flagged crest on the collapsed list now has one word under it: Fix, Check,
   Draft or Offer, in the dot's colour, 12px. Opening the list by default was ruled out (it leaves an
   iPad a ~290px page). Checked signed in on a production build with all four words raised in the
   local database: shown and unclipped at 744, 800, 820, 1032, 1180 and 1280 with touch, dark and
   light, contrast 4.73 to 8.89; hidden at 1440, where the open list's row says it.
5. **Done 2026-12-04 (d549cc50).** **The theme button says "Dark" in both modes.** Its label is "Current theme: Dark · Switch to AF
   Legacy theme" on a light page too, because it switches the colour family, not light/dark. Name it
   for what a tap does.
6. **Done 2026-12-04 (e748ea36).** **The funnel cannot tell phone from tablet from PC.** Each tracked event stores the user agent,
   but the admin funnel never splits by it. Add a phone / tablet / PC split, so Phase 1 can be
   measured per device.
7. **Done 2026-12-04: signed-in screens measured at tablet and PC sizes.** Core home, the league
   list, create league and the league page, on a signed-in local server with its own database (never
   production), at 744, 820, 1180 and 1366 (touch) and 1280, 1440, 1536 and 1920, dark and light.
   Nothing scrolled sideways at any size. Fixed in this pass:
   - **League page, iPad portrait:** the draft facts were cut to "90 sec…", "15 rou…", "12 tea…".
     They switched to four columns on the screen width, but the page column is ~470px there. They
     now follow the column's own width (four across from 660px).
   - **League page, both modes:** "Enter draft room" was 3.4:1 at best, and in light mode its label
     turned navy on pink. Now white on a deeper pink, 5.2:1.
   - **League page, light mode:** the "Invite friends to join" button, every "Edit" link and the 1/12
     count were pale pink on white (1.5 to 3.1:1). Now 6.4:1.
   - **League page:** "Practice with a mock draft" was a 28px tap target; now 44px.
   - **Core home and the league list, PC 1440 and 1536 with the list open:** the top bar wrapped and
     the account button fell onto a second row (119px tall, not 65). It now stays one row at every
     width.
   - **The nav, PC with the list open:** the Commissioner count badge sat 6px past the nav's edge.

   Left for item 10.
8. **Done 2026-12-04: PC polish.** From 1281px the landing page runs edge to edge. The page
   background, the nav and its bottom rule, the hero glow and the coloured commissioners band now
   reach the window edges. Before, they stopped 80px short at 1440 and 320px short at 1920. All
   content stays in the same 1280px column as before: at 1440 the text runs from 120 to 1320, and
   at 1280 nothing changes. Nothing scrolls sideways at 1281, 1440, 1920 or 2560, in dark or light.
   The hero had to go full width too, because its glow is cut off at the edge of its own box, and
   in a 1280px box that cut shows as a vertical seam.
9. **Carried over:**
   - **The `/demo` census is done and applied 2026-12-04** (see under Phase 0): keep 5, merge 2,
     retire 3.
   - **Core home is done:** the approved v1 mockup from #4547 landed in #4548 (3ffb03d0). Its fold headers went to 44px on the owner's call, 2026-12-04.
   - **Phase 3 audit done 2026-12-05.** Screenshots and the ten-rule pass; fixes listed in the Phase 3 row above.
10. **From the signed-in pass (item 7). Done 2026-12-04 (#4588 and #4589); the Players tab done 2026-12-05.**
    Measured signed in on a production build (own database, never production) at 31 phone, tablet,
    PC and landscape sizes: core home, the league list, create league and the league page as
    commissioner and as member. Before: 0 of 155 page checks clean, 437 failing elements. After:
    155 of 155, and a strict check (44px, no 40px allowance) clean on all five screens.
    - **Two floating buttons on the league page.** Fixed (#4588). The support crest now hides wherever
      the chat bubble is mounted; the chat drawer's "Need help? Message us" link already reaches
      support. The "Chimmy shortcuts" hint shows only with a mouse (an iPad in landscape has no
      keyboard to use it), sits above where the crest was, and its Dismiss is 24px tall in 12px
      text. Found on the way: when two chat docks were mounted at once, the first to unmount
      cleared the "dock is here" flag, so the crest came back next to the bubble. That flag is now
      counted (`markCommsDockMounted` in `components/core-app/comms/commsEvents.ts`).
    - **Touch targets under 44px on tablets.** Fixed with `(pointer: coarse)` rules (#4588, #4589),
      so any touch screen gets the phone's 44px floor and mouse users keep the compact sizes: the
      league page's buttons, side nav, "Viewing" switcher, heading icons, sub-tabs, rail and screen
      buttons; core home's "Connect a platform", "Contact support", "See all" links, playoff promo
      links, format chips, Sync now and the search field; the "?" tips (an invisible 44px hit area,
      same look); the theme picker, language chip and account rows; the league list's selects,
      search and "waiting on a draft" chip. Chimmy's own floating button was 24px: `h-13` does not
      exist in Tailwind 3.4. The full-width fold headers on core home ("When things happen", "Your
      league formats", "What Home doesn't track yet") measured 19-22px; the owner chose 44px at
      every size on 2026-12-04, and they are now 44px with the title and arrow centred.
    - **Phone top bar.** Fixed (#4589): at 280px the updates button sat 21px over the search button.
    - **11px labels.** Raised to 12px at their source rules (#4589): `.af-label` and the shell,
      home, league-list and league-page labels, chips, kickers, tab bar and nav. 12px is this plan's
      definition of done for text; the repo-wide guard (`type-floor.test.ts`) stays at 11px.
    - **The league Players tab** (`?view=players`, `app/league/[leagueId]/tabs/PlayersTab.tsx`). Done
      2026-12-05. Its 22 11px labels and stat headers, and the redraft position pill, are now 12px. On
      any touch screen the sub-tabs, position chips, filter toggles, Projection / Stats switch, selects,
      search fields and player rows are 44px (`tabs/players-tab.css`); the watchlist star keeps its 28px
      look with a 44px hit area. It used to be 32 to 40px on a tablet in a redraft league and about 21px
      in every other format, because the tab is shared and only redraft styled it. Measured in Chromium
      at 820px touch and 1440px mouse, redraft and dynasty: 44px everywhere on touch, mouse sizes
      unchanged.

What passed: nothing ran past the edge at any of the 12 sizes; the forms and the invite page stay a
centred card on PC; and phone landscape keeps the main action in the header.
