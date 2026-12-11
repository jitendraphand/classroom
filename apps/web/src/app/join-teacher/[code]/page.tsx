import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/** Old links with a meeting code (before Dec 11 scheduling): the form now lists meetings by campus. */
export default function JoinTeacherCodePage() {
  redirect('/join-teacher');
}
