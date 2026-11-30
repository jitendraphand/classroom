// Records the teacher tutorial screens on the LOCAL test stack (never production).
// Each shot: <name>.png (1920x1080) + <name>.json ({ boxes: [{x,y,w,h,label}] } in image pixels).
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import pw from '/opt/node-tools/node_modules/playwright/index.js'; const { chromium } = pw;

const BASE = 'http://127.0.0.1:3000';
const V = process.env.V;
const OUT = `${V}/shots`;
const SCALE = 1.5;
const NEWPW = 'Local-video-pass-2026!';
const adminPw = (fs.readFileSync(process.env.PWFILE, 'utf8').match(/[A-Za-z0-9]{5}(?:-[A-Za-z0-9]{1,5})+/) || [])[0];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const baseArgs = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const launch = (cam, extra = []) => chromium.launch({ args: [...baseArgs, `--use-file-for-fake-video-capture=${V}/cams/${cam}.y4m`, ...extra] });

/** Screenshot plus highlight boxes for the given locators (or {x,y,w,h} in CSS px). */
async function shot(page, name, targets = []) {
  const boxes = [];
  for (const t of targets) {
    const loc = t.loc ?? t;
    let b = null;
    try { b = typeof loc.boundingBox === 'function' ? await loc.first().boundingBox({ timeout: 3000 }) : loc; } catch { b = null; }
    if (b) boxes.push({ x: b.x * SCALE, y: b.y * SCALE, w: b.width * SCALE, h: b.height * SCALE, label: t.label || '' });
    else log('  (no box for', name, t.label || '', ')');
  }
  await page.screenshot({ path: `${OUT}/${name}.png` });
  fs.writeFileSync(`${OUT}/${name}.json`, JSON.stringify({ boxes }));
  log('shot', name, boxes.length);
}
const tidy = (page) => page.addStyleTag({ content: `
  [data-nextjs-toast], nextjs-portal { display:none !important; }
` }).catch(() => {});

async function login(page, email, password, { film = false } = {}) {
  await page.goto(`${BASE}/login`);
  await page.waitForTimeout(800);
  if (film) {
    await page.locator('input[name=email]').pressSequentially(email, { delay: 20 });
    await page.locator('input[name=password]').fill(password);
    await shot(page, '01-login', [{ loc: page.locator('form').first(), label: 'Sign in' }]);
  } else {
    await page.fill('input[name=email]', email);
    await page.fill('input[name=password]', password);
  }
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 }), page.click('button[type=submit]')]);
  if (page.url().includes('/account/password')) {
    await page.fill('input[name=current]', password);
    await page.fill('input[name=new]', NEWPW);
    await page.fill('input[name=confirm]', NEWPW);
    if (film) await shot(page, '02-new-password', [{ loc: page.locator('form').first(), label: 'Choose your own password' }]);
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/account/password'), { timeout: 15000 }), page.click('button[type=submit]')]);
  }
}

// ---------- Admin: demo data ----------
const adminBrowser = await chromium.launch();
const admin = await (await adminBrowser.newContext()).newPage();
await login(admin, 'admin@school.test', adminPw);
const grades = await (await admin.request.get(`${BASE}/api/admin/grades`)).json();
const g6 = (grades.grades || grades).find((g) => g.name === '6');
if (!(g6.divisions || []).some((d) => d.name === 'A')) await admin.request.post(`${BASE}/api/admin/grades/${g6.id}/divisions`, { data: { name: 'A' } });
let r = await admin.request.post(`${BASE}/api/admin/teachers`, { data: { name: 'Rahul Verma', email: 'rahul.verma@school.test', gender: 'male', assignments: '6-A', campus: 'AIRPORTCAMPUS' } });
let j = await r.json();
const teacherPw = j.temporaryPassword || j.password || j.tempPassword;
if (!teacherPw) throw new Error('teacher create failed ' + r.status() + ' ' + JSON.stringify(j).slice(0, 200));
const tt = await (await admin.request.get(`${BASE}/api/admin/timetable`)).json();
const teacherId = tt.teachers.find((t) => t.name === 'Rahul Verma').id;
// School time (Asia/Kolkata unless APP_TIMEZONE says otherwise): a class starting in ~4 minutes and one later.
const now = new Date(Date.now() + 5.5 * 3600e3);
const hm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
const startMin = Math.min(nowMin + 4, 23 * 60 - 60);
for (const [subject, s, e] of [['Mathematics', startMin, startMin + 40], ['Science', Math.min(startMin + 90, 23 * 60), Math.min(startMin + 130, 23 * 60 + 50)]]) {
  r = await admin.request.post(`${BASE}/api/admin/timetable/slots`, { data: { teacherId, campuses: ['AIRPORTCAMPUS'], grade: '6', divisions: ['A'], subject, weekday: now.getUTCDay(), start: hm(s), end: hm(e), force: true } });
  log('slot', subject, hm(s), r.status());
}
await adminBrowser.close();

