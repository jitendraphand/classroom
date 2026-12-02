import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

function base({ size = 20, ...props }: P) {
  return { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true as const, ...props };
}

export function IconMic(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z" stroke="currentColor" strokeWidth="1.8" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function IconMicOff(p: P) {
  return (
    <svg {...base(p)}>
      <path d="m3 3 18 18M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M5 11a7 7 0 0 0 11.5 5.4M12 18v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/** Mic off with a padlock: muted and not allowed to unmute (roster, Nov 25). */
export function IconMicLock(p: P) {
  return (
    <svg {...base(p)}>
      <path d="m3 3 13 13M9 9v3a3 3 0 0 0 4.2 2.7M15 9.3V6a3 3 0 0 0-5.7-1.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M5 11a7 7 0 0 0 7 7M12 18v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="15" y="15" width="7" height="6" rx="1.2" fill="currentColor" />
      <path d="M16.6 15v-1.4a1.9 1.9 0 0 1 3.8 0V15" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function IconCam(p: P) {
  return (
    <svg {...base(p)}>
      <rect x="3" y="7" width="13" height="10" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <path d="m16 10 5-2.5v9L16 14" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

export function IconCamOff(p: P) {
  return (
    <svg {...base(p)}>
      <path d="m3 3 18 18M7 7H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h9M10 7h4a2 2 0 0 1 2 2v1l5-2.5v7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function IconScreen(p: P) {
  return (
    <svg {...base(p)}>
      <rect x="3" y="4" width="18" height="12" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 20h8M12 16v4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function IconUsers(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="9" cy="7" r="3" stroke="currentColor" strokeWidth="1.8" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a3 3 0 0 1 0 5.74" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/** Remove from the class: a person with a minus. */
export function IconUserMinus(p: P) {
  return (
    <svg {...base(p)}>
      <circle cx="9" cy="8" r="3.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 11h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function IconChat(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M21 12a8 8 0 0 1-11.4 7.2L4 21l1.8-4.2A8 8 0 1 1 21 12Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

export function IconLeave(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconRotate(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M21 12a9 9 0 1 1-2.6-6.3M21 3v6h-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconBoard(p: P) {
  return (
    <svg {...base(p)}>
      <rect x="3" y="4" width="18" height="14" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 10h8M8 14h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function IconVideo(p: P) {
  return (
    <svg {...base(p)}>
      <rect x="2" y="6" width="14" height="12" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <path d="m16 10 5-3v10l-5-3" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

/** Attach a file (chat, Dec 1). */
export function IconPaperclip(p: P) {
  return (
    <svg {...base(p)}>
      <path d="m20 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Settings (sliders): the roster's mic rules. */
export function IconSliders(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="15" cy="7" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="9" cy="17" r="2.2" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

/** Videos panel (teacher and student tiles): four tiles, distinct from the camera. */
export function IconGallery(p: P) {
  return (
    <svg {...base(p)}>
      <rect x="3" y="4" width="8" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.8" />
      <rect x="13" y="4" width="8" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.8" />
      <rect x="3" y="13" width="8" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.8" />
      <rect x="13" y="13" width="8" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export function IconSidebar(p: P) {
  return (
    <svg {...base(p)}>
      <rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M15 4v16" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export function IconCheck(p: P) {
  return (
    <svg {...base(p)}>
      <path d="m5 12 5 5L20 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconSend(p: P) {
  return (
    <svg {...base(p)}>
      <path d="m22 2-9 20-3-8-8-3 20-9Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

export function IconHand(p: P) {
  return (
    <svg {...base(p)}>
      <path
        d="M8.5 13V6.5a1.5 1.5 0 0 1 3 0V12M11.5 12V5a1.5 1.5 0 0 1 3 0v7M14.5 12V6.5a1.5 1.5 0 0 1 3 0V14a5.5 5.5 0 0 1-5.5 5.5h-.2A5.3 5.3 0 0 1 7 14.7V11a1.5 1.5 0 0 1 3 0v2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Push pin (pinned student video). */
export function IconPin(p: P) {
  return (
    <svg {...base(p)}>
      <path
        d="M9 4h6l-1 5 3.5 3.5V14H6.5v-1.5L10 9 9 4ZM12 14v6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Spotlight: a star (show this student large to the class). */
export function IconStar(p: P) {
  return (
    <svg {...base(p)}>
      <path
        d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Lower a raised hand: the hand with a downward arrow. */
export function IconHandDown(p: P) {
  return (
    <svg {...base(p)}>
      <path
        d="M7 4.5V10a4 4 0 0 0 4 4h0a4 4 0 0 0 4-4V6M10 4.5V9M12.5 4.5V9"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M11 17v4M8.5 18.5 11 21l2.5-2.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Reply: a curved arrow pointing back. */
export function IconReply(p: P) {
  return (
    <svg {...base(p)}>
      <path
        d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconFilm(p: P) {
  return (
    <svg {...base(p)}>
      <rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M10 9.5v5l4.5-2.5z" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

export function IconSearch(p: P) {
  return (
    <svg {...base(p)}>
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="m16 16 4.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function IconPen(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="m14.5 6.5 3 3" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export function IconEraser(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M9 20h11M4.6 14.6l8.5-8.5a2 2 0 0 1 2.8 0l3 3a2 2 0 0 1 0 2.8L12 18.8a2 2 0 0 1-1.4.6H8.4a2 2 0 0 1-1.4-.6l-2.4-2.4a2 2 0 0 1 0-2.8Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="m9 10 5 5" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export function IconUndo(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M9 14 4 9l5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function IconRedo(p: P) {
  return (
    <svg {...base(p)}>
      <path d="m15 14 5-5-5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function IconClose(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function IconHighlighter(p: P) {
  return (
    <svg {...base(p)}>
      <path d="m9 11-5 5v4h4l5-5M9 11l4-4 4 4-4 4M9 11l4 4M14 6l3-3 4 4-3 3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconSpeaker(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M4 9v6h4l5 4V5L8 9H4Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function IconSpeakerOff(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M4 9v6h4l5 4V5L8 9H4Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="m16 9 5 6M21 9l-5 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function IconLine(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M5 19 19 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function IconArrow(p: P) {
  return (
    <svg {...base(p)}>
      <path d="M5 19 19 5M10 5h9v9" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconRect(p: P) {
  return (
    <svg {...base(p)}>
      <rect x="4" y="6" width="16" height="12" rx="1.5" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export function IconEllipse(p: P) {
  return (
    <svg {...base(p)}>
      <ellipse cx="12" cy="12" rx="8.5" ry="6.5" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}
