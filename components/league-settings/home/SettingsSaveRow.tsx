import type { ReactNode } from 'react'

/**
 * The row holding an editor's own Save button, for editors that do not use the shared "Unsaved changes" bar
 * (SettingsSaveScope): scoring, roster, draft, divisions, best ball, tournament, Guilly, Survivor. These editors are several
 * screens tall, so while there is something to save or a result to read (`active`) the row stays at the bottom of the
 * screen, like that bar. With nothing to save it is an ordinary row at the end, in the same place and size.
 *
 * Put the save's error and "Saved" messages inside it, or they land off screen from the button that caused them.
 */
export function SettingsSaveRow({ active = true, className, children }: { active?: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={`lsh-footer border-t border-white/10 pt-3${className ? ` ${className}` : ''}`} data-idle={active ? undefined : 'true'} data-testid="settings-save-row">
      {children}
    </div>
  )
}
