import { installErrorReporter } from './errorReporter';
installErrorReporter('engine');
import type { BootInfo, DisplayInfo, SourceInfo, TeacherAction } from '../shared/actions';
import { adhocCampuses, adhocDivisions, adhocGrades, adhocProblem } from '../shared/web/adhocForm';
import {
  classStartLabel,
  classStatus,
  parseSchedule,
  passwordProblem,
  type ClassChoice,
  type GradeChoice,
} from '../shared/apiModel';
import { dockGridStyle, isOfferedShareWindow } from '../shared/capture';
import { endedSessionCopy, isEndedReason } from '../shared/session';
import { classSummaryFacts, type ClassSummaryRow } from '../shared/web/classFinish';
import { formatDate, formatTime } from '../shared/web/timeFormat';
import { updateText, type UpdateNotice } from '../shared/update';
import { dueReminders } from '../shared/desktopExtras';
import { isFocusAlert } from '../shared/session';
import type { SlotCount } from '../shared/classLogic';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { desktop } from './bridge';
import { ClassController, type ClassView } from './classSession';
import { ICONS, type IconName } from './icons';
import { ChatView, RosterView } from './teacherViews';

const app = document.getElementById('app')!;
const api = desktop();
let boot: BootInfo | null = null;
let controller: ClassController | null = null;
let unsubAction: (() => void) | null = null;
let dockEl: HTMLElement | null = null;

window.addEventListener('freeze', (event) => event.stopImmediatePropagation(), true);

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/** Round icon button with a visible word under it (the website's labelled toolbar). */
function sym(id: string, name: IconName, label: string, extra = '', caption = ''): string {
  const cls = extra ? `sym ${extra}` : 'sym';
  const button = `<button class="${cls}" id="${id}" type="button" title="${esc(label)}" aria-label="${esc(label)}">${ICONS[name]}</button>`;
  return caption ? `<span class="tool">${button}<span class="tool-cap" id="${id}-cap" aria-hidden="true">${esc(caption)}</span></span>` : button;
}

function symCount(id: string, name: IconName, label: string, badgeId: string, caption = ''): string {
  const button = `<button class="sym" id="${id}" type="button" title="${esc(label)}" aria-label="${esc(label)}">${ICONS[name]}<span class="count" id="${badgeId}" hidden></span></button>`;
  return caption ? `<span class="tool">${button}<span class="tool-cap" aria-hidden="true">${esc(caption)}</span></span>` : button;
}

function setCaption(id: string, text: string): void {
  const el = document.getElementById(`${id}-cap`);
  if (el && el.textContent !== text) el.textContent = text;
}

function setBadge(id: string, n: number): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.hidden = n <= 0;
  el.textContent = n > 9 ? '9+' : String(n);
}

function setPressed(id: string, on: boolean): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.toggle('on', on);
  el.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function setLabel(id: string, label: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.title = label;
  el.setAttribute('aria-label', label);
}

function setGlyph(id: string, name: IconName): void {
  const el = document.getElementById(id);
  if (!el) return;
  const badge = el.querySelector('.count');
  el.innerHTML = ICONS[name];
  if (badge) el.append(badge);
}

function applyDockSize(dock: HTMLElement, layout: SlotCount): void {
  const style = dockGridStyle(layout);
  dock.style.gridTemplateColumns = style.gridTemplateColumns;
  dock.style.gridTemplateRows = style.gridTemplateRows;
}

let dockResizeOn = false;
function watchDockSize(): void {
  if (dockResizeOn) return;
  dockResizeOn = true;
  window.addEventListener('resize', () => {
    const dock = document.getElementById('dock-grid');
    const layout = controller?.view().layout;
    if (!dock || !layout || dock.hidden) return;
    applyDockSize(dock, layout);
  });
}


let activePane = 'pane-roster';

function clearController(): void {
  unsubAction?.();
  unsubAction = null;
  dockEl = null;
  controller?.destroy();
  controller = null;
  dropPanes();
}

async function bootApp(): Promise<void> {
  app.innerHTML = '<div class="center"><p>Opening…</p></div>';
  boot = await api.getBoot();
  // The update check answers after boot (and every few hours).
  api.onUpdate?.((notice) => {
    if (boot) boot.update = notice as UpdateNotice;
    paintUpdate(notice as UpdateNotice);
  });
  if (boot.me?.role === 'teacher' && boot.me.mustChangePassword) {
    showPassword('');
    return;
  }
  if (boot.me?.role === 'teacher') {
    await showHome();
    return;
  }
  const reason = isEndedReason(boot.reason) ? endedSessionCopy(boot.reason) : null;
  showLogin(reason ? `${reason.title}. ${reason.body}` : '');
}

function showLogin(message: string): void {
  clearController();
  const server = boot?.server ?? '';
  const email = boot?.email ?? '';
  app.innerHTML = `
    <div class="center">
      <form class="card" id="login">
        <p class="brand">Classroom</p>
        <h1>Classroom Teacher</h1>
        <p class="sub">Sign in with your teacher account. One device at a time.</p>
        <p class="err" id="err">${esc(message)}</p>
        <label for="server">Server</label>
        <input id="server" value="${esc(server)}" autocomplete="url" />
        <label for="email">Email</label>
        <input id="email" type="email" value="${esc(email)}" autocomplete="username" />
        <label for="password">Password</label>
        <input id="password" type="password" autocomplete="current-password" />
        <div class="row form-actions">
          <button class="btn primary" type="submit">Sign in</button>
        </div>
      </form>
    </div>`;
  const form = document.getElementById('login') as HTMLFormElement;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const err = document.getElementById('err')!;
    err.textContent = '';
    const server = (document.getElementById('server') as HTMLInputElement).value;
    const saved = await api.setServer(server);
    if (!saved.ok) {
      err.textContent = saved.error || 'Check the server address.';
      return;
    }
    if (boot) boot.server = saved.server || boot.server;
    const email = (document.getElementById('email') as HTMLInputElement).value;
    const password = (document.getElementById('password') as HTMLInputElement).value;
    const res = await api.login(email, password);
    if (!res.ok) {
      err.textContent = res.error || 'Could not sign in.';
      return;
    }
    if (boot) {
      boot.email = res.email || email;
      // The login answer has the teacher's name: show it now, not only after a restart.
      boot.me = { role: 'teacher', name: res.name || '', email: res.email || email, mustChangePassword: !!res.mustChangePassword };
    }
    if (res.mustChangePassword) showPassword('');
    else await showHome();
  });
}

