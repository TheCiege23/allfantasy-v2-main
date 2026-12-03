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

### Phase 4 — Everyday screens
Core home, import, league page, players. Align with work already planned, don't fork it: the league
page Sleeper-tabs plan, the Guillotine and Redraft redesigns.

### Phase 5 — Specialty formats and settings
Survivor (18 pages), brackets (20), Zombie (9), tournaments (17), settings.

### Phase 0 — Page census (runs alongside, read-only)
377 user-facing pages today. Mark each **keep / merge / retire** with its traffic and links in. Duplicates
are the cheapest simplification there is (four League Health views; `commissioner-os` 14 pages beside
`commissioner-hub`; `demo` 10). Nothing is deleted without the owner's yes.

## How it is worked

- Each phase is its own branch and PR. Build worktrees on C:, not G: (exFAT).
- Spanish copy changes with English (`lib/i18n/landing-copy.ts` and the other i18n files).
- Tests that assert on copy will change with it; update them in the same PR.
- Positioning to keep: "Is he playing?" is an all-sports alert hub; League Health saves commissioners
  work; commissioner pitch = automation (specialty leagues, keepers on the board, auto rookie draft, the Hub)
  plus the affiliate program.

## Status

| Phase | State |
|---|---|
| 0 Census | not started |
| 1 Front door | **live** — 2026-12-03 (#4536, search order #4537) |
| 2 League creation | **built, in review** — mockup approved 2026-12-03 (artifacts/simplify-phase2: classics first, out-of-season greyed, late-season leagues start next season). Next/Survivor fixes live (#4538). Left: the one-topic-per-screen fine-tune journey (the door opens League Settings for now) |
| 3 Commissioner | not started |
| 4 Everyday screens | not started |
| 5 Formats and settings | not started |
