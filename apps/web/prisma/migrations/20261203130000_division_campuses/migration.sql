-- Divisions belong to a grade on given campuses (empty = not set yet: every campus).
ALTER TABLE "Division" ADD COLUMN     "campuses" TEXT[] DEFAULT ARRAY[]::TEXT[];
