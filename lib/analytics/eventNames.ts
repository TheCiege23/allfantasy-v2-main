/** Canonical analytics event names (stored in `AnalyticsEvent.event`). */

export const ANALYTICS_TOOL_PRODUCT = 'af_product'
export const ANALYTICS_TOOL_ENGINE = 'af_engine'

/**
 * Acquisition funnel — the authenticated customer journey that admin campaign
 * reporting is built on.
 *
 * These are SERVER-emitted and first-party by design. Per the launch decision, admin
 * funnel truth comes from the database (AppUser / AnalyticsEvent / Stripe webhooks);
 * GA4 and Meta Pixel are reported separately as estimates and are never summed with
 * these. Ad-blockers suppress pixel data heavily for this audience, so a client beacon
 * cannot be the authoritative source for a stage that decides revenue attribution.
 *
 * A redirect is never a completion: SIGNUP_COMPLETED fires only after a committed
 * account row exists.
 */
export const ACQUISITION = {
  /**
   * A genuine customer-facing landing-page visit.
   *
   * Client-triggered but SERVER-validated: the browser fires the beacon (so React
   * rerenders and Next's link prefetching of `/` cannot inflate it the way a server
   * component render would), while the server owns everything that matters — event
   * allowlisting, campaign attribution from httpOnly cookies, the session-derived
   * userId, and deduplication.
   *
   * Honest limitation: a beacon can be suppressed by an ad-blocker, so this is a FLOOR,
   * not a census. That is exactly why it is never the denominator of record for revenue
   * decisions — signup and activation are server-authoritative and are what campaigns
   * are judged on.
   */
  LANDING_VIEWED: 'acquisition.landing_viewed',
  /**
   * What a signed-out visitor did on a front page before signing up (2027-01-02). Client beacons, gated by
   * the server like LANDING_VIEWED, each counted once per visitor per thing per 30 minutes (frontDoor.ts).
   * A search records its sport and how it ended, never what was typed or who it found.
   */
  PLAYER_SEARCHED: 'acquisition.player_searched',
  STORE_BADGE_TAPPED: 'acquisition.store_badge_tapped',
  LANDING_SCROLLED: 'acquisition.landing_scrolled',
  /**
   * Someone typed a Sleeper username into a public form, no account needed (2026-12-24). `surface` meta says
   * which form. The username itself is never stored.
   */
  USERNAME_SUBMITTED: 'acquisition.username_submitted',
  /** The public League Health report was shown. */
  REPORT_VIEWED: 'acquisition.report_viewed',
  /** That report was sent to a league: the share sheet finished, the link was copied, or a text or WhatsApp was opened. */
  REPORT_SHARED: 'acquisition.report_shared',
  /**
   * A signed-out visitor opened a public player page (`/players/<name>`, 2026-12-30). Client beacon,
   * server-gated like LANDING_VIEWED. Its meta says how they reached it: `entry` is `referrer`, `direct` or
   * `inside`, and `referrer_host` is the outside site ("google.com") when there was one.
   */
  PLAYER_PAGE_VIEWED: 'acquisition.player_page_viewed',
  /** Somebody else opened a link shared that way. Client beacon, server-gated like LANDING_VIEWED. */
  SHARED_REPORT_OPENED: 'acquisition.shared_report_opened',
  /**
   * The sign-up screen was shown to a real browser (2026-12-03). Client beacon, server-gated exactly like
   * LANDING_VIEWED — the af_anon_id cookie is required and one counts per visitor per 30 minutes — so it is
   * a floor, not a census. Landing -> this -> SIGNUP_COMPLETED is the front-door funnel Phase 1 is judged on.
   */
  SIGNUP_STARTED: 'acquisition.signup_started',
  /** A committed AppUser row now exists. Never emitted from a redirect or a callback. */
  SIGNUP_COMPLETED: 'acquisition.signup_completed',
  /** Email/verification confirmed for an existing account. */
  EMAIL_VERIFIED: 'acquisition.email_verified',
  /** An external league import began (provider chosen, credentials/identifier accepted). */
  IMPORT_STARTED: 'acquisition.import_started',
  /** An external league import finished; `outcome` meta distinguishes full/partial/failed. */
  IMPORT_COMPLETED: 'acquisition.import_completed',
  /** First meaningful dashboard load for a user — the activation moment. */
  DASHBOARD_ACTIVATED: 'acquisition.dashboard_activated',
} as const

