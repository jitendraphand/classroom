import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

function listen(channel: string, cb: (payload: unknown) => void): () => void {
  const fn = (_event: IpcRendererEvent, payload: unknown) => cb(payload);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}

// Only the app's own pages get the bridge (the main process also refuses
// navigation elsewhere and checks every IPC sender).
const ownPage = location.protocol === 'app:' && location.host === 'classroom';

if (ownPage) contextBridge.exposeInMainWorld('classroom', {
  getBoot: () => ipcRenderer.invoke('boot'),
  login: (email: string, password: string) => ipcRenderer.invoke('login', email, password),
  logout: () => ipcRenderer.invoke('logout'),
  changePassword: (currentPassword: string, newPassword: string) =>
    ipcRenderer.invoke('change-password', currentPassword, newPassword),
  api: (method: string, path: string, body?: unknown) => ipcRenderer.invoke('api', method, path, body),
  apiBytes: (method: string, path: string, body?: Uint8Array, contentType?: string) => ipcRenderer.invoke('api-bytes', method, path, body, contentType),
  shareSnapshot: (crop?: unknown) => ipcRenderer.invoke('share-snapshot', crop),
  loginItem: (set?: boolean) => ipcRenderer.invoke('login-item', set),
  listSources: () => ipcRenderer.invoke('list-sources'),
  prepareCapture: (source: unknown) => ipcRenderer.invoke('prepare-capture', source),
  capturePlan: () => ipcRenderer.invoke('capture-plan'),
  startWgc: (req: unknown) => ipcRenderer.invoke('start-wgc', req),
  sidecarControl: (msg: unknown) => ipcRenderer.send('sidecar-control', msg),
  stopWgc: () => ipcRenderer.invoke('stop-wgc'),
  adoptMask: (reason: string) => ipcRenderer.invoke('adopt-mask', reason),
  onWgcFrame: (cb: (frame: unknown) => void) => listen('wgc-frame', cb),
  onWgcEnded: (cb: (reason: string) => void) => listen('wgc-ended', (reason) => cb(typeof reason === 'string' ? reason : '')),
  setMousePassthrough: (on: boolean) => ipcRenderer.send('mouse-passthrough', on),
  displays: () => ipcRenderer.invoke('displays'),
  pushHud: (snap: unknown) => ipcRenderer.send('push-hud', snap),
  sendAction: (action: unknown) => ipcRenderer.send('action', action),
  onAction: (cb: (action: unknown) => void) => listen('action', cb),
  onHud: (cb: (snap: unknown) => void) => listen('hud-state', cb),
  resizeToolbar: (w: number, h: number) => ipcRenderer.send('toolbar-size', w, h),
  togglePanel: (kind: string) => ipcRenderer.send('toggle-panel', kind),
  minimizeMain: () => ipcRenderer.send('minimize-main'),
  restoreMain: () => ipcRenderer.send('restore-main'),
  notify: (title: string, body: string) => ipcRenderer.send('notify', title, body),
  confirmEnd: () => ipcRenderer.invoke('confirm-end'),
  onChromeBounds: (cb: (bounds: unknown) => void) => listen('chrome-bounds', cb),
  saveHotkeys: (hotkeys: unknown) => ipcRenderer.invoke('save-hotkeys', hotkeys),
  saveLayout: (slots: unknown) => ipcRenderer.invoke('save-layout', slots),
  saveDevices: (micId: string, camId: string) => ipcRenderer.invoke('save-devices', micId, camId),
  setServer: (url: string) => ipcRenderer.invoke('set-server', url),
  openDownload: () => ipcRenderer.invoke('open-download'),
  onUpdate: (cb: (notice: unknown) => void) => listen('app-update', cb),
  setClassActive: (on: boolean) => ipcRenderer.send('class-active', on),
  captureTestOpen: () => ipcRenderer.invoke('capture-test-open'),
  captureTestStart: () => ipcRenderer.invoke('capture-test-start'),
  captureTestStop: () => ipcRenderer.invoke('capture-test-stop'),
  captureDiagnostics: () => ipcRenderer.invoke('capture-diagnostics'),
  captureDiff: () => ipcRenderer.invoke('capture-diff'),
  captureScenario: () => ipcRenderer.invoke('capture-scenario'),
  annotationOpen: (displayId: string) => ipcRenderer.invoke('annotation-open', displayId),
  annotationClose: () => ipcRenderer.invoke('annotation-close'),
  annotationActive: (on: boolean) => ipcRenderer.send('annotation-active', on),
  annotationCommand: (cmd: unknown) => ipcRenderer.send('annotation-command', cmd),
  annotationStatus: (status: unknown) => ipcRenderer.send('annotation-status', status),
  annotationInk: (shapes: unknown) => ipcRenderer.send('annotation-ink', shapes),
  annotationLayer: (layer: unknown) => ipcRenderer.send('annotation-layer', layer),
  onAnnotateLayerSize: (cb: (size: unknown) => void) => listen('annotate-layer-size', cb),
  onWgcStatus: (cb: (status: unknown) => void) => listen('wgc-status', cb),
  studentInk: (ink: unknown) => ipcRenderer.send('student-ink', ink),
  onStudentInk: (cb: (ink: unknown) => void) => listen('student-ink', cb),
  onPanelWindows: (cb: (state: unknown) => void) => listen('panel-windows', cb),
  eraseStudentInk: (ids: unknown) => ipcRenderer.send('student-ink-erase', ids),
  clearStudentInk: () => ipcRenderer.send('student-ink-clear'),
  onStudentInkEdit: (cb: (edit: unknown) => void) => listen('student-ink-edit', cb),
  setWgcFps: (fps: number) => ipcRenderer.invoke('wgc-fps', fps),
  annotationDrawMode: (on: boolean) => ipcRenderer.send('annotation-draw-mode', on),
  annotateToolsOrient: (orient: string) => ipcRenderer.send('annotate-tools-orient', orient),
  annotateToolsMeasure: (m: { width: number; height: number; overflow: boolean }) => ipcRenderer.send('annotate-tools-measure', m),
  annotateToolsFlyout: (m: { size: number; along: number }) => ipcRenderer.send('annotate-tools-flyout', m),
  onSidecarAudioLevel: (cb: (db: unknown) => void) => listen('sidecar-audio-level', (db) => cb(db)),
  onAdaptiveStatus: (cb: (st: unknown) => void) => listen('adaptive-status', (st) => cb(st)),
  onSidecarAudio: (cb: (m: unknown) => void) => listen('sidecar-audio', (m) => cb(m)),
  onToolsFlyoutSide: (cb: (side: unknown) => void) => listen('annotate-tools-flyout-side', (s) => cb(s)),
  postVideoTile: (key: string, jpeg: Uint8Array) => {
    const copy = jpeg.byteOffset === 0 && jpeg.byteLength === jpeg.buffer.byteLength ? jpeg : jpeg.slice();
    ipcRenderer.send('video-tile', key, copy.buffer);
  },
  onVideoTile: (cb: (key: string, jpeg: ArrayBuffer | Uint8Array) => void) => {
    const fn = (_event: IpcRendererEvent, key: unknown, jpeg: unknown) => {
      if (typeof key !== 'string') return;
      if (jpeg instanceof ArrayBuffer || jpeg instanceof Uint8Array) cb(key, jpeg);
    };
    ipcRenderer.on('video-tile', fn);
    return () => ipcRenderer.removeListener('video-tile', fn);
  },
  onAnnotateSurface: (cb: (surface: unknown) => void) => listen('annotate-surface', cb),
  onAnnotateMode: (cb: (on: unknown) => void) => listen('annotate-mode', (on) => cb(on === true)),
  onAnnotateCommand: (cb: (cmd: unknown) => void) => listen('annotate-command', cb),
  onAnnotateStatus: (cb: (status: unknown) => void) => listen('annotate-status', cb),
});
