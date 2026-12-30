const ms = (value) => `${Math.round(value)} ms`;

/**
 * Says where the slowest event spent its time, as report lines. It judges nothing.
 *
 * waiting:  the page was still busy with something else, usually its own start-up
 * handling: event handlers, from the first to the last
 * painting: everything after them up to the next frame (late updates, styles, layout, drawing)
 *
 * The browser also reports events nobody made, such as a pointer "entering" the page while it loads.
 * Those carry no interactionId, and the real INP metric leaves them out, but the budget here counts
 * them. So the slowest event is named, and the slowest real interaction gets its own line.
 */
export function describeSlowClick(events, frames = []) {
  if (events.length === 0) return ["- INP parts: no slow event was recorded"];
  const longest = (list) => list.reduce((a, b) => (b.duration > a.duration ? b : a));
  const slowest = longest(events);
  const start = slowest.startTime;
  const end = start + slowest.duration;
  const interactions = events.filter((event) => event.interactionId > 0);

  const lines = [describeParts("INP parts", slowest, events)];
  lines.push(
    interactions.length > 0
      ? describeParts("Slowest real interaction", longest(interactions), events)
      : "- Slowest real interaction: none took 16 ms or more",
  );
  for (const frame of frames) {
    const frameEnd = frame.startTime + frame.duration;
    if (frame.startTime >= end || frameEnd <= start) continue;
    // 0 means the frame never reached its style and layout step.
    const styleMs = frame.styleAndLayoutStart > 0 ? frameEnd - frame.styleAndLayoutStart : 0;
    lines.push(`  - long frame at ${ms(frame.startTime)}: ${ms(frame.duration)}, styles and layout ${ms(styleMs)}`);
    for (const script of [...frame.scripts].sort((a, b) => b.duration - a.duration).slice(0, 3)) {
      const file = String(script.source || "").split("?")[0].split("/").pop() || "inline";
      lines.push(`    - ${ms(script.duration)} ${script.invoker || "script"} (${file})`);
    }
  }
  return lines;
}

/**
 * One click is several events (pointerover, pointerdown, click…) that usually share a frame, and the
 * longest is the first of them, whose own handler does nothing. So the handlers of every event inside
 * its window are counted together.
 */
function describeParts(label, event, events) {
  const start = event.startTime;
  const end = start + event.duration;
  const together = events.filter((other) => other.startTime >= start && other.startTime < end);
  const firstHandler = Math.min(...together.map((other) => other.processingStart));
  const lastHandler = Math.min(end, Math.max(...together.map((other) => other.processingEnd)));
  const kind = event.interactionId > 0 ? "" : ", not a real interaction";
  return (
    `- ${label} (${event.name}${kind}, ${ms(start)} after navigation): ${ms(event.duration)} = ` +
    `waiting ${ms(firstHandler - start)}, handling ${ms(lastHandler - firstHandler)}, painting ${ms(end - lastHandler)}`
  );
}