function showPassword(message: string): void {
  app.innerHTML = `
    <div class="center">
      <form class="card" id="pw">
        <p class="brand">Classroom</p>
        <h1>Change password</h1>
        <p class="sub">Choose a new password before starting class.</p>
        <p class="err" id="err">${esc(message)}</p>
        <label for="current">Current password</label>
        <input id="current" type="password" autocomplete="current-password" />
        <label for="next">New password</label>
        <input id="next" type="password" autocomplete="new-password" />
        <div class="row form-actions">
          <button class="btn primary" type="submit">Save password</button>
        </div>
      </form>
    </div>`;
  document.getElementById('pw')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const current = (document.getElementById('current') as HTMLInputElement).value;
    const next = (document.getElementById('next') as HTMLInputElement).value;
    const err = document.getElementById('err')!;
    const problem = passwordProblem(next, { email: boot?.email, current });
    if (problem) {
      err.textContent = problem;
      return;
    }
    const res = await api.changePassword(current, next);
    if (!res.ok) {
      err.textContent = res.error || 'Could not change the password.';
      return;
    }
    await showHome();
  });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

/** School time zone from the timetable answer: every time on the dashboard is school time, 24-hour (web lib/timeFormat). */
let schoolTz: string | undefined;

function fmtDate(date: string): string {
  return formatDate(date, { long: true }) || date;
}

function fmtTime(iso: string | null): string {
  return formatTime(iso, schoolTz);
}

/** A web-style card: title, subtitle, body. */
function card(title: string, subtitle: string): { root: HTMLElement; body: HTMLElement } {
  const root = el('section', 'dash-card');
  const head = el('header', 'dash-card-head');
  head.append(el('h2', '', title));
  if (subtitle) head.append(el('p', 'hint', subtitle));
  const body = el('div', 'dash-card-body');
  root.append(head, body);
  return { root, body };
}

/**
 * Home: the website's teacher dashboard (same sections, labels and badges):
 * Signed in as · Class live / Rejoin live class · Today · Coming up · Ad-hoc
 * class (campus → grade → division checkboxes).
 */
