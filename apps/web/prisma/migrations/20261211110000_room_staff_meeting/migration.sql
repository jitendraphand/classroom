-- Dec 11: staff meeting rooms (own code, no class session).
ALTER TABLE "Room" ADD COLUMN "staffMeeting" BOOLEAN NOT NULL DEFAULT false;
