/**
 * Last step of every student join (school-app link, and the temporary
 * "Join the class" form): per-SID throttle, campus, registry check, student
 * upsert and the student session. Throws JoinTokenError for anything the
 * student should be told about. The caller then sends them to /student, which
 * does routing, the no-class check and admission.
 */
import { clearStudentCookie, setActAsStudent, setPupilCookie } from './auth';
import { resolveJoinCampus } from './campusLogic';
import { loadCampuses } from './campusMaster';
import { ensureRedis } from './redis';
import { joinSidRateLimited, joinSidRateLimitFromEnv } from './schoolJoin';
import { JoinTokenError, type JoinClaims } from './schoolJwt';
import { applyJoinAliases } from './codeChangeLogic';
import { loadAliasSets } from './codeChange';
import { assertKnownStudent, unsignedUpdatesFromEnv, upsertStudentFromClaims } from './studentService';

export async function finishStudentJoin(claims: JoinClaims, signed: boolean): Promise<void> {
  try {
    if (await joinSidRateLimited(claims.studentId, await ensureRedis(), joinSidRateLimitFromEnv())) {
      throw new JoinTokenError('rate_limited', 'sid');
    }
  } catch (e) {
    if (e instanceof JoinTokenError) throw e;
    /* Redis down: fail open */
  }
  // Codes the admin has since changed ("Change code"): old links still land
  // in the right class. A lookup failure just leaves the codes as sent.
  claims = await loadAliasSets()
    .then((a) => applyJoinAliases(claims, a.campuses, a.grades))
    .catch(() => claims);
  // No campus given: the school's only campus (several → refused).
  const campus = resolveJoinCampus(claims.campus, await loadCampuses());
  if (!campus) throw new JoinTokenError('campus_required', 'campus');
  await assertKnownStudent(claims.studentId);
  const student = await upsertStudentFromClaims({ ...claims, campus }, undefined, {
    signed,
    allowUnsignedUpdates: unsignedUpdatesFromEnv(),
  });
  // Shared devices: drop any previous student's class seat on this browser.
  await clearStudentCookie();
  await setPupilCookie(student);
  await setActAsStudent();
}
