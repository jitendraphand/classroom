-- Dec 11: the admin lets a teacher start staff meetings.
ALTER TABLE "Teacher" ADD COLUMN "canStaffMeeting" BOOLEAN NOT NULL DEFAULT false;
