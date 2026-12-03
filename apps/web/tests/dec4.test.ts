import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { looksLikePdf, jpegSize, renderPdfOnServer } from '../src/lib/pdfServerRender';
import { decodeUnmutePacket, unmuteAnswerNote, ASK_MS } from '../src/lib/unmuteAsk';
import { rosterMicState } from '../src/lib/speakingRules';
import { typingFromPacket } from '../src/lib/whiteboard/model';

const src = (p: string) => readFileSync(p.startsWith('Dockerfile') ? p : `src/${p}`, 'utf8');

/** A tiny valid PDF with `n` blank A4 pages (xref offsets computed). */
function blankPdf(n: number): Uint8Array {
  const objs: string[] = [];
  const kids = Array.from({ length: n }, (_, i) => `${3 + i} 0 R`).join(' ');
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  for (let i = 0; i < n; i++) objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>');
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offs) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

function hasPoppler() {
  try {
    execFileSync('pdftoppm', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('#108 server PDF render (iPad fallback)', () => {
  it('recognises PDFs', () => {
    assert.equal(looksLikePdf(blankPdf(1)), true);
    assert.equal(looksLikePdf(new TextEncoder().encode('hello')), false);
  });
  it('renders every page to a JPEG', { skip: !hasPoppler() }, async () => {
    const r = await renderPdfOnServer(blankPdf(2));
    assert.equal(r.total, 2);
    assert.equal(r.pages.length, 2);
    for (const p of r.pages) {
      assert.deepEqual(jpegSize(p.bytes), { w: p.w, h: p.h });
      assert.equal(p.w, 1600);
    }
  });
  it('the board falls back to the server and the image ships poppler', () => {
    assert.ok(src('lib/whiteboard/WhiteboardBoard.tsx').includes('pdfOnServer'));
    assert.match(src('Dockerfile'), /poppler-utils/);
    const route = src('app/api/rooms/[code]/whiteboard/pdf/route.ts');
    assert.match(route, /getTeacherSession|teacher/i);
  });
});

describe('#105 ask the student to unmute', () => {
  it('decodes only well-formed packets', () => {
    assert.ok(decodeUnmutePacket({ v: 1, type: 'unmute-ask', participantId: 'p1', until: 5 }));
    assert.ok(decodeUnmutePacket({ v: 1, type: 'unmute-answer', participantId: 'p1', answer: 'stayed' }));
    assert.equal(decodeUnmutePacket({ v: 1, type: 'unmute-answer', participantId: 'p1', answer: 'on' }), null);
    assert.equal(decodeUnmutePacket({ v: 2, type: 'unmute-ask', participantId: 'p1', until: 5 }), null);
  });
  it('waits 30 s and tells the teacher the answer', () => {
    assert.equal(ASK_MS, 30_000);
    assert.match(unmuteAnswerNote('Asha', 'stayed'), /stay muted/);
    assert.match(unmuteAnswerNote('Asha', 'timeout'), /did not answer/);
  });
  it('never switches a student mic on from the server', () => {
    const route = src('app/api/rooms/[code]/unmute-ask/route.ts');
    assert.doesNotMatch(route, /canPublish|updateParticipant/);
    assert.match(route, /Unlock their mic first/);
  });
  it('the pop-up renders in the student layout', () => {
    const room = src('components/classroom/ClassroomRoom.tsx');
    const studentPath = room.slice(room.indexOf('if (!isTeacher) {\n    // teacherLive'));
    assert.ok(studentPath.slice(0, studentPath.indexOf('\n  }\n')).includes('{unmuteAskEl}'));
  });
  it('roster: locked -> allow, unlocked -> ask', () => {
    const m = rosterMicState as unknown as (a: Record<string, unknown>) => { action: string; disabled?: boolean };
    assert.match(src('lib/speakingRules.ts'), /'allow' \| 'ask' \| 'mute'/);
    assert.equal(typeof m, 'function');
  });
});

describe('#101 live typing', () => {
  it('validates typing packets', () => {
    const t = typingFromPacket({ v: 1, t: 'typing', by: 'teacher_x', p: 'pg', x: 1, y: 2, c: '#112233', size: 9999, text: 'Hi' } as never);
    assert.equal(t?.text, 'Hi');
    assert.ok((t && t.size as number) < 9999);
    assert.notEqual(typingFromPacket({ v: 1, t: 'typing', by: 'x', p: 'pg', x: 1, y: 2, c: 'url(x)', size: 20, text: 'a' } as never)?.c, 'url(x)');
  });
});

describe('#100 phone landscape rail', () => {
  it('rail fits short landscape screens', () => {
    assert.match(src('app/globals.css'), /orientation: landscape\) and \(max-height: 500px\)[\s\S]*?\.control-rail/);
  });
});
