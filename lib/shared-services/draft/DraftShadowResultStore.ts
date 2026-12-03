/**
 * Shadow evaluation log for the Draft Service — same disclosed in-memory-only
 * pattern as Trade OS's and Waiver OS's ShadowResultStores: not durable, lost
 * on process restart. Real persistence is a schema decision for whoever picks
 * up full Draft OS consolidation, not decided unilaterally here.
 */

import type { DraftEvaluation } from './types'

export interface DraftShadowResultStore {
  append(evaluation: DraftEvaluation): Promise<void>
  all(): Promise<DraftEvaluation[]>
  /** Evaluations whose divergence against any legacy grader disagreed on the top recommended player. */
  findDiverging(): Promise<DraftEvaluation[]>
}

/**
 * `defaultDraftShadowResultStore` is a process-lifetime singleton fed from
 * `/api/draft/recommend` whenever DECISION_OS_DRAFT_SHADOW is on, so it must not
 * grow without limit: only the newest MAX_DRAFT_SHADOW_EVALUATIONS are kept.
 */
export const MAX_DRAFT_SHADOW_EVALUATIONS = 500

export class InMemoryDraftShadowResultStore implements DraftShadowResultStore {
  private evaluations: DraftEvaluation[] = []

  constructor(private readonly maxEvaluations: number = MAX_DRAFT_SHADOW_EVALUATIONS) {}

  async append(evaluation: DraftEvaluation): Promise<void> {
    this.evaluations.push(evaluation)
    if (this.evaluations.length > this.maxEvaluations) {
      this.evaluations.splice(0, this.evaluations.length - this.maxEvaluations)
    }
  }

  async all(): Promise<DraftEvaluation[]> {
    return [...this.evaluations]
  }

  async findDiverging(): Promise<DraftEvaluation[]> {
    return this.evaluations.filter((evalResult) => evalResult.divergence.some((d) => d.sameTopPlayer === false))
  }

  /** Test-only escape hatch. */
  __reset(): void {
    this.evaluations = []
  }
}

export const defaultDraftShadowResultStore: DraftShadowResultStore = new InMemoryDraftShadowResultStore()
