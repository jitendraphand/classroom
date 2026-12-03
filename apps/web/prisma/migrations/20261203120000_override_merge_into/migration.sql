-- Substitution merge: a one-off change can fold a class into another class that day.
ALTER TABLE "ScheduleOverride" ADD COLUMN     "mergeIntoKey" TEXT;
