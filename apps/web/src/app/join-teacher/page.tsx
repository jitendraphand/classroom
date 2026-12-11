import { StaffJoinForm } from '@/components/staff/StaffJoinForm';
import { activeCampusOptions } from '@/lib/staffJoinServer';
import { appTimeZone } from '@/lib/schoolConfig';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Join a staff meeting' };

/** Teachers join a staff meeting here: name, campus, then pick the meeting (Dec 11, no code). */
export default async function JoinTeacherPage() {
  return <StaffJoinForm campuses={await activeCampusOptions()} timeZone={appTimeZone()} />;
}
