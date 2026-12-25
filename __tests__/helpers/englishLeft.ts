/**
 * The lines on screen that still have an English word in them, so a failing Spanish test names them.
 * Only words that are not also Spanish: "general", "final" and "playoffs" say nothing about a language.
 */
const ENGLISH =
  /(?<!\p{L})(the|your|you|yours|and|is|are|was|were|this|that|these|those|of|for|from|with|without|not|no longer|only|here|there|when|what|which|who|how|why|will|would|could|can|cannot|did|does|has|have|been|get|got|gets|give|given|gave|send|sent|receives?|received|trades?|traded|waivers?|claims?|claimed|add|added|drop|dropped|adds|drops|bench|benches|start|started|starts|starting|starters?|lineups?|roster|rosters|leagues?|teams?|players?|week|weekly|season|season's|today|yesterday|now|earlier|newer|older|answers?|question|ask|asked|try|again|loading|loaded|refresh|refreshing|refreshed|failed|share|shared|sharing|save|saved|copy|copied|close|open|opening|search|results?|nothing|none|unknown|unavailable|available|missing|confidence|sources?|based|read|synced|updated|data|score|scores|grade|graded|value|values|pick|picks|bid|bids|hold|yes|counter|safe|before|after|change|changes|changed|difference|best|better|worst|power|powered|by|tokens left|free|included|unlock|confirm|dismiss|cancel|back|show|hide|more|fewer|less|next|steps?|compare|compared|members?|message|messages|everyone|people|notified|commissioner|announcement|event|poll|title|draft room|standings|recap|awards?|chopped|managers?|huddles?|station|music|playing|play|stop|stopped|top)(?!\p{L})/iu

/** Whether a sentence still has an English word in it, once the names in `allow` are taken out. */
export function hasEnglish(text: string, allow: readonly string[] = []): boolean {
  return ENGLISH.test([...allow].sort((a, b) => b.length - a.length).reduce((t, name) => t.split(name).join(' '), text))
}

/** `allow` holds what is the same in both languages or was written by a person (names, a question). */
export function englishLeft(root: ParentNode, allow: readonly string[] = []): string[] {
  const told = [...root.querySelectorAll('*')].flatMap((e) =>
    ['aria-label', 'title', 'placeholder', 'alt'].map((a) => e.getAttribute(a)),
  )
  const seen: Array<string | null> = []
  const walk = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) seen.push(walk.currentNode.textContent)
  return [...new Set([...seen, ...told].filter((x): x is string => Boolean(x) && hasEnglish(x!, allow)))]
}
