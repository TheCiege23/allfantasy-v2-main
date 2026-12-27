/**
 * The win-back email for people who signed up, got both automatic reminders and never brought a league in.
 * The admin email screen fills this in; nothing sends it on its own. Those people were told "no more
 * reminders", so the first line owns that, and the `never_imported` audience emails each of them once, ever.
 */
export const WIN_BACK_DRAFT = {
  subject: "Your league never made it in",
  body: `Hey, it's Guap. We said no more reminders, so this is just me, once. I run 28 leagues, and I built AllFantasy myself.

You signed up but never brought a league in, so it's had nothing to show you.

The season's ending. This is when managers drift off and leagues fold. Bring yours in and League Health shows you what to fix before next year.

[Import my league](https://www.allfantasy.ai/import?utm_source=email&utm_medium=email&utm_campaign=winback)

It's free, and nothing changes on the site you play on.

Guap`,
} as const