async function showHome(): Promise<void> {
  clearController();
  app.innerHTML = `
    <div class="home">
      <header class="home-top">
        <p class="brand">Classroom <span class="hint">Teacher dashboard</span></p>
        <div class="home-actions" id="home-actions"></div>
      </header>
      <div class="home-who">
        <p class="hint">Signed in as</p>
        <h1 id="home-name"></h1>
        <p class="hint" id="home-email"></p>
      </div>
      <p class="err" id="home-err" role="alert"></p>
      <div id="home-update"></div>
      <div id="home-live"></div>
      <div id="home-today"></div>
      <div id="home-later"></div>
      <div id="home-adhoc"></div>
      <p class="hint" id="home-tz"></p>
    </div>`;
  const nameEl = document.getElementById('home-name');
  if (nameEl) nameEl.textContent = boot?.me?.name || boot?.email || 'Teacher';
  const emailEl = document.getElementById('home-email');
  if (emailEl) emailEl.textContent = boot?.me?.email || boot?.email || '';
  const actions = document.getElementById('home-actions')!;
  const pw = el('button', 'btn ghost sm', 'Change password');
  pw.type = 'button';
  pw.addEventListener('click', () => showPassword(''));
  const out = el('button', 'btn sm', 'Log out');
  out.type = 'button';
  out.addEventListener('click', async () => {
    await api.logout();
    if (boot) boot.me = null;
    showLogin('');
  });
  // Start with Windows (Nov 29): the app waits minimised, ready for class reminders.
  const startup = el('label', 'check startup-check');
  const startupBox = el('input');
  startupBox.type = 'checkbox';
  startupBox.id = 'start-with-windows';
  startup.append(startupBox, document.createTextNode(' Start with Windows'));
  startup.title = 'Open Classroom Teacher (minimised) when you sign in to Windows, with a reminder before each class';
  startup.hidden = true;
  void api.loginItem?.().then((st) => {
    startup.hidden = !st.supported;
    startupBox.checked = st.on;
  });
  startupBox.addEventListener('change', () => void api.loginItem?.(startupBox.checked).then((st) => (startupBox.checked = st.on)));
  actions.append(startup, pw, out);
  paintUpdate(boot?.update ?? null);
  const homeErr = document.getElementById('home-err')!;
  const res = await api.api('GET', '/api/teacher/schedule');
  if (res.status === 401) {
    showLogin('Sign in again to continue.');
    return;
  }
  if (res.status !== 200) {
    homeErr.textContent = 'Could not load the timetable.';
    return;
  }
  const schedule = parseSchedule(res.data);
  schoolTz = schedule.timezone || undefined;
  noteReminders(schedule.classes);
  const tz = document.getElementById('home-tz');
  if (tz) {
    const zone = schedule.timezone ? `Times are school time (${schedule.timezone}). ` : '';
    tz.textContent = `${zone}Classroom Teacher ${boot?.version ?? ''}`.trim();
  }
  if (schedule.activeCode) {
    const live = el('div', 'live-card');
    const copy = el('div');
    copy.append(el('span', 'badge-tone success pulse', 'Class live'), el('p', 'live-title', schedule.activeLabel || 'Class'));
    const side = el('div', 'live-side');
    const rejoin = el('button', 'btn primary', 'Rejoin live class');
    rejoin.type = 'button';
    rejoin.addEventListener('click', () => join(schedule.activeCode!));
    side.append(rejoin, el('p', 'hint', 'Open on another device? Rejoining moves the class here.'));
    live.append(copy, side);
    document.getElementById('home-live')?.append(live);
  }
  const today = schedule.classes.filter((c) => c.date === schedule.today);
  const later = schedule.classes.filter((c) => c.date !== schedule.today && c.mine);
  const todayCard = card(
    'Today',
    `${fmtDate(schedule.today)}${schedule.earlyMinutes != null ? ` · students can join ${schedule.earlyMinutes} min before each class` : ''}`
  );
  if (!today.length) todayCard.body.append(el('p', 'hint', 'No timetabled classes today. You can start an ad-hoc class below.'));
  else {
    const list = el('ul', 'class-list');
    for (const item of today) list.append(classRow(item, homeErr));
    todayCard.body.append(list);
  }
  document.getElementById('home-today')?.append(todayCard.root);
  if (later.length) {
    const byDate = new Map<string, ClassChoice[]>();
    for (const item of later) byDate.set(item.date, [...(byDate.get(item.date) ?? []), item]);
    const laterCard = card('Coming up', 'Next 6 days');
    for (const [date, items] of [...byDate.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const block = el('div', 'later-day');
      block.append(el('p', 'later-date', fmtDate(date)));
      const list = el('ul', 'later-list');
      for (const c of items) {
        const li = el('li');
        li.append(el('span', 'mono', `${c.startLabel}–${c.endLabel}`), el('strong', '', c.subject), el('span', '', c.audience));
        if (c.substituteFor) li.append(el('span', 'amber', `substituting for ${c.substituteFor}`));
        if (c.extra) li.append(el('span', 'green', 'extra class'));
        list.append(li);
      }
      block.append(list);
      laterCard.body.append(block);
    }
    document.getElementById('home-later')?.append(laterCard.root);
  }
  document.getElementById('home-adhoc')?.append(adHocForm(schedule.grades, schedule.gradesConfigured, homeErr));
}

/** "A newer version is available / required" from the school server (shared/update.ts). */
function paintUpdate(notice: UpdateNotice | null): void {
  const host = document.getElementById('home-update');
  if (!host) return;
  host.replaceChildren();
  if (!notice || notice.level === 'none') return;
  const box = el('div', notice.level === 'required' ? 'update-card required' : 'update-card');
  box.setAttribute('role', notice.level === 'required' ? 'alert' : 'status');
  box.append(el('p', '', updateText(notice)));
  if (notice.url) {
    const dl = el('button', notice.level === 'required' ? 'btn primary sm' : 'btn sm', 'Download');
    dl.type = 'button';
    dl.addEventListener('click', () => void api.openDownload?.());
    box.append(dl);
  }
  host.append(box);
}

function classRow(c: ClassChoice, err: HTMLElement): HTMLElement {
  const li = el('li', c.live ? 'class-row live' : 'class-row');
  const main = el('div', 'class-main');
  main.append(el('p', 'mono', `${c.startLabel}–${c.endLabel}`));
  const title = el('p', 'class-title', c.subject);
  if (c.audience) title.append(el('span', 'hint', ` · ${c.audience}`));
  main.append(title);
  const meta = el('div', 'class-meta');
  const status = classStatus(c, fmtTime);
  meta.append(el('span', `badge-tone ${status.tone}${status.pulse ? ' pulse' : ''}`, status.text));
  if (c.substituteFor) meta.append(el('span', 'amber', `Substituting for ${c.substituteFor}`));
  if (c.extra) meta.append(el('span', 'green', 'Extra class'));
  if (c.note) meta.append(el('span', '', c.note));
  main.append(meta);
  li.append(main);
  // A past class that cannot be reopened has no action: the status badge says Held / Not held.
  if (c.mine && (c.canStart || c.phase !== 'past')) {
    const btn = el('button', 'btn primary', classStartLabel(c));
    btn.type = 'button';
    btn.disabled = !c.canStart;
    if (!c.canStart) btn.title = c.phase === 'upcoming' && c.opensAt ? `Opens at ${fmtTime(c.opensAt)}` : 'Not open now';
    btn.addEventListener('click', () => {
      btn.disabled = true;
      btn.textContent = 'Opening…';
      void startScheduled(c.key, err).finally(() => {
        if (!btn.isConnected) return;
        btn.disabled = !c.canStart;
        btn.textContent = classStartLabel(c);
      });
    });
    li.append(btn);
  }
  return li;
}

function adHocForm(grades: GradeChoice[], gradesConfigured: boolean, err: HTMLElement): HTMLElement {
  const box = card(
    'Ad-hoc class',
    'Outside the timetable, for your assigned grades and divisions only. Students of those divisions are routed here from the school app.'
  );
  if (!grades.length) {
    box.body.append(el('p', 'hint', 'No grades are assigned to you yet. Ask the school administrator.'));
    return box.root;
  }
  // Same order as the website (Nov 25): grade first, then any combination of
  // the campuses assigned for it, then the divisions offered in every chosen
  // campus. No camera-count choice at start (Nov 29): the video window's
  // 2 / 4 / 6 button sets it in class.
  const state = { grade: '', campuses: [] as string[], divisions: [] as string[], all: false, extra: '' };
  const form = el('form', 'adhoc-form');
  const grid = el('div', 'adhoc-grid');
  const grade = el('select');
  grade.id = 'adhoc-grade';
  const subject = el('input');
  subject.id = 'adhoc-subject';
  subject.maxLength = 80;
  subject.placeholder = 'e.g. Revision';
  grid.append(field('Grade', 'adhoc-grade', grade), field('Subject / title', 'adhoc-subject', subject));
  const campusFs = el('fieldset', 'adhoc-divs');
  campusFs.append(el('legend', '', 'Campuses'));
  const campusRow = el('div', 'div-checks');
  campusFs.append(campusRow);
  const fs = el('fieldset', 'adhoc-divs');
  fs.append(el('legend', '', 'Divisions'));
  const divRow = el('div', 'div-checks');
  const extra = el('input', 'adhoc-extra');
  extra.placeholder = 'Divisions, e.g. A, C';
  extra.setAttribute('aria-label', 'Divisions');
  extra.addEventListener('input', () => (state.extra = extra.value));
  fs.append(divRow, extra);
  const go = el('button', 'btn primary', 'Start extra class');
  go.type = 'submit';
  const formErr = el('p', 'err form-error');
  formErr.setAttribute('role', 'alert');
  formErr.hidden = true;
  const showErr = (msg: string) => {
    formErr.textContent = msg;
    formErr.hidden = !msg;
  };
  for (const g of adhocGrades(grades)) {
    const opt = el('option', '', g.label);
    opt.value = g.grade;
    grade.append(opt);
  }
  const check = (label: string, checked: boolean, disabled: boolean, onChange: (on: boolean) => void) => {
    const lab = el('label', 'check');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.disabled = disabled;
    input.addEventListener('change', () => {
      showErr('');
      onChange(input.checked);
    });
    lab.append(input, document.createTextNode(label));
    return lab;
  };
  const paintDivs = () => {
    const choice = adhocDivisions(grades, state.grade, state.campuses);
    // Drop divisions no longer offered in every chosen campus; tick the first by default.
    state.divisions = state.divisions.filter((d) => choice.divisions.some((x) => x.name === d));
    if (!choice.whole) state.all = false;
    if (!state.divisions.length && !state.all && !state.extra && choice.divisions[0]) state.divisions = [choice.divisions[0].name];
    divRow.replaceChildren();
    for (const d of choice.divisions) {
      divRow.append(
        check(`${state.grade}-${d.label}`, state.divisions.includes(d.name), state.all, (on) => {
          state.divisions = on ? [...state.divisions, d.name] : state.divisions.filter((x) => x !== d.name);
        })
      );
    }
    if (choice.whole) {
      divRow.append(
        check(`All divisions of grade ${state.grade}`, state.all, false, (on) => {
          state.all = on;
          paintDivs();
        })
      );
    }
    if (!state.campuses.length) divRow.append(el('span', 'hint', 'Choose a campus first.'));
    extra.hidden = !(choice.whole && !gradesConfigured && !state.all);
  };
  const paintCampuses = () => {
    const list = adhocCampuses(grades, state.grade);
    state.campuses = state.campuses.filter((c) => list.some((x) => x.campus === c));
    // One campus for this grade: pick it. Several: the teacher ticks them.
    if (!state.campuses.length && list.length === 1) state.campuses = [list[0]!.campus];
    campusRow.replaceChildren();
    for (const c of list) {
      campusRow.append(
        check(c.label || c.campus || '—', state.campuses.includes(c.campus), false, (on) => {
          state.campuses = on ? [...state.campuses, c.campus] : state.campuses.filter((x) => x !== c.campus);
          paintDivs();
        })
      );
    }
    campusFs.hidden = list.length < 2;
    paintDivs();
  };
  const pickGrade = (g: string) => {
    state.grade = g;
    state.campuses = [];
    state.divisions = [];
    state.all = false;
    state.extra = '';
    extra.value = '';
    paintCampuses();
  };
  grade.addEventListener('change', () => pickGrade(grade.value));
  pickGrade(grade.value);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    err.textContent = '';
    const extraDivs = (!extra.hidden ? state.extra : '')
      .split(/[,\s]+/)
      .map((d) => d.trim())
      .filter(Boolean);
    const divisions = [...state.divisions.filter((d) => d !== '*'), ...extraDivs];
    const problem = adhocProblem({ campuses: state.campuses, grade: state.grade, all: state.all, divisions });
    showErr(problem ?? '');
    if (problem) return;
    const subj = subject.value.trim();
    go.disabled = true;
    go.textContent = 'Starting…';
    void startClass(
      { kind: 'adhoc', campus: state.campuses[0], campuses: state.campuses, grade: state.grade, divisions, allDivisions: state.all, ...(subj ? { subject: subj } : {}) },
      err
    ).finally(() => {
      if (!go.isConnected) return;
      if (err.textContent) showErr(err.textContent);
      go.disabled = false;
      go.textContent = 'Start extra class';
    });
  });
  form.append(grid, campusFs, fs, formErr, go);
  box.body.append(form);
  return box.root;
}