/**
 * The paid half of the funnel (2026-11-15). Both server-emitted through recordFunnelEvent, so campaign
 * attribution rides along exactly as it does for signup. `entry_source` (meta) names the surface that
 * sent the buyer to /upgrade — e.g. `lock_player_depth` for the /core player-depth lock card — so the
 * admin can see which locked feature actually sells (lib/monetization/upgradeEntrySource.ts).
 */
export const MONETIZATION = {
  /** Client signals for contextual plan offers. The beacon cannot emit payment events. */
  OFFER_VIEWED: 'product.monetization.offer_viewed',
  OFFER_CLICKED: 'product.monetization.offer_clicked',
  TOKEN_CHECKOUT_STARTED: 'monetization.token_checkout_started',
  TOKEN_PURCHASE_CONFIRMED: 'monetization.token_purchase_confirmed',
  /** A Stripe Checkout Session was created for a subscription. */
  CHECKOUT_STARTED: 'monetization.checkout_started',
  /** checkout.session.completed for a subscription, after the paid-state refusal check. Webhook-confirmed only. */
  PAID_CONVERSION_CONFIRMED: 'monetization.paid_conversion_confirmed',
  /**
   * An AF Pro free trial began (checkout completed with nothing charged — lib/monetization/freeTrial.ts).
   * NOT a paid conversion: that is recorded when the first real charge lands, with `from_trial: true`.
   */
  TRIAL_STARTED: 'monetization.trial_started',
  /**
   * Retention (2026-11-15, lib/billing/retention.ts). Webhook-recorded, once per Stripe INVOICE
   * (`meta.invoice_id`) for the payment pair, once per subscription for the cancellation.
   */
  PAYMENT_FAILED: 'monetization.payment_failed',
  /** A payment that succeeded on a subscription that was past due: the card was fixed. */
  PAYMENT_RECOVERED: 'monetization.payment_recovered',
  SUBSCRIPTION_CANCELED: 'monetization.subscription_canceled',
  /**
   * An existing Pro / Commissioner subscription was switched to AF Supreme in place (prorated —
   * lib/monetization/supremeSwitch.ts). Recorded when Stripe accepted the switch and its payment.
   */
  PLAN_SWITCHED: 'monetization.plan_switched',
} as const

/** Create-league funnel (client beacon + server confirmation). */
export const CREATE_LEAGUE = {
  FUNNEL_OPEN: 'product.create_league.funnel_open',
  STEP_ENTER: 'product.create_league.step_enter',
  STEP_DURATION: 'product.create_league.step_duration',
  SUBMIT: 'product.create_league.submit',
  SUCCESS_CLIENT: 'product.create_league.success_client',
  FAIL_CLIENT: 'product.create_league.fail_client',
  FUNNEL_ABANDON: 'product.create_league.funnel_abandon',
  SERVER_SUCCESS: 'product.create_league.server_success',
  SERVER_FAIL: 'product.create_league.server_fail',
  /** A step's own checks passed and the commissioner moved forward from it. */
  STEP_COMPLETE: 'product.create_league.step_complete',
  /** Back button, or jumping to an earlier step from the progress bar or a review Edit link. */
  STEP_BACK: 'product.create_league.step_back',
  /**
   * An inline validation message was shown. Meta carries `field`, `code` and `step` ONLY —
   * never the value the person typed. Emitted once per field+code per visit.
   */
  VALIDATION_ERROR: 'product.create_league.validation_error',
  /** A saved draft was restored on return. */
  DRAFT_RESTORED: 'product.create_league.draft_restored',
} as const

/**
 * "Fine-tune your league", behind the Draft tab's door before the draft (components/league-settings/fine-tune).
 * meta: leagueId, screen or topic. Never a setting's value.
 */
export const LEAGUE_FINE_TUNE = {
  /** A fine-tune screen opened: the topic list, a topic, or a full editor ("more:<panel>"). */
  SCREEN: 'product.league_fine_tune.screen',
  /** A topic saved from its short form. */
  SAVED: 'product.league_fine_tune.saved',
} as const

/**
 * "Review your import" screen. Meta carries warning CODES, counts and the provider id — never
 * league, team, owner or player names.
 */
export const IMPORT_REVIEW = {
  SHOWN: 'product.import_review.shown',
  WARNING_SHOWN: 'product.import_review.warning_shown',
  WARNING_FIXED: 'product.import_review.warning_fixed',
  RERUN: 'product.import_review.rerun',
  CONFIRMED: 'product.import_review.confirmed',
  ABANDONED: 'product.import_review.abandoned',
} as const

/**
 * The weekly recap's trip out of AllFantasy and back (client beacons). The share sheet runs on the
 * phone and tells us nothing, and before these the funnel read "43 pushes, 0 joins" with no way to
 * tell "nobody shared" from "people shared and nobody tapped". `product.` keeps them inside the
 * beacon's allowlist. A beacon can be blocked, so every count is a floor.
 */
