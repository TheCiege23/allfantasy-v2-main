/** A tool row's name and, under it, what the tool does — so a row can be picked without opening it. */
export function ToolName({ title, note }: { title: string; note: string }) {
  return (
    <span className="af-tw-name">
      <b>{title}</b>
      <span>{note}</span>
    </span>
  )
}