function field(label: string, id: string, control: HTMLElement): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'field';
  const lab = document.createElement('label');
  lab.htmlFor = id;
  lab.textContent = label;
  wrap.append(lab, control);
  return wrap;
}

async function startScheduled(key: string, err: HTMLElement): Promise<void> {
  await startClass({ kind: 'scheduled', key }, err);
}

async function startClass(body: Record<string, unknown>, err: HTMLElement): Promise<void> {
  err.textContent = '';
  const res = await api.api('POST', '/api/teacher/sessions/start', body);
  const code = res.data && typeof res.data === 'object' && 'code' in res.data ? String((res.data as { code: unknown }).code) : '';
  if (res.status >= 400 || !code) {
    err.textContent = textOf(res.data, 'Could not start the class');
    return;
  }
  join(code);
}

function textOf(data: unknown, fallback: string): string {
  if (data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string') {
    return (data as { error: string }).error;
  }
  return fallback;
}

function join(code: string): void {
  clearController();
  if (!boot) return;
  controller = new ClassController(
    { layout: boot.layout, micId: boot.micId, camId: boot.camId, plan: boot.capture },
    {
      onView: (view) => routeView(view),
      onLeft: () => {
        clearController();
        void showHome();
      },
      onLogin: (message) => showLogin(message),
    }
  );
  unsubAction = api.onAction((action) => {
    if (action.type === 'open-share') {
      void openShare();
      return;
    }
    if (boot && action.type === 'layout' && (action.slots === 2 || action.slots === 4 || action.slots === 6)) boot.layout = action.slots;
    if (boot && action.type === 'set-mic' && typeof action.deviceId === 'string') boot.micId = action.deviceId;
    if (boot && action.type === 'set-cam' && typeof action.deviceId === 'string') boot.camId = action.deviceId;
    controller?.handle(action);
  });
  routeView(controller.view());
  void controller.start(code);
}

