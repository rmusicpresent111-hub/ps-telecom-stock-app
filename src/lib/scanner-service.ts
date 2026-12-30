/**
 * Scanner Service (v2.57.0 — PRD Phase 4)
 *
 * ONE capture pipeline, TWO sources, ZERO data change:
 *  1. HARDWARE scanner device — any USB / Bluetooth barcode scanner in the
 *     shop acts as a keyboard (HID "keyboard wedge"): it TYPES the code very
 *     fast and presses Enter. The wedge listener recognises that burst by
 *     timing (keys <120ms apart) and treats it as a scan — human typing is
 *     never swallowed (slow keystrokes reset the buffer and pass through).
 *  2. CAMERA — @zxing/browser continuous decode from a getUserMedia stream
 *     (rear camera first), with torch, camera flip and a duplicate-hit guard.
 *
 * Every decoded value is only ever HANDED to the caller as a plain string
 * (PRD §3.2) — this module never looks it up, executes it or opens it.
 */

import { BrowserMultiFormatReader } from '@zxing/browser';
import { Result, BarcodeFormat } from '@zxing/library';
import { playScanBeep, playScanNotFoundSound } from './sound-service';

// ---------- shared types ----------

export type ScanSource = 'device' | 'camera' | 'manual';

export interface ScanHit {
  code: string;
  /** zxing format name when known (camera), e.g. 'EAN13' | 'QR' | 'CODE128'. */
  format?: string;
  source: ScanSource;
  at: number;
}

// ---------- scan feedback (sound + vibrate) ----------

/** Tiny localStorage-backed toggles — the scanner beeps can be silenced. */
const LS_SOUND = 'ps-scanner-sound';
const LS_VIBRATE = 'ps-scanner-vibrate';

export function isScanSoundOn(): boolean {
  try { return localStorage.getItem(LS_SOUND) !== '0'; } catch { return true; }
}
export function setScanSoundOn(on: boolean): void {
  try { localStorage.setItem(LS_SOUND, on ? '1' : '0'); } catch { /* private mode */ }
}
export function isScanVibrateOn(): boolean {
  try { return localStorage.getItem(LS_VIBRATE) !== '0'; } catch { return true; }
}
export function setScanVibrateOn(on: boolean): void {
  try { localStorage.setItem(LS_VIBRATE, on ? '1' : '0'); } catch { /* private mode */ }
}

export function vibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch { /* unsupported — silent */ }
}

/** Positive scan feedback — beep + buzz, each honoring its toggle. */
export function playScanHitFeedback(): void {
  if (isScanSoundOn()) playScanBeep();
  if (isScanVibrateOn()) vibrate(60);
}

/** Negative scan feedback — low buzz (sound toggle only; vibrate stays on so it works muted). */
export function playScanNotFoundFeedback(): void {
  if (isScanSoundOn()) playScanNotFoundSound();
  if (isScanVibrateOn()) vibrate([80, 60, 80]);
}

// ---------- hardware device (keyboard wedge / HID) ----------

const MIN_WEDGE_LEN = 4;        // fewer chars → human typing, never captured
const MAX_INTERKEY_MS = 120;    // scanner bursts are typically 5–30 ms/char
const MAX_WEDGE_BUF = 64;       // runaway buffer cap (stuck/defective gun)
const LS_DEVICE_LAST = 'ps-scanner-device-last';

let wedgeActive = false;
let wedgeBuf = '';
let wedgeLastTs = 0;
let wedgeListenerAttached = false;
const wedgeListeners = new Set<(hit: ScanHit) => void>();

/** True when the target is a text-typing surface (used only to NOT eat human input). */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return true;
  return target.isContentEditable;
}

