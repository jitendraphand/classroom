-- Part J: per-person connection logs (5-day retention, full admins only).
CREATE TABLE "ClientLog" (
    "id" BIGSERIAL NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "at" TIMESTAMP(3) NOT NULL,
    "roomCode" TEXT NOT NULL,
    "classSessionId" TEXT,
    "role" TEXT NOT NULL,
    "who" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "data" JSONB,
    CONSTRAINT "ClientLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ClientLog_who_at_idx" ON "ClientLog"("who", "at");
CREATE INDEX "ClientLog_roomCode_at_idx" ON "ClientLog"("roomCode", "at");
CREATE INDEX "ClientLog_createdAt_idx" ON "ClientLog"("createdAt");
