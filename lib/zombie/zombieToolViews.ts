/**
 * The Zombie tools the Commissioner Hub opens in place (`zombie-tools:<view>`, hub/ZombieEditors, 2026-12-02). Plain
 * module: the /zombie/[id]/settings server route maps its old `?tab=` with it, and the client editor draws by it.
 */
export const ZOMBIE_TOOL_VIEWS = ['status', 'updates', 'automation', 'overrides', 'audit', 'paid', 'universe'] as const
export type ZombieToolView = (typeof ZOMBIE_TOOL_VIEWS)[number]

/** `zombie-tools:<view>`; an unknown or missing view opens the weekly status board. */
export function zombieToolView(view: string | null | undefined): ZombieToolView {
  return (ZOMBIE_TOOL_VIEWS as readonly string[]).includes(String(view)) ? (view as ZombieToolView) : 'status'
}
