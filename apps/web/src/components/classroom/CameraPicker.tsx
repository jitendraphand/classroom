'use client';

/** "Which camera?" sheet (Dec 1), shown when the camera is turned on and the device has two or more. */
import { useEffect, useSyncExternalStore } from 'react';
import { IconCam } from '@/components/ui/Icons';
import { cameraOptions, getCameraChoice, subscribeCameraChoice, type CameraChoice } from '@/lib/cameraChoice';
import { phoneLikeDevice } from '@/lib/micWarm';

export function useCameraChoice(): CameraChoice | null {
  return useSyncExternalStore(subscribeCameraChoice, getCameraChoice, () => null);
}

/** The options for this device now ([] = just turn the camera on). */
export async function listCameraOptions(): Promise<CameraChoice[]> {
  try {
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!md?.enumerateDevices) return [];
    const devices = await md.enumerateDevices();
    return cameraOptions(devices, phoneLikeDevice(navigator.userAgent || '', navigator.maxTouchPoints || 0));
  } catch {
    return [];
  }
}

export function CameraPicker({ options, onPick, onCancel }: { options: CameraChoice[]; onPick: (c: CameraChoice) => void; onCancel: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div className="camera-picker-backdrop" onClick={onCancel} data-testid="camera-picker">
      <div className="camera-picker" role="dialog" aria-modal="true" aria-label="Which camera?" onClick={(e) => e.stopPropagation()}>
        <p className="camera-picker-title">Which camera?</p>
        {options.map((o) => (
          <button key={o.kind === 'facing' ? o.facing : o.deviceId} type="button" className="camera-picker-option" onClick={() => onPick(o)} data-testid="camera-picker-option">
            <IconCam size={18} />
            <span className="truncate">{o.label}</span>
          </button>
        ))}
        <button type="button" className="camera-picker-cancel" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
