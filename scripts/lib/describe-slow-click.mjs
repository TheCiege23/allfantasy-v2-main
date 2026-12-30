const ms = (value) => `${Math.round(value)} ms`;

/**
 * Says where the slowest click spent its time, as report lines. It judges nothing.
 *
 * waiting:  the page was still busy with something else, usually its own start-up
 * handling: event handlers, from the first to the last
 * painting: everything after them up to the next frame (late updates, styles, layout, drawing)
 *
 * One click is several events (pointerover, pointerdown, click…) that usually share a frame, and the
 * longest is the first of them, whose own handler does nothing. So the handlers of every event inside
 * that window are counted together.
 */
export function describeSlowClick(events, frames = []) {
  if (events.length === 0) return ["- INP parts: no slow click was recorded"];
  const slowest = events.reduce((a, b) => (b.duration > a.duration ? b : a));
  const start = slowest.startTime;
  const end = start + slowest.duration;
  const together = events.filter((event) => event.startTime >= start && event.startTime < end);
  const firstHandler = Math.min(...together.map((event) => event.processingStart));
  const lastHandler = Math.min(end, Math.max(...together.map((event) => event.processingEnd)));

  const lines = [
    `- INP parts (click ${ms(start)} after navigation): waiting ${ms(firstHandler - start)}, ` +
      `handling ${ms(lastHandler - firstHandler)}, painting ${ms(end - lastHandler)}`,
  ];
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