function handleWedgeKeydown(e: KeyboardEvent): void {
  if (!wedgeActive) return;
  // Modifiers/combos never appear in scanner output — reset and let them pass.
  if (e.ctrlKey || e.metaKey || e.altKey) { wedgeBuf = ''; return; }

  const now = performance.now();
  const gap = now - wedgeLastTs;
  wedgeLastTs = now;
  const inBurst = gap <= MAX_INTERKEY_MS && wedgeBuf.length > 0;

  // Terminator: scanners end with Enter (or programmable suffix like Tab).
  if (e.key === 'Enter' || e.key === 'Tab') {
    const code = wedgeBuf.trim();
    wedgeBuf = '';
    if (inBurst && code.length >= MIN_WEDGE_LEN) {
      // A scan burst ending on an editable field would ALSO submit/databounce
      // — the scan is consumed here so the field stays clean.
      e.preventDefault();
      const hit: ScanHit = { code, source: 'device', at: Date.now() };
      try { localStorage.setItem(LS_DEVICE_LAST, String(hit.at)); } catch { /* private mode */ }
      wedgeListeners.forEach((fn) => { try { fn(hit); } catch { /* listener crash never kills capture */ } });
    }
    return;
  }

  if (e.key.length === 1) {
    if (!inBurst && wedgeBuf.length > 0) {
      // Gap too long → that was a human typing, not a scanner. Start over.
      wedgeBuf = '';
    }
    if (!inBurst && wedgeBuf.length === 0 && isEditableTarget(e.target)) {
      // First char of a possible burst inside a text field — buffer it, but
      // if the NEXT keystroke is slow this line above clears it, so human
      // typing always reaches the field untouched (we only ever
      // preventDefault on the Enter that terminates a REAL burst).
      wedgeBuf = e.key;
      return;
    }
    wedgeBuf += e.key;
    if (wedgeBuf.length > MAX_WEDGE_BUF) wedgeBuf = '';
    return;
  }

  // Shift/Backspace/arrows etc. — not scanner output; reset the burst.
  wedgeBuf = '';
}

/** Attach the global keydown listener once (idempotent, client only). */
function ensureWedgeListener(): void {
  if (wedgeListenerAttached || typeof window === 'undefined') return;
  window.addEventListener('keydown', handleWedgeKeydown);
  wedgeListenerAttached = true;
}

/**
 * Turn keyboard-wedge capture ON/OFF (screens opt in on mount and OFF on
 * unmount). While ON, any connected USB/Bluetooth scanner emits ScanHit
 * events to subscribers — anywhere on that screen, no input focus needed.
 *
 * v2.75.0 — REF-COUNTED: capture is held while at least one consumer asked
 * for it. Two overlapping consumers (e.g. the admin shell's scan-anywhere
 * watch + the open Sell Cart modal) must not kill each other: the old
 * boolean last-write-wins let a consumer's cleanup turn capture OFF while
 * another still needed it. Every consumer keeps its symmetric
 * true-on-mount / false-on-unmount pair; the flag simply stays ON until the
 * LAST consumer releases.
 */
let wedgeRetains = 0;

export function setWedgeCapture(active: boolean): void {
  wedgeRetains = Math.max(0, wedgeRetains + (active ? 1 : -1));
  wedgeActive = wedgeRetains > 0;
  wedgeBuf = '';
  wedgeLastTs = 0;
  if (wedgeActive) ensureWedgeListener();
}

/** True while at least one consumer holds wedge capture (scanner listening). */
export function isWedgeCaptureActive(): boolean {
  return wedgeActive;
}

export function onDeviceScan(fn: (hit: ScanHit) => void): () => void {
  ensureWedgeListener();
  wedgeListeners.add(fn);
  return () => wedgeListeners.delete(fn);
}

/** Epoch ms of the last hardware-device scan (device connection proof). */
export function getDeviceLastSeen(): number {
  try {
    const v = localStorage.getItem(LS_DEVICE_LAST);
    return v ? Number(v) || 0 : 0;
  } catch { return 0; }
}

