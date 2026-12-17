-- Existing proofs cannot establish when a final response was first observed.
-- Start their correction window now; a later complete provider fetch is required.
ALTER TABLE sports_stat_coverage ADD COLUMN "firstFinalObservedAt" TIMESTAMPTZ NOT NULL DEFAULT now();
