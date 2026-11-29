import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PanelSnapshot } from '../src/shared/actions';
import type { AdmittedPerson } from '../src/shared/apiModel';
import { ChatView, RosterView } from '../src/renderer/teacherViews';

function person(over: Partial<AdmittedPerson>): AdmittedPerson {
  return {
    id: 'p',
    displayName: 'Asha Rao',
    role: 'STUDENT',
    livekitIdentity: 'p',
    mutedByTeacher: false,
    handRaised: false,
    handRaisedAt: null,
    pinned: false,
    pinnedAt: null,
    focus: null,
    rollNumber: null,
    gradeDivision: 'CC · 7-A',
    late: false,
    onTimetable: true,
    sid: 'S100',
    drawRequested: false,
    drawRequestedAt: null,
    drawing: false,
    ...over,
  };
}

function snap(over: Partial<PanelSnapshot['hud']> = {}): PanelSnapshot {
  return {
    hud: {
      inClass: true,
      sharing: true,
      shareKind: 'screen',
      captureMode: 'wgc-exclude',
      captureLabel: '',
      captureDetail: '',
      micOn: true,
      camOn: true,
      annotateOn: false,
      videosOn: false,
      whiteboardOn: true,
      layout: 4,
      classLabel: 'Math',
      hands: 1,
      focusAlerts: 0,
      unread: 0,
      videoMode: false,
      videoModeAuto: true,
      shareAudio: false,
      shareAudioAuto: true,
      drawHolderName: 'Meera',
      notice: '',
      ...over,
    },
    admitted: [
      person({ id: 'a', displayName: 'Asha Rao', handRaised: true, handRaisedAt: 1, mutedByTeacher: true, late: true }),
      person({ id: 'b', displayName: 'Bilal', sid: 'S200', drawRequested: true, drawRequestedAt: 2 }),
      person({ id: 'm', displayName: 'Meera', sid: 'S300', drawing: true, focus: 'left' }),
      person({ id: 't', displayName: 'Teacher', role: 'TEACHER', sid: null }),
    ],
    micLive: [],
    messages: [
      {
        id: 'm1',
        senderParticipantId: 'a',
        senderName: 'Asha Rao',
        senderRole: 'STUDENT',
        body: 'Question <b>1</b>',
        scope: 'TEACHER',
        recipientParticipantId: null,
        recipientName: null,
        createdAt: '2026-10-09T10:00:00Z',
      },
    ],
    chatTo: 'b',
    meId: 't',
    devices: [],
    micId: '',
    camId: '',
  };
}

test('roster renders the website labels, rows and controls (Nov 29)', () => {
  const html = renderToStaticMarkup(createElement(RosterView, { snap: snap(), send: () => {} }));
  for (const text of ['Mute all', 'Search name or SID…', 'Left fullscreen', 'Late']) assert.ok(html.includes(text), `missing ${text}`);
  // No waiting room, no admit, no draw requests (students cannot ask).
  for (const gone of ['Waiting (', 'Direct entry', 'Waiting room', 'Asks to draw', 'Allow', 'Deny']) assert.ok(!html.includes(gone), `still has ${gone}`);
  // Three-state mic: Asha is muted by the teacher with no camera → locked and disabled.
  assert.match(html, /<button[^>]*disabled=""[^>]*data-testid="roster-mic-locked"/);
  assert.ok(html.includes('aria-label="Lower Asha Rao&#x27;s hand"'));
  assert.ok(html.includes('data-testid="roster-hand"'), 'numbered hand badge');
  // Annotate pen per student (whiteboard open), spotlight star, Remove last.
  assert.ok(html.includes('aria-label="Let Bilal annotate the whiteboard"'));
  assert.ok(html.includes('aria-label="Stop Meera annotating"'));
  assert.ok(html.includes('aria-label="Spotlight Bilal (shown large to the class)"'));
  const row = html.slice(html.indexOf('Bilal'), html.indexOf('</li>', html.indexOf('Bilal')));
  assert.ok(row.lastIndexOf('roster-remove') > row.lastIndexOf('Spotlight'), 'Remove is the last row icon');
  assert.ok(!html.includes('>Teacher<'), 'teacher is not a roster row');
  const closed = renderToStaticMarkup(createElement(RosterView, { snap: snap({ whiteboardOn: false }), send: () => {} }));
  assert.match(closed, /aria-label="Open the whiteboard to let students annotate"[^>]*disabled=""/);
});

test('chat renders hands, search, To with SID, DM placeholder and escapes text', () => {
  const html = renderToStaticMarkup(createElement(ChatView, { snap: snap(), send: () => {} }));
  for (const text of ['Search students (name / SID) or messages…', 'Back to Everyone', 'Bilal · S200', 'Private message to Bilal…', 'To teacher', 'Lower hand']) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
  assert.ok(html.includes('Question &lt;b&gt;1&lt;/b&gt;'), 'message text is escaped');
  assert.ok(html.includes('aria-label="Reply to Asha Rao"'));
});
