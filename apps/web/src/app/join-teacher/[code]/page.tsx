import { StaffJoinForm } from '@/components/staff/StaffJoinForm';
import { cleanMeetingCode } from '@/lib/staffJoin';
import { activeCampusOptions } from '@/lib/staffJoinServer';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Join the staff meeting' };

/** The presenter's link: same form with the meeting code filled in. */
export default async function JoinTeacherCodePage({ params }: { params: Promise<{ code: string }> }) {
  const code = cleanMeetingCode((await params).code);
  return <StaffJoinForm campuses={await activeCampusOptions()} code={code || undefined} />;
}
