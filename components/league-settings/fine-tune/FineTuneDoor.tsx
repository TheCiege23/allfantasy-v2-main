'use client'

/**
 * "Want to fine-tune it?" — the one way into the fine-tune journey (FineTuneLeague), shown to a commissioner on the
 * Draft tab until the draft. A new league is created on defaults, so nothing opens unless they tap it
 * (artifacts/simplify-phase2, screen 5).
 */
export function FineTuneDoor({ onOpen }: { onOpen: () => void }) {
  return (
    <section
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-[color:var(--border-strong)] px-4 py-3.5"
      aria-label="Fine-tune your league"
      data-testid="league-fine-tune-door"
    >
      <div className="min-w-0">
        <h2 className="text-[15px] font-bold text-white">Want to fine-tune it?</h2>
        <p className="mt-0.5 text-[13px] text-white/55">Scoring, rosters and the draft, one at a time. Any time before the draft.</p>
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="min-h-11 shrink-0 rounded-xl border border-[color:var(--border-strong)] px-3.5 text-[13px] font-bold text-white/85 transition hover:bg-[color:var(--surface-hover)] active:bg-[color:var(--surface-hover)]"
        data-testid="league-fine-tune-open"
      >
        Yes, show me
      </button>
    </section>
  )
}
