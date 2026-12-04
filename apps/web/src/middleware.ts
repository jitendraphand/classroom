import { NextResponse, type NextRequest } from 'next/server';
import { allowsCrossSiteGet, allowsFilePost, allowsPdfPost, allowsFormPost, allowsImagePost, checkCsrf, isCsrfExempt } from '@/lib/csrf';
import { hasUnsignedJoinParams } from '@/lib/joinParams';
import { bodyTooLarge } from '@/lib/bodyLimit';

/**
 * - `/join?t=<jwt>` (signed) or `/join?FirstName=…&SID=…&Grade=…&Division=…`
 *   (unsigned mode): the school app's join link. Rewritten (URL kept) to the
 *   route handler that checks it, sets the student session and redirects to
 *   /student, so the query never reaches a page/Referer or the address bar.
 * - Origin + content-type guard for every state-changing API call, and a
 *   Sec-Fetch-Site guard for every API call (GETs included). See `lib/csrf.ts`
 *   for the rules and why SameSite cookies are not enough on sslip.io deploys.
 * - A Content-Length cap per route (`lib/bodyLimit.ts`), before any handler
 *   buffers the body.
 */
export function middleware(req: NextRequest) {
  const { pathname, searchParams } = req.nextUrl;
  if (pathname === '/join' || pathname === '/join/') {
    if (searchParams.has('t') || hasUnsignedJoinParams(searchParams)) {
      const url = req.nextUrl.clone();
      // TLS ends at the reverse proxy; the local Next server speaks HTTP.
      // Never inherit the public HTTPS protocol for this internal rewrite.
      url.protocol = 'http:';
      url.hostname = '127.0.0.1';
      url.port = process.env.PORT || '3000';
      url.pathname = '/api/student/join';
      return NextResponse.rewrite(url);
    }
    return NextResponse.next();
  }

  if (bodyTooLarge(pathname, req.headers.get('content-length'))) {
    return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
  }
  if (isCsrfExempt(pathname)) return NextResponse.next();
  const result = checkCsrf({
    method: req.method,
    allowForm: allowsFormPost(pathname),
    allowCrossSiteGet: allowsCrossSiteGet(pathname),
    allowImage: allowsImagePost(pathname),
    allowFile: allowsFilePost(pathname),
    allowPdf: allowsPdfPost(pathname),
    headers: req.headers,
    configuredOrigins: [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL],
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.reason }, { status: result.status });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/api/:path*', '/join'],
};