export const RECAP_SHARE = {
  /** Tapped "Share with your league" under a recap. meta: leagueId. */
  TAP: 'product.recap_share.tap',
  /** How that tap ended. meta: leagueId, outcome (shared | copied | cancelled | failed), hasLink. */
  DONE: 'product.recap_share.done',
  /** Someone opened an invite link (signed in or not). meta: leagueId, src, signedIn, returning. */
  INVITE_OPEN: 'product.league_invite.open',
  /** That link's join succeeded. meta: leagueId, src, memberOnly, alreadyMember. */
  INVITE_JOINED: 'product.league_invite.joined',
} as const

/** Engagement (server or client). */
export const ENGAGEMENT = {
  DRAFT_COMPLETED: 'engagement.draft_completed',
  WAIVER_RUN: 'engagement.waiver_run_completed',
  TRADE_PROCESSED: 'engagement.trade_processed',
  MATCHUP_CENTER_VIEW: 'engagement.matchup_center_view',
  COMMISSIONER_SETTINGS: 'engagement.commissioner_settings_save',
  /** User claimed an open team via invite link (`/join/[token]`). */
  JOIN_INVITE_TEAM_CLAIM: 'engagement.join_invite.team_claim',
} as const

export const AI_USAGE = {
  MATCHUP_ANALYSIS: 'ai.matchup_analysis',
  START_SIT: 'ai.start_sit',
} as const

/** Live draft room (client beacons — complements server draft lifecycle). */
export const DRAFT_ROOM = {
  START_DRAFT: 'engagement.draft_room.start_draft',
  PICK: 'engagement.draft_room.pick',
  QUEUE_ADD: 'engagement.draft_room.queue_add',
  NOMINATE: 'engagement.draft_room.nominate',
  CHAT_SEND: 'engagement.draft_room.chat_send',
  MOBILE_TAB: 'engagement.draft_room.mobile_tab',
  FILTER_POSITION: 'engagement.draft_room.filter_position',
  FILTER_TEAM: 'engagement.draft_room.filter_team',
  POOL_FILTER: 'engagement.draft_room.pool_filter',
  SORT: 'engagement.draft_room.sort',
  SEARCH: 'engagement.draft_room.search',
  AUTOPICK_QUEUE: 'engagement.draft_room.autopick_queue',
  AWAY_MODE: 'engagement.draft_room.away_mode',
  AI_ADP_SORT: 'engagement.draft_room.ai_adp_sort',
  AI_QUEUE_REORDER: 'engagement.draft_room.ai_queue_reorder',
  AI_REORDER_EXPLAIN_TOGGLE: 'engagement.draft_room.ai_reorder_explain_toggle',
  /** Successful copy of invite link from draft top bar (inline or menu). */
  INVITE_COPY: 'engagement.draft_room.invite_copy',
  /** Commissioner toggles league-wide auto-pick (Draft UI settings). */
  COMMISSIONER_AUTOPICK_LEAGUE: 'engagement.draft_room.commissioner_autopick_league',
  /** Commissioner toggles “force auto-pick” for orphan/expired flows. */
  COMMISSIONER_FORCE_AUTOPICK: 'engagement.draft_room.commissioner_force_autopick',
  /** Member without a roster claims a placeholder team from the draft manager strip. */
  CLAIM_SLOT: 'engagement.draft_room.claim_slot',
  /** Opened draft pick trade modal from a board cell (prefilled offer). */
  TRADE_OPEN_FROM_BOARD: 'engagement.draft_room.trade_open_from_board',
} as const

/** World Cup AI CTA panel events (client-side beacons). */
export const WORLD_CUP_CTA = {
  /** Panel mounted and chips became visible (fires once per mount). */
  VIEWED: 'wc.ai_cta.viewed',
  /** User clicked an unlocked CTA chip. */
  CLICKED: 'wc.ai_cta.clicked',
  /** User clicked a locked CTA chip (shows they noticed it but aren't entitled). */
  LOCKED_CLICKED: 'wc.ai_cta.locked_clicked',
  /** User clicked an upgrade/unlock link next to a tier row label. */
  UPGRADE_CLICKED: 'wc.ai_cta.upgrade_clicked',
  /** API call completed successfully and a result was rendered. */
  SUCCESS: 'wc.ai_cta.success',
  /** API call failed or returned an error. */
  ERROR: 'wc.ai_cta.error',
  /** Token-confirmation dialog was surfaced to the user (status 409). */
  TOKEN_CONFIRM_OPENED: 'wc.ai_cta.token_confirm_opened',
  /** User accepted the token-confirmation dialog. */
  TOKEN_CONFIRM_ACCEPTED: 'wc.ai_cta.token_confirm_accepted',
} as const