function routeView(view: ClassView): void {
  if (!controller) return;
  if (view.phase === 'handoff' && view.handoff) {
    dockEl = null;
    controller.setDockHost(null);
    showHandoff(view);
    return;
  }
  if (view.phase === 'ended') {
    dockEl = null;
    controller.setDockHost(null);
    showEnded(view);
    return;
  }
  renderClass(view);
  const dock = document.getElementById('dock-grid');
  if (dock && dock !== dockEl) {
    dockEl = dock;
    controller.setDockHost(dock);
  }
}

function showHandoff(view: ClassView): void {
  const handoff = view.handoff;
  if (!handoff) return;
  dropPanes();
  app.innerHTML = `
    <div class="center">
      <div class="card">
        <p class="brand">Classroom</p>
        <h1>${esc(handoff.title)}</h1>
        <p>${esc(handoff.body)}</p>
        <button class="btn primary" id="take" type="button">Use this device instead</button>
      </div>
    </div>`;
  document.getElementById('take')?.addEventListener('click', () => void controller?.takeBack());
}

function showEnded(view: ClassView): void {
  dropPanes();
  app.innerHTML = `
    <div class="center">
      <div class="card">
        <p class="brand">Classroom</p>
        <h1>Class finished</h1>
        <p class="sub">${esc(view.label)}</p>
        <p class="hint">The class has ended for everyone and attendance is saved.</p>
        <ul class="class-summary" id="class-summary" hidden></ul>
        <button class="btn primary" id="home" type="button">Back to timetable</button>
      </div>
    </div>`;
  document.getElementById('home')?.addEventListener('click', () => {
    clearController();
    void showHome();
  });
  if (view.classSessionId) void paintClassSummary(view.classSessionId);
}

/** Duration and attendance, from the same report as the website's finished screen. Nothing shows if it fails. */
async function paintClassSummary(classSessionId: string): Promise<void> {
  const res = await api.api('GET', `/api/teacher/attendance/sessions?sessionId=${encodeURIComponent(classSessionId)}`).catch(() => null);
  const row = res && res.status === 200 ? (res.data as { rows?: ClassSummaryRow[] } | null)?.rows?.[0] : undefined;
  const list = document.getElementById('class-summary');
  if (!row || !list) return;
  list.replaceChildren(...classSummaryFacts(row).map((fact) => el('li', '', fact)));
  list.hidden = false;
}

