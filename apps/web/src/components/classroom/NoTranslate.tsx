'use client';

import { useEffect } from 'react';

/**
 * Marks the whole document as not to be translated while the class page is
 * open (see app/classroom/[code]/layout.tsx). The <html> element is shared
 * with other pages, so the marks are removed when the class page unmounts.
 * Covers dialogs and toasts portalled to <body>, outside the layout's div.
 */
export function NoTranslate() {
  useEffect(() => {
    const html = document.documentElement;
    const hadAttr = html.getAttribute('translate');
    const hadClass = html.classList.contains('notranslate');
    html.setAttribute('translate', 'no');
    html.classList.add('notranslate');
    return () => {
      if (hadAttr === null) html.removeAttribute('translate');
      else html.setAttribute('translate', hadAttr);
      if (!hadClass) html.classList.remove('notranslate');
    };
  }, []);
  return null;
}
