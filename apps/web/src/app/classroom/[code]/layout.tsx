import type { Metadata } from 'next';
import { NoTranslate } from '@/components/classroom/NoTranslate';

/**
 * No page translation in the classroom (Dec 10, Part 7).
 *
 * Browser translation (Chrome on Android offers it on its own) swaps React's
 * text nodes for its own <font> nodes. When React later updates or removes
 * that text it no longer finds its node and throws "NotFoundError:
 * removeChild", which crashed the class page 4 times on Dec 9. The class UI
 * is mostly icons and short labels, so translation is turned off here:
 * the meta tag stops Chrome offering it, translate="no" and the notranslate
 * class stop manual or extension translation.
 */
export const metadata: Metadata = {
  other: { google: 'notranslate' },
};

export default function ClassroomLayout({ children }: { children: React.ReactNode }) {
  return (
    <div translate="no" className="notranslate contents">
      <NoTranslate />
      {children}
    </div>
  );
}