/** World Cup Daily Edge Report events (client-side beacons). */
export const WORLD_CUP_EDGE_REPORT = {
  /** Card mounted and deterministic sections became visible. */
  VIEWED: 'wc.edge_report.viewed',
  /** User clicked the "Unlock coaching" button. */
  UNLOCK_CLICKED: 'wc.edge_report.unlock_clicked',
  /** User confirmed the token spend dialog. */
  TOKEN_CONFIRMED: 'wc.edge_report.token_confirmed',
  /** Coaching was served from cache (same-day free repeat access). */
  CACHE_HIT: 'wc.edge_report.cache_hit',
  /** Coaching block successfully rendered (after POST returns coaching data). */
  COACHING_LOADED: 'wc.edge_report.coaching_loaded',
  /** Fetch or coaching generation returned an error. */
  ERROR: 'wc.edge_report.error',
  /** Commissioner clicked "Post to pool chat" on the coaching post idea. */
  POST_TO_CHAT_CLICKED: 'wc.edge_report.post_to_chat_clicked',
  /** User clicked a feedback button (👍/👎 + optional not-helpful reason). */
  FEEDBACK_CLICKED: 'wc.edge_report.feedback_clicked',
} as const

/** Engine / ops (often sampled before persist). */
export const ENGINE = {
  JOB: 'engine.job',
  API_FAILURE: 'engine.api_failure',
  NOTIFICATION_DISPATCH: 'engine.notification_dispatch',

  // ── Draft room server-side telemetry ───────────────────────────────────────
  // These events are written at 10 % sample rate (AF_ANALYTICS_ENGINE_SAMPLE_RATE)
  // so they don't overwhelm the AnalyticsEvent table at peak draft volume.

  /** A draft pick was accepted and persisted. */
  DRAFT_PICK_SUBMITTED: 'engine.draft.pick_submitted',
  /**
   * A pick returned DRAFT_PICK_RACE_RETRY (P2002 unique-constraint collision or
   * optimistic-lock sentinel mismatch). Track rate to decide if pessimistic
   * Redis locking is warranted (threshold: >2 % of picks in prod).
   */
  DRAFT_PICK_RACE: 'engine.draft.pick_race',
  /** GET /api/leagues/[id]/draft/session (state poll). */
  DRAFT_STATE_POLL: 'engine.draft.state_poll',
  /** POST /api/draft/[draftId]/pusher-auth (Pusher channel auth). */
  PUSHER_AUTH: 'engine.draft.pusher_auth',

  // ── Distributed lock telemetry ─────────────────────────────────────────────
  /**
   * Another Vercel instance held the per-league draft lock when this instance
   * tried to acquire it. Signals a genuine concurrent write; client should 409.
   */
  DRAFT_LOCK_CONTENDED: 'engine.draft.lock_contended',
  /**
   * Redis + Postgres lock infrastructure both unavailable. Request proceeded
   * without a lock (fail-open) — DB constraints remain the safety layer.
   */
  DRAFT_LOCK_TIMEOUT: 'engine.draft.lock_timeout',
} as const

/**
 * Legacy Honesty Pack — states where the UI told the user the truth about data quality.
 * Payloads must never contain Sleeper usernames, emails, league names, or provider data.
 */
export const LEGACY_HONESTY = {
  // `product.` prefix keeps these inside the client beacon's allowlist
  // (app/api/analytics/beacon) so impressions fire client-side ONCE per notice, never
  // per status poll.
  AUTH_REQUIRED_SHOWN: 'product.legacy_honesty.auth_required_shown',
  LINK_REQUIRED_SHOWN: 'product.legacy_honesty.link_required_shown',
  IMPORT_PARTIAL_SHOWN: 'product.legacy_honesty.import_partial_shown',
  IMPORT_FAILED_SHOWN: 'product.legacy_honesty.import_failed_shown',
  DATA_STALE_SHOWN: 'product.legacy_honesty.data_stale_shown',
  EXTERNAL_PLATFORM_REDIRECT_CLICKED: 'product.legacy_honesty.external_platform_redirect_clicked',
  INTELLIGENCE_LOW_CONFIDENCE_SHOWN: 'product.legacy_honesty.intelligence_low_confidence_shown',
  RETRY_CLICKED: 'product.legacy_honesty.retry_clicked',
} as const
