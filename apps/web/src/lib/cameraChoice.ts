/**
 * Which camera to use (Dec 1): phones and tablets choose Front or Back,
 * computers with two or more webcams choose one by name. Asked every time the
 * camera is turned on (not remembered between turns). One camera: no question.
 */
export type CameraChoice =
  | { kind: 'facing'; facing: 'user' | 'environment'; label: string }
  | { kind: 'device'; deviceId: string; label: string };

type DeviceLike = { kind: string; deviceId: string; label: string };

/** The options to offer, or [] when there is nothing to choose. */
export function cameraOptions(devices: readonly DeviceLike[], phoneLike: boolean): CameraChoice[] {
  const cams = devices.filter((d) => d.kind === 'videoinput');
  if (cams.length < 2) return [];
  if (phoneLike) {
    return [
      { kind: 'facing', facing: 'user', label: 'Front camera' },
      { kind: 'facing', facing: 'environment', label: 'Back camera' },
    ];
  }
  const seen = new Set<string>();
  const out: CameraChoice[] = [];
  cams.forEach((d, i) => {
    if (!d.deviceId || seen.has(d.deviceId) || d.deviceId === 'default') return;
    seen.add(d.deviceId);
    out.push({ kind: 'device', deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` });
  });
  return out.length >= 2 ? out : [];
}

/** getUserMedia video constraints for the choice, merged over the profile's. */
export function cameraConstraints(base: MediaTrackConstraints, choice: CameraChoice | null): MediaTrackConstraints {
  if (!choice) return base;
  if (choice.kind === 'facing') return { ...base, facingMode: { ideal: choice.facing } };
  return { ...base, deviceId: { exact: choice.deviceId } };
}

/** The back camera is not mirrored in the self view (text reads correctly). */
export function mirrorSelfView(choice: CameraChoice | null): boolean {
  return !(choice?.kind === 'facing' && choice.facing === 'environment');
}

export function choiceKey(choice: CameraChoice | null): string {
  if (!choice) return '';
  return choice.kind === 'facing' ? `f:${choice.facing}` : `d:${choice.deviceId}`;
}

// The current choice for this tab (read by the camera capture).
let current: CameraChoice | null = null;
const listeners = new Set<() => void>();

export function getCameraChoice(): CameraChoice | null {
  return current;
}

export function setCameraChoice(c: CameraChoice | null) {
  if (choiceKey(c) === choiceKey(current)) return;
  current = c;
  listeners.forEach((fn) => fn());
}

export function subscribeCameraChoice(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
