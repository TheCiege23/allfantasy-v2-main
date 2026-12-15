/**
 * The one Google Fonts stylesheet the app uses (Archivo and JetBrains Mono for `.af-core`, plus the
 * display faces a few specialty screens ask for). Loaded at runtime, never through the build-time
 * font loader: see the comment above its use in app/layout.tsx.
 */
export const GOOGLE_FONTS_STYLESHEET_HREF =
  'https://fonts.googleapis.com/css2?family=Anton&family=Permanent+Marker&family=Sedgwick+Ave+Display&family=Archivo:wght@400;600;700;800;900&family=Caveat:wght@500;600;700&family=Cinzel:wght@600;700&family=JetBrains+Mono:wght@400;500;700;800&family=Bebas+Neue&family=Creepster&family=Pirata+One&display=swap'

/** Where the font files themselves come from; connecting early saves a round trip per page. */
export const GOOGLE_FONTS_FILE_ORIGIN = 'https://fonts.gstatic.com'

/**
 * Inline script that adds the stylesheet to <head> without blocking the first paint.
 *
 * As a `<link rel="stylesheet">` in the document it was render-blocking: PageSpeed measured
 * 750 ms on mobile (2026-12-12) before the browser drew anything, waiting on a third-party host.
 * A stylesheet a script inserts does not block rendering. Its fetch still starts as soon as the
 * parser reaches the script, at the top of <body>, so the fonts arrive about when they did. The
 * text paints in the fallback chain first and swaps when the faces load; `display=swap` already did
 * exactly that with the font files.
 *
 * React 19 skips foreign elements in <head> during hydration, so a node this script adds does not
 * trip the whole-document re-render the old precedence-less link caused (see app/layout.tsx).
 * Idempotent (compared by attribute, not a selector: the URL's `@` and `;` trip some selector
 * engines), and fails silent: a page without these faces still has its fallback chain.
 */
export const GOOGLE_FONTS_LOADER_SCRIPT = `(function(){try{var h=${JSON.stringify(
  GOOGLE_FONTS_STYLESHEET_HREF,
)};var e=document.getElementsByTagName('link');for(var i=0;i<e.length;i++)if(e[i].getAttribute('href')===h)return;var l=document.createElement('link');l.rel='stylesheet';l.href=h;document.head.appendChild(l)}catch(e){}})()`
