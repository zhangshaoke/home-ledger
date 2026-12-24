-- Who logged in. Sessions from before the second password belong to the owner.
ALTER TABLE "sessions" ADD COLUMN "role" TEXT NOT NULL DEFAULT 'owner';
