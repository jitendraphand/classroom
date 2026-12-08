import { z } from 'zod';
import { prisma } from '@/lib/db';
import {
  clearAdminCookie,
  clearTeacherCookie,
  setAdminCookie,
  getTeacherSession,
  setTeacherCookie,
  startAdminSession,
  startTeacherSession,
  verifyPassword,
} from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { kickReplacedAdmin, kickReplacedTeacher } from '@/lib/sessionKick';
import { teacherLiveClassNow } from '@/lib/teacherLink';
import { clearLoginFailures, clientIp, loginBlockedFor, recordLoginFailure } from '@/lib/rateLimit';

const schema = z.object({
  // Trimmed first: phone keyboards and autofill add a trailing space ("a@b.c "),
  // which failed the email check on those devices only.
  email: z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), z.string().email('Enter your email address, e.g. name@school.org').max(200)),
  password: z.string().min(1).max(200),
  /** Part D: sign in even though the teacher is live in a class on another device. */
  takeover: z.boolean().optional(),
});

/** Constant-ish work for unknown emails so response time does not reveal accounts. */
const DUMMY_HASH = '$2a$12$9ch9jf0ccnDYc4FooYI0XeG5B5bsHNgFt4jhfGjE2fFQmQa.RtAzO';

/**
 * Single login for the school admin and teachers (one page, /login).
 * The admin table is checked first; emails are unique across both (the admin
 * API refuses a teacher with the admin's email). Failed attempts are throttled
 * per account and per IP in Redis.
 */
export async function POST(req: Request) {
  const ct = req.headers.get('content-type') || '';
  if (ct.includes('application/x-www-form-urlencoded') || ct.includes('multipart/form-data')) {
    return formPost(req);
  }
  return handleLogin(req, await req.json().catch(() => ({})));
}

/**
 * No-JS / pre-hydration fallback: the /login form posts here natively
 * (method=post, so credentials are only ever in the request body). Answer with
 * a 303 redirect, never echoing the credentials into a URL.
 */
async function formPost(req: Request) {
  const fd = await req.formData().catch(() => null);
  const res = await handleLogin(req, {
    email: String(fd?.get('email') ?? ''),
    password: String(fd?.get('password') ?? ''),
    // No script, no warning dialog: sign in as before (the other device is disconnected).
    takeover: true,
  });
  const data = (await res.clone().json().catch(() => ({}))) as {
    role?: string;
    mustChangePassword?: boolean;
  };
  let to = res.status === 429 ? '/login?error=locked' : '/login?error=1';
  if (res.ok) {
    to = data.mustChangePassword ? '/account/password' : data.role === 'admin' ? '/admin' : '/teacher/dashboard';
  }
  const out = new Response(null, { status: 303, headers: { Location: to } });
  // Carry the session cookies set by handleLogin onto the redirect.
  res.headers.forEach((v, k) => {
    if (k.toLowerCase() === 'set-cookie') out.headers.append('set-cookie', v);
  });
  return out;
}

/** Same answer for an unknown email and a wrong password; attemptsLeft lets the page warn before the lock. */
function badLogin(attemptsLeft: number | null) {
  return jsonError('Invalid email or password', 401, attemptsLeft == null ? {} : { attemptsLeft });
}

async function handleLogin(req: Request, raw: unknown) {
  try {
    const body = schema.parse(raw);
    const email = body.email.trim().toLowerCase();
    const ip = clientIp(req);

    const wait = await loginBlockedFor(email, ip);
    if (wait > 0) {
      return jsonError(
        `Too many failed sign-in attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`,
        429,
        { retryAfterSeconds: wait }
      );
    }

    const admin = await prisma.admin.findUnique({ where: { email } });
    // A teacher's linked sub-admin role is never a login of its own (one login: the teacher's).
    if (admin && !admin.teacherId) {
      if (!(await verifyPassword(body.password, admin.passwordHash))) {
        return badLogin(await recordLoginFailure(email, ip));
      }
      await clearLoginFailures(email);
      await clearTeacherCookie();
      await setAdminCookie(await startAdminSession(admin.id));
      // The previous device's open class viewers stop now, not at their next poll.
      await kickReplacedAdmin(admin.id);
      return jsonOk({
        role: 'admin',
        id: admin.id,
        email: admin.email,
        name: admin.name,
        mustChangePassword: admin.mustChangePassword,
      });
    }

    const teacher = await prisma.teacher.findUnique({ where: { email } });
    if (!teacher) {
      await verifyPassword(body.password, DUMMY_HASH).catch(() => false);
      return badLogin(await recordLoginFailure(email, ip));
    }
    if (!(await verifyPassword(body.password, teacher.passwordHash))) {
      return badLogin(await recordLoginFailure(email, ip));
    }
    if (teacher.disabled) {
      return jsonError('This account is disabled. Contact the school administrator.', 403);
    }
    await clearLoginFailures(email);
    // Part D: teaching right now on another device? Warn first; the page asks
    // and signs in again with takeover. Not when this browser is already that
    // teacher's session (same device).
    if (!body.takeover) {
      const same = (await getTeacherSession({ allowPendingPasswordChange: true }).catch(() => null))?.id === teacher.id;
      const live = same ? null : await teacherLiveClassNow(teacher.id);
      if (live) {
        return jsonError('You are teaching a class on another device right now.', 409, { inClass: live });
      }
    }
    await clearAdminCookie();
    await setTeacherCookie(await startTeacherSession(teacher.id));
    // A previous device still in class is disconnected now, not at its next poll.
    await kickReplacedTeacher(teacher.id);
    return jsonOk({
      role: 'teacher',
      id: teacher.id,
      email: teacher.email,
      name: teacher.name,
      permanentCode: teacher.permanentCode,
      mustChangePassword: teacher.mustChangePassword,
      adminAvailable: !!(await prisma.admin.findUnique({ where: { teacherId: teacher.id }, select: { id: true } })),
    });
  } catch (e) {
    if (e instanceof z.ZodError) return jsonError(e.errors[0]?.message || 'Invalid input');
    console.error(e);
    return jsonError('Login failed', 500);
  }
}