function renderClass(view: ClassView): void {
  if (!document.getElementById('class-screen')) buildClass();
  document.getElementById('class-screen')?.classList.toggle('sharing', view.sharing);
  const label = document.getElementById('class-label');
  if (label) label.textContent = view.label;
  const code = document.getElementById('class-code');
  if (code) code.textContent = view.code;
  const conn = document.getElementById('class-conn');
  if (conn) {
    conn.textContent = view.phase === 'connecting' ? 'Connecting…' : view.connection;
    conn.classList.toggle('live', view.connection === 'connected');
  }
  const notice = document.getElementById('notice');
  if (notice) notice.textContent = view.notice;
  document.getElementById('btn-restart-share')?.toggleAttribute('hidden', !view.shareStopped || view.sharing);
  const banner = document.getElementById('audio-banner');
  if (banner) banner.hidden = !view.audioBlocked;
  const hands = view.roster.filter((p) => p.handRaised).length;
  setPressed('btn-mic', view.micOn);
  setPressed('btn-cam', view.camOn);
  document.getElementById('btn-mic')?.classList.toggle('danger', !view.micOn);
  document.getElementById('btn-cam')?.classList.toggle('danger', !view.camOn);
  setGlyph('btn-mic', view.micOn ? 'mic' : 'micOff');
  setGlyph('btn-cam', view.camOn ? 'cam' : 'camOff');
  setLabel('btn-mic', view.micOn ? 'Mute microphone' : 'Unmute microphone');
  setCaption('btn-mic', view.micOn ? 'Mic' : 'Muted');
  setLabel('btn-cam', view.camOn ? 'Turn camera off' : 'Turn camera on');
  setLabel('btn-open-chat', activePane === 'pane-chat' ? 'Chat (open)' : 'Open chat');
  setLabel('btn-open-roster', hands > 0 ? `Open roster (${hands} raised ${hands === 1 ? 'hand' : 'hands'})` : 'Open roster');
  // Home bar: the board button starts / stops whiteboard sharing.
  setPressed('btn-board', !!view.whiteboardOn);
  setLabel('btn-board', view.whiteboardOn ? 'Stop whiteboard sharing' : 'Share a whiteboard (students see it live)');
  document.getElementById('btn-share')?.toggleAttribute('hidden', view.sharing);
  document.getElementById('btn-stop')?.toggleAttribute('hidden', !view.sharing);
  const focusN = view.roster.filter((p) => isFocusAlert(p.focus)).length;
  const rosterN = hands + focusN;
  paintHands(view);
  const pg = view.videoPage;
  const title = document.getElementById('film-title');
  if (title) title.textContent = pg && pg.total > 0 ? `${pg.total} student camera${pg.total === 1 ? '' : 's'} on` : 'Class videos';
  const pager = document.getElementById('film-pager');
  if (pager) pager.hidden = !pg || pg.pages < 2;
  const pageLabel = document.getElementById('video-page');
  if (pageLabel && pg) pageLabel.textContent = `${pg.page + 1}/${pg.pages}`;
  setBadge('badge-chat', view.unread);
  setBadge('badge-chat-tab', view.unread);
  setBadge('badge-roster', rosterN);
  setBadge('badge-roster-tab', hands);
  document.getElementById('btn-open-chat')?.classList.toggle('on', activePane === 'pane-chat');
  document.getElementById('btn-open-roster')?.classList.toggle('on', activePane === 'pane-roster');
  paintPanes();
  if (activePane === 'pane-chat' && view.unread > 0 && document.hasFocus()) controller?.handle({ type: 'mark-chat-read' });
  const dock = document.getElementById('dock-grid');
  if (dock) {
    dock.hidden = view.sharing;
    // The class home fills with up to 6 tiles (you + 5), like the website.
    applyDockSize(dock, 6);
  }
}

/** Raised hands strip (website raised-hands toast): first hand, Let … speak, Lower, Roster. */
function paintHands(view: ClassView): void {
  const box = document.getElementById('hands-toast');
  if (!box) return;
  const hands = view.roster
    .filter((p) => p.role === 'STUDENT' && p.handRaised)
    .sort((a, b) => (a.handRaisedAt ?? 0) - (b.handRaisedAt ?? 0));
  const first = hands[0];
  box.hidden = !first || view.sharing;
  if (!first) return;
  box.dataset.first = first.id;
  const text = document.getElementById('hands-text');
  if (text) text.textContent = hands.length > 1 ? `${first.displayName} and ${hands.length - 1} more raised a hand` : `${first.displayName} raised a hand`;
  const speak = document.getElementById('hands-speak');
  if (speak) {
    speak.textContent = `Let ${first.displayName} speak`;
    speak.title = `Unmute ${first.displayName} and lower the hand`;
  }
}

