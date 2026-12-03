-- Dec 4 (#110): "Change code" keeps earlier codes as aliases, with an audit log.
ALTER TABLE "Campus" ADD COLUMN "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Grade" ADD COLUMN "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Division" ADD COLUMN "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "CodeChangeLog" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "grade" TEXT,
    "fromCode" TEXT NOT NULL,
    "toCode" TEXT NOT NULL,
    "moved" JSONB NOT NULL,
    "adminId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CodeChangeLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CodeChangeLog_createdAt_idx" ON "CodeChangeLog"("createdAt");
