-- Dec 11: scheduled staff meetings with campus limits.
ALTER TABLE "Room" ADD COLUMN "scheduledAt" TIMESTAMP(3);
ALTER TABLE "Room" ADD COLUMN "meetingCampuses" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Room" ADD COLUMN "meetingStartedAt" TIMESTAMP(3);
-- Meetings open before this change were started at once: keep them joinable.
UPDATE "Room" SET "meetingStartedAt" = "createdAt" WHERE "staffMeeting" = true AND "status" <> 'ENDED';