function buildClass(): void {
  dropPanes();
  activePane = 'pane-roster';
  app.innerHTML = `
    <div class="screen" id="class-screen">
      <header class="top">
        <div class="who">
          <strong id="class-label">Class</strong>
          <span class="code-pill" id="class-code"></span>
        </div>
        <span class="conn" id="class-conn"></span>
      </header>
      <div class="class-body">
        <div class="film" id="film">
          <div class="film-head">
            <span id="film-title">Class videos</span>
            <span class="pager" id="film-pager" role="group" hidden>
              <button type="button" id="video-prev" aria-label="Previous page of student videos" title="Previous students">‹</button>
              <span id="video-page" aria-live="polite"></span>
              <button type="button" id="video-next" aria-label="Next page of student videos" title="Next students">›</button>
            </span>
          </div>
          <div id="dock-grid"></div>
        </div>
        <aside class="side">
          <div class="tabs" role="tablist">
            <button type="button" id="tab-roster" class="on" role="tab">${ICONS.people}<span>Roster</span> <span class="tab-count" id="badge-roster-tab" hidden></span></button>
            <button type="button" id="tab-chat" role="tab">${ICONS.chat}<span>Messages</span> <span class="tab-count" id="badge-chat-tab" hidden></span></button>
          </div>
          <div class="pane" id="pane-roster"></div>
          <div class="pane" id="pane-chat" hidden></div>
        </aside>
      </div>
      <div class="meet-wrap">
        <div class="meet-bar" id="controls">
          ${sym('btn-mic', 'mic', 'Mute microphone', '', 'Mic')}
          ${sym('btn-cam', 'cam', 'Turn camera off', '', 'Camera')}
          ${sym('btn-devices', 'mic', 'Microphone, camera and noise removal', '', 'Devices')}
          ${sym('btn-share', 'share', 'Share screen', '', 'Share')}
          ${sym('btn-stop', 'stop', 'Stop sharing screen', 'danger', 'Stop share')}
          ${sym('btn-board', 'board', 'Share a whiteboard (students see it live)', '', 'Whiteboard')}
          ${symCount('btn-open-chat', 'chat', 'Open chat', 'badge-chat', 'Chat')}
          ${symCount('btn-open-roster', 'people', 'Open roster', 'badge-roster', 'Roster')}
          <span class="bar-div"></span>
          <button class="btn sm warn" id="btn-mute" type="button">Mute all</button>
          <span class="bar-div"></span>
          ${sym('btn-leave', 'leave', 'Leave or end the class', 'danger', 'Leave')}
        </div>
        <div class="leave-menu" id="leave-menu" role="menu" hidden>
          <button class="btn" type="button" role="menuitem" id="leave-end-leave" title="The class keeps running for the students">Leave class</button>
          <button class="btn danger" type="button" role="menuitem" id="leave-end-end">End class for everyone</button>
        </div>
        <div class="hands-toast" id="hands-toast" role="status" aria-live="polite" hidden>
          ${ICONS.hand}<span id="hands-text"></span>
          <button class="btn sm" type="button" id="hands-speak"></button>
          <button class="btn ghost sm" type="button" id="hands-lower">Lower</button>
          <button class="btn ghost sm" type="button" id="hands-roster">Roster</button>
        </div>
        <p class="err" id="notice"></p>
        <button type="button" class="btn primary share-stopped" id="btn-restart-share" hidden>Share stopped — click to restart</button>
        <div class="banner" id="audio-banner" hidden>Click to hear students. <button class="btn" id="btn-hear" type="button">Hear</button></div>
      </div>
    </div>
    <dialog id="share-dialog"></dialog>`;
  document.getElementById('btn-stop')?.setAttribute('hidden', '');
  watchDockSize();
  const act = (type: TeacherAction['type']) => () => controller?.handle({ type } as TeacherAction);
  document.getElementById('btn-mic')?.addEventListener('click', act('toggle-mic'));
  document.getElementById('btn-cam')?.addEventListener('click', act('toggle-cam'));
  document.getElementById('btn-devices')?.addEventListener('click', () => desktop().togglePanel('devices'));
  // One Leave button opens Leave class / End class for everyone (website LeaveEndMenu).
  const menu = document.getElementById('leave-menu') as HTMLElement | null;
  const closeMenu = () => menu?.setAttribute('hidden', '');
  document.getElementById('btn-leave')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!menu) return;
    if (!menu.hidden) return closeMenu();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menu.hidden = false;
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, r.right - menu.offsetWidth))}px`;
    menu.style.top = `${Math.max(8, r.top - menu.offsetHeight - 8)}px`;
  });
  document.addEventListener('click', (e) => {
    if (menu && !menu.hidden && !menu.contains(e.target as Node)) closeMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });
  document.getElementById('leave-end-leave')?.addEventListener('click', () => {
    closeMenu();
    controller?.handle({ type: 'leave' });
  });
  document.getElementById('leave-end-end')?.addEventListener('click', () => {
    closeMenu();
    controller?.handle({ type: 'end' });
  });
  document.getElementById('btn-mute')?.addEventListener('click', () => controller?.handle({ type: 'mute-all', muted: true }));
  document.getElementById('video-prev')?.addEventListener('click', () => controller?.handle({ type: 'video-page', delta: -1 }));
  document.getElementById('video-next')?.addEventListener('click', () => controller?.handle({ type: 'video-page', delta: 1 }));
  // Raised hands: give the first student the floor (unmute + lower), or lower the hand.
  document.getElementById('hands-speak')?.addEventListener('click', () => {
    const id = document.getElementById('hands-toast')?.dataset.first;
    if (!id) return;
    controller?.handle({ type: 'mute-one', id, muted: false });
    controller?.handle({ type: 'lower-hand', id });
  });
  document.getElementById('hands-lower')?.addEventListener('click', () => {
    const id = document.getElementById('hands-toast')?.dataset.first;
    if (id) controller?.handle({ type: 'lower-hand', id });
  });
  document.getElementById('hands-roster')?.addEventListener('click', () => showPane('pane-roster', 'tab-roster'));
  document.getElementById('btn-share')?.addEventListener('click', () => void openShare());
  document.getElementById('btn-restart-share')?.addEventListener('click', () => void controller?.restartShare());
  document.getElementById('btn-stop')?.addEventListener('click', act('stop-share'));
  document.getElementById('btn-board')?.addEventListener('click', act('toggle-whiteboard'));
  document.getElementById('btn-open-chat')?.addEventListener('click', () => showPane('pane-chat', 'tab-chat'));
  document.getElementById('btn-open-roster')?.addEventListener('click', () => showPane('pane-roster', 'tab-roster'));
  document.getElementById('btn-hear')?.addEventListener('click', () => void controller?.hear());
  for (const [id, pane] of [
    ['tab-roster', 'pane-roster'],
    ['tab-chat', 'pane-chat'],
  ] as const) {
    document.getElementById(id)?.addEventListener('click', () => showPane(pane, id));
  }
}

function showPane(paneId: string, tabId: string): void {
  activePane = paneId;
  for (const id of ['pane-roster', 'pane-chat']) {
    const el = document.getElementById(id);
    if (el) el.hidden = id !== paneId;
  }
  for (const id of ['tab-roster', 'tab-chat']) {
    document.getElementById(id)?.classList.toggle('on', id === tabId);
  }
  document.getElementById('btn-open-chat')?.classList.toggle('on', paneId === 'pane-chat');
  document.getElementById('btn-open-roster')?.classList.toggle('on', paneId === 'pane-roster');
  if (paneId === 'pane-chat') controller?.handle({ type: 'mark-chat-read' });
  paintPanes();
}

/*
 * Roster and chat panes: the same React views as the floating People /
 * Messages windows (teacherViews.tsx), so the class window, the panels and
 * the website all look alike. Only the visible pane re-renders, and React
 * diffs instead of rebuilding the DOM on every class update.
 */
let paneRoots: { host: HTMLElement; root: Root }[] = [];

function paneRoot(id: string): Root | null {
  const host = document.getElementById(id);
  if (!host) return null;
  const hit = paneRoots.find((r) => r.host === host);
  if (hit) return hit.root;
  const root = createRoot(host);
  paneRoots.push({ host, root });
  return root;
}

function dropPanes(): void {
  const old = paneRoots;
  paneRoots = [];
  for (const r of old) {
    try {
      r.root.unmount();
    } catch {
      /* already detached */
    }
  }
}

function paintPanes(): void {
  if (!controller) return;
  const snap = controller.panelSnapshot();
  const send = (action: TeacherAction) => controller?.handle(action);
  if (activePane === 'pane-roster') paneRoot('pane-roster')?.render(createElement(RosterView, { snap, send }));
  else paneRoot('pane-chat')?.render(createElement(ChatView, { snap, send }));
}

async function openShare(): Promise<void> {
  const dialog = document.getElementById('share-dialog') as HTMLDialogElement | null;
  if (!dialog || !controller) return;
  const [sources, displays] = await Promise.all([api.listSources(), api.displays()]);
  dialog.replaceChildren();
  const title = document.createElement('h2');
  title.textContent = 'Share';
  const screens = document.createElement('div');
  screens.className = 'source-grid';
  const windows = document.createElement('div');
  windows.className = 'source-grid';
  const screenSources = sources.filter((s) => s.kind === 'screen');
  const windowSources = sources.filter((s) => s.kind === 'window' && isOfferedShareWindow(s.name));
  let matched = false;
  for (const display of displays) {
    const source = screenSources.find((s) => s.displayId === String(display.id));
    if (!source) continue;
    matched = true;
    screens.append(screenButtons(source, display));
  }
  if (!matched) {
    for (const source of screenSources) screens.append(sourceButton(source, null));
  }
  for (const source of windowSources) windows.append(sourceButton(source, null));
  const consent = document.createElement('p');
  consent.textContent =
    'Students will see the whole monitor. The control panel, roster, messages, videos, and the main window stay out of the picture. Drawings stay in. Nothing is shared until you press Share.';
  const audioLabel = document.createElement('label');
  const audio = document.createElement('input');
  audio.type = 'checkbox';
  audio.id = 'share-audio';
  audioLabel.className = 'check';
  audioLabel.append(audio, document.createTextNode(' Share audio (sound from your computer, for playing a video). Video mode turns it on too.'));
  const close = document.createElement('button');
  close.className = 'btn';
  close.type = 'button';
  close.textContent = 'Close';
  close.addEventListener('click', () => dialog.close());
  const hScreens = document.createElement('h2');
  hScreens.textContent = 'Screens';
  const hWindows = document.createElement('h2');
  hWindows.textContent = 'Windows';
  const windowNote = document.createElement('p');
  windowNote.className = 'hint';
  windowNote.textContent =
    'Choosing a window shares that window’s whole monitor, so drawings on it are included. Classroom windows are still left out by Windows.';
  dialog.append(title, consent, audioLabel, hScreens, screens, hWindows, windowNote, windows, close);
  dialog.showModal();
}

function screenButtons(source: SourceInfo, display: DisplayInfo): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.append(thumb(source));
  const share = document.createElement('button');
  share.className = 'btn primary';
  share.type = 'button';
  share.textContent = source.name || 'Whole screen';
  share.addEventListener('click', () => {
    closeShare();
    void controller?.beginShare({
      kind: 'screen',
      source: { id: source.id, displayId: source.displayId, name: source.name, kind: 'screen' },
      display: { x: display.x, y: display.y, w: display.w, h: display.h },
      region: null,
      systemAudio: (document.getElementById('share-audio') as HTMLInputElement | null)?.checked === true,
    });
  });
  const region = document.createElement('button');
  region.className = 'btn';
  region.type = 'button';
  region.textContent = 'Region';
  region.addEventListener('click', () => {
    closeShare();
    const systemAudio = (document.getElementById('share-audio') as HTMLInputElement | null)?.checked === true;
    void controller?.shareRegion(display, { id: source.id, displayId: source.displayId, name: source.name, kind: 'screen' }, systemAudio);
  });
  wrap.append(share, region);
  return wrap;
}

function sourceButton(source: SourceInfo, display: DisplayInfo | null): HTMLElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.append(thumb(source));
  const label = document.createElement('span');
  label.textContent = source.name || (source.kind === 'screen' ? 'Screen' : 'Window');
  button.append(label);
  button.addEventListener('click', () => {
    closeShare();
    void controller?.beginShare({
      kind: source.kind,
      source: { id: source.id, displayId: source.displayId, name: source.name, kind: source.kind },
      display: display ? { x: display.x, y: display.y, w: display.w, h: display.h } : null,
      region: null,
      systemAudio: (document.getElementById('share-audio') as HTMLInputElement | null)?.checked === true,
    });
  });
  return button;
}

function thumb(source: SourceInfo): HTMLElement {
  if (!source.thumbnail) {
    const empty = document.createElement('div');
    empty.className = 'hint';
    empty.textContent = source.name;
    return empty;
  }
  const img = document.createElement('img');
  img.alt = '';
  img.src = source.thumbnail;
  return img;
}

function closeShare(): void {
  (document.getElementById('share-dialog') as HTMLDialogElement | null)?.close();
}

/*
 * "Class starting soon" (Nov 29): while signed in and not in a class, the
 * timetable is checked every minute and a Windows notification pops up
 * REMINDER_MINUTES before each of my classes (once per class).
 */
const reminded = new Set<string>();
function noteReminders(classes: ClassChoice[]): void {
  for (const c of dueReminders(classes, Date.now(), reminded)) {
    reminded.add(c.key);
    api.notify('Class starting soon', `${c.startLabel} ${c.subject}${c.audience ? ` · ${c.audience}` : ''}`);
  }
}
window.setInterval(() => {
  if (controller || boot?.me?.role !== 'teacher') return;
  void api
    .api('GET', '/api/teacher/schedule')
    .then((res) => {
      if (res.status === 200) noteReminders(parseSchedule(res.data).classes);
    })
    .catch(() => undefined);
}, 60_000);

void bootApp();
