# Phase 1 release verification

The existing draft-tick cron scans the finalization journal. Apply the additive migration through the guarded league release before starting the new application. Verify the deployed commit and look for recurring `[draft-recovery]` entries with numeric `scanned` and `errors` values in the web service. A zero scan confirms an idle cycle only. A scheduler HTTP success by itself cannot verify the scan.

DraftSession.playerCopies defaults to one. Higher values require server-side configuration before drafting. A roster cannot take the same player twice. Ordinary keeper locks remain reserved. No commissioner setting is added in this release.

Native dispersal boards use server-provisioned dispersalPoolConfig.assets. A selection references its lot ID. The journal settles native future picks and FAAB transfers in the readiness transaction. Future picks must belong to a supported native dynasty league. An ineligible transfer rolls the transaction back. The independent dispersal engine retains its own settlement policy.

The local PostgreSQL suites must run against disposable databases with the full Prisma schema, including foreign keys. The live release still needs production scan evidence. Physical-device and push verification remain blocked. Phase 1 stays open.