// ---------- Teacher ----------
const tBrowser = await launch('teacher', ['--auto-select-tab-capture-source-by-title=Fractions lesson', '--auto-select-desktop-capture-source=Fractions lesson']);
const tCtx = await tBrowser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: SCALE, permissions: ['camera', 'microphone'] });
const teacher = await tCtx.newPage();
teacher.on('pageerror', (e) => log('teacher pageerror', String(e).slice(0, 160)));
await login(teacher, 'rahul.verma@school.test', teacherPw, { film: true });
await teacher.goto(`${BASE}/teacher/dashboard`);
await teacher.waitForTimeout(2500);
await tidy(teacher);
const startBtn = teacher.getByRole('button', { name: 'Start class' }).first();
await shot(teacher, '03-dashboard', [{ loc: startBtn, label: 'Start class' }]);
const extra = teacher.getByText('Start an extra class').first();
await extra.click();
await teacher.waitForTimeout(500);
await teacher.locator('details').filter({ hasText: 'Start an extra class' }).last().evaluate((el) => el.scrollIntoView({ block: 'center' }));
await teacher.waitForTimeout(600);
await shot(teacher, '04-extra-class', [{ loc: teacher.locator('details').filter({ hasText: 'Start an extra class' }).last(), label: 'Extra class' }]);
await teacher.mouse.wheel(0, -2000);
await teacher.waitForTimeout(400);
await Promise.all([teacher.waitForURL(/\/classroom\//, { timeout: 30000 }), startBtn.click()]);
const code = teacher.url().match(/classroom\/([A-Z0-9]+)/)[1];
log('class', code);
await teacher.locator('[data-testid=teacher-dock]').waitFor({ timeout: 15000 });
await teacher.waitForTimeout(2500);
await tidy(teacher);
const dock = teacher.locator('[data-testid=teacher-dock]');
for (const name of ['Turn camera on', 'Unmute microphone']) {
  const b = dock.getByRole('button', { name }); if (await b.count()) await b.first().click();
}
await teacher.waitForTimeout(2500);

// ---------- Students ----------
const roster = [['GOS000101', 'Aarav', 'Mehta', 's1'], ['GOS000102', 'Diya', 'Nair', 's2'], ['GOS000103', 'Kabir', 'Shah', 's3'], ['GOS000104', 'Ananya', 'Rao', 's4'], ['GOS000105', 'Vihaan', 'Iyer', 's5'], ['GOS000106', 'Saanvi', 'Patil', 's6']];
const students = [];
for (const [sid, first, last, cam] of roster) {
  const b = await launch(cam);
  const big = students.length === 0;
  const c = await b.newContext({ viewport: big ? { width: 1280, height: 720 } : { width: 640, height: 480 }, deviceScaleFactor: big ? SCALE : 1, permissions: ['camera', 'microphone'] });
  const p = await c.newPage();
  await p.goto(`${BASE}/join?FirstName=${first}&LastName=${last}&SID=${sid}&Grade=6&Division=A&Campus=AIRPORTCAMPUS`);
  await p.waitForURL(/\/classroom\//, { timeout: 30000 });
  students.push({ b, p, first, last });
  log('joined', first);
}
await teacher.waitForTimeout(9000);
await shot(teacher, '05-class-home', [{ loc: dock, label: 'Your controls' }]);

// Mic options
const micOpt = teacher.getByRole('button', { name: 'Microphone options' }).first();
await micOpt.click();
await teacher.waitForTimeout(900);
await shot(teacher, '06-mic-options', [{ loc: teacher.locator('[role=dialog], [role=menu], .mic-options, [data-testid=mic-options]').first(), label: 'Microphone and camera' }]);
await teacher.keyboard.press('Escape');
await teacher.waitForTimeout(500);

// Video pages
const nextPage = teacher.getByRole('button', { name: 'Next page of student videos' }).first();
await shot(teacher, '07-video-pages', [{ loc: nextPage, label: 'Next page' }, { loc: teacher.getByRole('button', { name: 'Previous page of student videos' }).first(), label: '' }]);

// Raised hands
for (const s of [students[1], students[3]]) {
  await s.p.getByRole('button', { name: /Raise hand|Raise your hand/i }).first().click({ timeout: 8000 }).catch((e) => log('raise', e.message.split('\n')[0]));
  await teacher.waitForTimeout(1200);
}
await teacher.waitForTimeout(2500);
await shot(teacher, '08-hands', [{ loc: teacher.locator('[aria-label="Raised hands"], .hands-banner, [data-testid=hands-banner]').first(), label: 'Raised hands' }]);

// Roster
await dock.getByRole('button', { name: /^Open roster/ }).first().click();
await teacher.waitForTimeout(1500);
const rosterPanel = teacher.locator('[aria-label="Roster"]').last();
await shot(teacher, '09-roster', [{ loc: rosterPanel, label: 'Roster' }]);
const firstRow = rosterPanel.locator('li').first();
await shot(teacher, '10-roster-row', [
  { loc: firstRow.locator('button').first(), label: 'Microphone' },
  { loc: rosterPanel.getByRole('button', { name: 'Mute all' }).first(), label: 'Mute all' },
  { loc: firstRow.getByRole('button', { name: /^Remove / }).first(), label: 'Remove' },
]);
// Let the first hand speak (from the banner)
const letSpeak = teacher.getByRole('button', { name: /^Let .* speak|Unmute .* and lower/ }).first();
if (await letSpeak.count()) { await letSpeak.click().catch(() => {}); await teacher.waitForTimeout(2500); }
await shot(teacher, '11-roster-speaking', [{ loc: rosterPanel.locator('li').first(), label: 'Speaking' }]);
await teacher.getByRole('button', { name: 'Close roster' }).first().click().catch(() => {});
await teacher.waitForTimeout(600);

// Chat
await dock.getByRole('button', { name: 'Open chat' }).first().click();
await teacher.waitForTimeout(800);
const box = teacher.getByLabel('Chat message');
await box.fill('Good afternoon! Please open your books to page 12.');
await teacher.getByRole('button', { name: 'Send message' }).click();
await teacher.waitForTimeout(1200);
{
  const s = students[2].p;
  await s.getByRole('button', { name: /chat/i }).first().click({ timeout: 8000 }).catch(() => {});
  await s.getByLabel(/Chat message|Message/i).first().fill('Sir, is it the exercise on fractions?').catch(() => {});
  await s.getByRole('button', { name: /Send/i }).first().click().catch(() => {});
}
await teacher.waitForTimeout(4000);
await shot(teacher, '12-chat', [{ loc: teacher.locator('[aria-label="Class chat"], [title="Class chat"]').first().or(box.locator('xpath=ancestor::*[contains(@class,"panel")][1]')), label: 'Chat' }]);
await teacher.getByRole('button', { name: 'Close chat' }).first().click().catch(() => {});
await teacher.waitForTimeout(600);

// Share a tab with the lesson slide
const slide = await tCtx.newPage();
await slide.goto('file://' + V + '/assets/slide.html');
await teacher.bringToFront();
await dock.getByRole('button', { name: 'Share screen' }).first().click();
await teacher.waitForTimeout(7000);
await tidy(teacher);
const hud = teacher.locator('[aria-label="Share controls (in this tab)"], [aria-label="Share controls"]').first();
await shot(teacher, '13-sharing-tab', [{ loc: hud, label: 'Share controls' }]);
try { await hud.screenshot({ path: `${OUT}/hud.png` }); } catch (e) { log('hud', e.message.split('\n')[0]); }
await slide.bringToFront();
await slide.waitForTimeout(800);
await slide.screenshot({ path: `${OUT}/14-slide.png` });
fs.writeFileSync(`${OUT}/14-slide.json`, JSON.stringify({ boxes: [] }));
await students[0].p.waitForTimeout(4000);
await shot(students[0].p, '15-student-sees-share');
await teacher.bringToFront();
await teacher.getByRole('button', { name: /Stop sharing/ }).first().click({ timeout: 8000 }).catch((e) => log('stop share', e.message.split('\n')[0]));
await teacher.waitForTimeout(3000);

// Whiteboard
await dock.getByRole('button', { name: /^Share a whiteboard/ }).first().click();
await teacher.locator('[data-testid=wb-host]').waitFor({ timeout: 15000 });
await teacher.waitForTimeout(1500);
await tidy(teacher);
const canvas = teacher.locator('[data-testid=wb-host] [data-testid=wb-canvas]');
const bb = await canvas.boundingBox();
// pen + colour
const penBtn = teacher.locator('[data-testid=wb-host]').getByRole('button', { name: /^Pen/ }).first();
if (await penBtn.count()) await penBtn.click().catch(() => {});
await teacher.getByRole('button', { name: 'Colour and size' }).first().click().catch(() => {});
await teacher.waitForTimeout(400);
await teacher.getByRole('radio', { name: /Colour #e53935/ }).first().click().catch(() => {});
await teacher.waitForTimeout(400);
await shot(teacher, '16-wb-colour', [{ loc: teacher.getByRole('radio', { name: /Colour #e53935/ }).first().locator('xpath=..'), label: 'Colour and size' }]);
await teacher.keyboard.press('Escape');
// draw a circle cut into quarters, shade one quarter with strokes, and an arrow
const cx = bb.x + 330, cy = bb.y + 250, R = 110;
const stroke = async (pts) => { await teacher.mouse.move(pts[0][0], pts[0][1]); await teacher.mouse.down(); for (const [x, y] of pts.slice(1)) await teacher.mouse.move(x, y, { steps: 2 }); await teacher.mouse.up(); await teacher.waitForTimeout(120); };
await stroke(Array.from({ length: 49 }, (_, i) => [cx + R * Math.cos((i / 48) * 2 * Math.PI), cy + R * Math.sin((i / 48) * 2 * Math.PI)]));
await stroke([[cx - R, cy], [cx + R, cy]]);
await stroke([[cx, cy - R], [cx, cy + R]]);
for (let k = 1; k < 9; k++) { const a = (k / 9) * (Math.PI / 2); await stroke([[cx, cy], [cx + (R - 6) * Math.cos(-a), cy + (R - 6) * Math.sin(-a)]]); }
// "1/4" written as strokes
const ox = cx + 200, oy = cy - 60;
await stroke([[ox, oy + 15], [ox + 15, oy], [ox + 15, oy + 60]]);
await stroke([[ox - 10, oy + 80], [ox + 60, oy + 80]]);
await stroke([[ox + 30, oy + 100], [ox + 10, oy + 140], [ox + 50, oy + 140]]);
await stroke([[ox + 40, oy + 110], [ox + 40, oy + 160]]);
await teacher.waitForTimeout(800);
await shot(teacher, '17-wb-drawing', [{ loc: teacher.locator('[data-testid=wb-host] [role=toolbar], [data-testid=wb-tools]').first(), label: 'Tools' }]);
// import the worksheet PDF
await teacher.setInputFiles('[data-testid=wb-host] [data-testid=wb-file]', `${V}/assets/worksheet.pdf`);
await teacher.waitForTimeout(2000);
await teacher.waitForFunction(() => !document.querySelector('[data-testid=wb-busy]'), null, { timeout: 30000 }).catch(() => {});
await teacher.waitForTimeout(2000);
await shot(teacher, '18-wb-pdf', [{ loc: teacher.locator('[data-testid=wb-host]').getByRole('button', { name: /picture|PDF|Insert|Import/i }).first(), label: 'Picture or PDF' }]);
await teacher.waitForTimeout(2000);
await shot(students[0].p, '19-student-wb');
await teacher.locator('[data-testid=wbm-stop]').click({ timeout: 8000 }).catch((e) => log('wb stop', e.message.split('\n')[0]));
await teacher.waitForTimeout(2500);

// Leave / End
await teacher.locator('[data-testid=leave-end]').first().click();
await teacher.waitForTimeout(700);
await shot(teacher, '20-leave-menu', [{ loc: teacher.locator('[data-testid=leave-end-end]').first(), label: 'End class' }, { loc: teacher.locator('[data-testid=leave-end-leave], [data-testid=leave-end] ~ * button').first(), label: 'Leave' }]);
await teacher.locator('[data-testid=leave-end-end]').first().click();
const confirm = teacher.locator('[data-testid=end-class-confirm]');
await confirm.waitFor({ timeout: 8000 });
await shot(teacher, '21-end-confirm', [{ loc: confirm, label: 'End class' }]);
await confirm.getByRole('button', { name: /End class/ }).last().click();
await teacher.waitForTimeout(4000);
await shot(teacher, '22-ended');
await teacher.goto(`${BASE}/teacher/dashboard`);
await teacher.waitForTimeout(2500);
const att = teacher.getByRole('link', { name: 'Attendance' }).first();
await shot(teacher, '23-dashboard-after', [{ loc: att, label: 'Attendance' }]);
await att.click().catch(() => {});
await teacher.waitForTimeout(2500);
await shot(teacher, '24-attendance');

for (const s of students) await s.b.close();
await tBrowser.close();
log('done');
