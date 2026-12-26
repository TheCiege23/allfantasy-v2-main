import { resolveLanguage } from '@/lib/i18n/constants';
import { messagesFor } from '@/lib/i18n/messages';
import { seasonRecapCaptionMessages } from '@/lib/core-app/messages/seasonRecapCaption';
import type { AchievementShareContext, ShareContent } from './types';

/**
 * Career Share's season recap.
 *
 * 🛑 IT IS NOT AN ACHIEVEMENT, AND IT WAS BEING CAPTIONED AS ONE. The screen has always asked for
 * `season_recap`; the type did not exist, so the route fell back to `winning_matchup` and the caption
 * read "I just won my matchup vs my opponent" — about a matchup nobody mentioned, for the reader to
 * post as their own. A recap states the season's own figures and claims nothing else.
 */

export const RECAP_STYLES = ['balanced', 'hype', 'funny', 'humble', 'trash_talk', 'clean'] as const;
export type RecapStyle = (typeof RECAP_STYLES)[number];

const TONES: Record<RecapStyle, string> = {
  balanced: 'confident but even',
  hype: 'high-energy and excited',
  funny: 'light and funny',
  humble: 'modest and grateful',
  trash_talk: 'playful trash talk about fantasy results only, never about a person',
  clean: 'plain and factual, no slang',
};

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : undefined;

const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 10_000 ? value : undefined;

/** The recap's facts out of a request body: anything malformed is left out rather than repeated. */
export function readSeasonRecap(body: Record<string, unknown>): AchievementShareContext {
  const record = text(body.record);
  return {
    leagueName: text(body.leagueName),
    teamName: text(body.teamName),
    season: count(body.season),
    record: record && /^\d{1,3}-\d{1,3}(-\d{1,3})?$/.test(record) && !/^0-0(-0)?$/.test(record) ? record : undefined,
    leagueRank: count(body.leagueRank),
    trades: count(body.trades),
    titles: count(body.titles),
    style: RECAP_STYLES.includes(body.style as RecapStyle) ? body.style : undefined,
    language: resolveLanguage(typeof body.language === 'string' ? body.language : undefined),
  };
}

type Recap = {
  season?: number;
  record?: string;
  leagueRank?: number;
  trades?: number;
  titles?: number;
  style?: RecapStyle;
  language?: string;
} & Pick<AchievementShareContext, 'leagueName' | 'teamName'>;

/** The caption when Chimmy cannot write one. */
export function seasonRecapContent(context: AchievementShareContext, hashtags: string[]): ShareContent {
  const c = context as Recap;
  const m = messagesFor(seasonRecapCaptionMessages, c.language);
  const facts = [
    c.record && m.record(c.record),
    c.leagueRank && m.rank(c.leagueRank),
    c.trades && m.trades(c.trades),
    c.titles && m.titles(c.titles),
  ].filter(Boolean);
  const lead = m.lead(c.season ?? null, c.leagueName ?? null);
  return {
    title: m.title(c.season ?? null),
    text: `${facts.length ? `${lead}: ${facts.join(', ')}` : lead}.`,
    hashtags,
  };
}

export function seasonRecapCta(context: AchievementShareContext): string {
  return messagesFor(seasonRecapCaptionMessages, (context as Recap).language).cta;
}

/** The recap's part of the copywriter prompt: its facts, its tone, its language. */
export function seasonRecapPrompt(context: AchievementShareContext, sport: string): string {
  const c = context as Recap;
  const facts = [
    c.leagueName && `league="${c.leagueName}"`,
    c.teamName && `manager="${c.teamName}"`,
    c.season && `season=${c.season}`,
    c.record && `record=${c.record}`,
    c.leagueRank && `current standings position=${c.leagueRank}`,
    c.trades && `trades made this season=${c.trades}`,
    c.titles && `career titles, all leagues=${c.titles}`,
  ].filter(Boolean);
  return `You are a social copywriter for fantasy sports. Write a share-ready recap of one manager's ${sport} fantasy season, in the first person.

Facts: ${facts.join(', ') || 'none beyond the sport'}.
State only these facts. Never claim a win, a title, a playoff run or a matchup result that is not listed.

Output valid JSON only with these keys:
- caption: string (1-2 sentences, under 200 chars)
- headline: string (under 80 chars)
- cta: string (call-to-action under 50 chars)
- hashtags: array of 4-8 hashtag strings (no # in strings)
- platformVariants: object with optional "x", "instagram", "tiktok"; each value: { caption: string, hashtags: string[] } (platform-appropriate length)

Tone: ${TONES[c.style ?? 'balanced']}. No placeholders.${
    c.language === 'es'
      ? '\nWrite caption, headline, cta and every platform caption in neutral Latin American Spanish. A trade is "intercambio". Keep names as given.'
      : ''
  }`;
}
