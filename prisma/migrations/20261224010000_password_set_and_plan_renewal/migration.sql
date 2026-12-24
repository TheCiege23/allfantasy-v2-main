-- Two facts Settings needs and no column recorded.
--
-- 1. app_users."passwordSetAt": when the member set a password of their own.
--    "passwordHash" cannot answer that: signing up with Google or Apple stores a random placeholder
--    hash nobody knows, so "has a hash" was read as "can sign in with a password", and the warning
--    before unlinking someone's only sign-in never reached them.
-- 2. user_subscriptions."cancelAtPeriodEnd": whether the store says the plan stops at the end of the
--    paid period. NULL = the store has not told us, which is not the same as "it renews".
--
-- Additive and nullable: the running version keeps working while the new one starts.
ALTER TABLE "app_users" ADD COLUMN IF NOT EXISTS "passwordSetAt" TIMESTAMP(3);
ALTER TABLE "user_subscriptions" ADD COLUMN IF NOT EXISTS "cancelAtPeriodEnd" BOOLEAN;

-- Existing members. Every path that stores a member's own password has always hashed it at bcrypt
-- cost 12; the placeholder has always been cost 10. Only a proven password is marked. The real date is
-- not known, so these rows carry the time of this migration: read it as "set by then".
UPDATE "app_users"
SET "passwordSetAt" = CURRENT_TIMESTAMP
WHERE "passwordSetAt" IS NULL
  AND "passwordHash" ~ '^\$2[abxy]\$12\$';