/** A device seen in the last 12h counts as "connected & working". */
export function isDeviceRecentlySeen(): boolean {
  const last = getDeviceLastSeen();
  return last > 0 && Date.now() - last < 12 * 60 * 60 * 1000;
}

// ---------- camera scanner ----------

export interface CameraScanHandle {
  stop: () => void;
  /** Returns true when the torch state was actually applied. */
  setTorch: (on: boolean) => Promise<boolean>;
}

interface CameraState {
  stream: MediaStream | null;
  controls: { stop: () => void } | null;
  stopped: boolean;
}

/** zxing BarcodeFormat → our ProductCodeFormat-compatible name. */
function formatName(result: Result): string | undefined {
  try {
    switch (result.getBarcodeFormat()) {
      case BarcodeFormat.EAN_13: return 'EAN13';
      case BarcodeFormat.EAN_8: return 'EAN8';
      case BarcodeFormat.UPC_A: return 'UPC-A';
      case BarcodeFormat.UPC_E: return 'UPC-E';
      case BarcodeFormat.CODE_128: return 'CODE128';
      case BarcodeFormat.CODE_39: return 'CODE39';
      case BarcodeFormat.ITF: return 'ITF';
      case BarcodeFormat.QR_CODE: return 'QR';
      default: return undefined;
    }
  } catch { return undefined; }
}

/** Rear camera by default; pass a deviceId (from listCameras) to pin one. */
export async function startCameraScan(
  video: HTMLVideoElement,
  onHit: (hit: ScanHit) => void,
  opts?: { deviceId?: string; dedupeMs?: number },
): Promise<CameraScanHandle> {
  const state: CameraState = { stream: null, controls: null, stopped: false };

  // Camera flip / selection — explicit device id wins, else rear camera.
  const constraints: MediaStreamConstraints = {
    audio: false,
    video: opts?.deviceId
      ? { deviceId: { exact: opts.deviceId } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  };
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  state.stream = stream;
  if (state.stopped) {
    // stop() raced ahead of the async open — release immediately.
    stream.getTracks().forEach((t) => t.stop());
    throw new DOMException('Scanner closed', 'AbortError');
  }

  const reader = new BrowserMultiFormatReader();

  const dedupeMs = opts?.dedupeMs ?? 1200;
  let lastCode = '';
  let lastAt = 0;

  const controls = await reader.decodeFromStream(stream, video, (result) => {
    if (state.stopped || !result) return;
    let text = '';
    try { text = String(result.getText() ?? '').trim(); } catch { text = ''; }
    if (!text) return;
    const at = Date.now();
    // Same code twice in a row within the window → camera bounce, not intent.
    if (text === lastCode && at - lastAt < dedupeMs) return;
    lastCode = text;
    lastAt = at;
    onHit({ code: text, format: formatName(result), source: 'camera', at });
  });
  state.controls = controls;
  if (state.stopped) {
    try { controls.stop(); } catch { /* already stopped */ }
  }

  return {
    stop: () => {
      state.stopped = true;
      try { state.controls?.stop(); } catch { /* already stopped */ }
      state.stream?.getTracks().forEach((t) => t.stop());
    },
    setTorch: async (on: boolean) => {
      try {
        const track = state.stream?.getVideoTracks()[0];
        if (!track) return false;
        // Preferred: native switchTorch from zxing controls.
        if (state.controls) {
          const withTorch = state.controls as { switchTorch?: (onOff: boolean) => Promise<void> };
          if (typeof withTorch.switchTorch === 'function') {
            await withTorch.switchTorch(on);
            return true;
          }
        }
        // Fallback: raw track constraint (Chrome on Android).
        const caps = track.getCapabilities?.() as { torch?: boolean } | undefined;
        if (caps?.torch) {
          await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
  };
}

/** All available (video) cameras for the flip/switch control. */
export async function listCameras(): Promise<{ deviceId: string; label: string }[]> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'videoinput')
      .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
  } catch {
    return [];
  }
}
