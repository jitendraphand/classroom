/**
 * Request-body size caps, checked in middleware from Content-Length before a
 * route handler buffers and parses the body (SEC-05). Route handlers call
 * `req.json()` with no limit of their own, so without this one oversized
 * POST (even unauthenticated) is read fully into a web worker's memory.
 *
 * Kept free of Next.js imports so it runs in middleware and unit tests.
 */
export const DEFAULT_BODY_LIMIT = 1024 * 1024; // 1 MiB: chat, draw points, settings
export const LARGE_BODY_LIMIT = 8 * 1024 * 1024; // whiteboard snapshots, roster CSV

/** Routes whose bodies may legitimately be large (see the zod caps in each). */
const LARGE_BODY_PATHS: RegExp[] = [
  /^\/api\/rooms\/[^/]+\/whiteboard\/?$/, // WB_SNAP_MAX_PACKETS × WB_SNAP_MAX_B64 ≈ 6 MB
  /^\/api\/rooms\/[^/]+\/whiteboard\/asset\/?$/, // one image ≤ ASSET_MAX_BYTES (2 MB), also capped while reading
  /^\/api\/admin\/live\/[^/]+\/whiteboard\/?$/,
  /^\/api\/admin\/students\/import\/?$/, // csv ≤ 2,000,000 chars
];

/** Chat files (Dec 1): up to 20 MB each, also capped while reading (lib/chatFiles). */
export const FILE_BODY_LIMIT = 21 * 1024 * 1024;
const FILE_BODY_PATHS: RegExp[] = [/^\/api\/rooms\/[^/]+\/chat-file\/?$/];

/** Whiteboard PDF rendered on the server (#108): up to 40 MB, also capped while reading. */
export const PDF_BODY_LIMIT = 41 * 1024 * 1024;
const PDF_BODY_PATHS: RegExp[] = [/^\/api\/rooms\/[^/]+\/whiteboard\/pdf\/?$/];

export function bodyLimitFor(pathname: string): number {
  if (PDF_BODY_PATHS.some((re) => re.test(pathname))) return PDF_BODY_LIMIT;
  if (FILE_BODY_PATHS.some((re) => re.test(pathname))) return FILE_BODY_LIMIT;
  return LARGE_BODY_PATHS.some((re) => re.test(pathname)) ? LARGE_BODY_LIMIT : DEFAULT_BODY_LIMIT;
}

/** True when the declared Content-Length is over the route's cap. Missing / unparsable: not judged here. */
export function bodyTooLarge(pathname: string, contentLength: string | null): boolean {
  if (contentLength == null || contentLength.trim() === '') return false;
  const n = Number(contentLength);
  if (!Number.isFinite(n)) return false;
  return n > bodyLimitFor(pathname);
}
