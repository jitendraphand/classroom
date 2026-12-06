'use client';

import { useState } from 'react';
import { DATA_SAVER_KEY, initialDataSaver, type DataSaverMode } from '@/lib/dataSaver';
import { mediaProfile } from '@/lib/videoQuality';

/**
 * Data-saver mode for this page (Dec 6: no student button any more). It is
 * chosen automatically: the deployment's media profile and the browser's
 * network hints (Save-Data, 2G → audio only; 3G → low). A choice saved by the
 * old Quality button is discarded so nobody stays stuck in Low or Audio.
 * Video also adapts by itself to the connection (adaptive stream, simulcast).
 */
export function useDataSaver(): [DataSaverMode] {
  const [mode] = useState<DataSaverMode>(() => {
    try {
      localStorage.removeItem(DATA_SAVER_KEY);
    } catch {
      /* ignore */
    }
    const conn = typeof navigator !== 'undefined'
      ? (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
      : undefined;
    return initialDataSaver(mediaProfile(), conn);
  });
  return [mode];
}
