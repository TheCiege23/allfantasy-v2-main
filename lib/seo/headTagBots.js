/**
 * Crawlers that must get the title, description and canonical inside <head>.
 *
 * Next streams those tags into <body> for any page still working on its data, and moves them up only
 * in a browser that runs JavaScript. Google ignores a canonical it finds in the body, and crawlers
 * that do not run JavaScript never see the move. Setting `htmlLimitedBots` REPLACES Next's own list,
 * so this starts from that list and adds the ones it leaves out. People are unaffected.
 *
 * Plain JavaScript: next.config.js requires it.
 */
const { HTML_LIMITED_BOT_UA_RE } = require('next/dist/shared/lib/router/utils/html-bots')

const ALSO = [
  'Googlebot',
  'AdsBot',
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'PerplexityBot',
  'ClaudeBot',
  'Claude-SearchBot',
  'Amazonbot',
  'TelegramBot',
  'Pinterestbot',
]

const HEAD_TAG_BOTS = new RegExp(`${HTML_LIMITED_BOT_UA_RE.source}|${ALSO.join('|')}`, 'i')

module.exports = { HEAD_TAG_BOTS }
