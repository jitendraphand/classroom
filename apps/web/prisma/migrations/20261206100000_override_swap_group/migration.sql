-- Dec 6 (#126): teacher swap for one day = two linked MODIFY overrides.
ALTER TABLE "ScheduleOverride" ADD COLUMN "swapGroup" TEXT;
CREATE INDEX "ScheduleOverride_swapGroup_idx" ON "ScheduleOverride"("swapGroup");
