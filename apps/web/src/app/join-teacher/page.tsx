import { StaffJoinForm } from '@/components/staff/StaffJoinForm';
import { activeCampusOptions } from '@/lib/staffJoinServer';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Join the staff meeting' };

/** Teachers join a staff meeting here: name, campus, meeting code (Dec 11). */
export default async function JoinTeacherPage() {
  return <StaffJoinForm campuses={await activeCampusOptions()} />;
}
