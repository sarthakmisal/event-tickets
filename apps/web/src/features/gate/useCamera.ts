import { useCallback, useEffect, useRef, useState } from 'react';

export type CameraState = 'off' | 'starting' | 'on' | 'blocked' | 'missing' | 'busy' | 'insecure';
type Decode = (video: HTMLVideoElement) => Promise<string | null>;

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
interface DetectorCtor {
  new (opts: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}

/** The browser's own reader where it has one (fast), else a small decoder fetched when first needed. */
async function createDecoder(): Promise<Decode> {
  const Native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  const formats = await Native?.getSupportedFormats().catch((): string[] => []);
  if (Native && formats?.includes('qr_code')) {
    const detector = new Native({ formats: ['qr_code'] });
    return async (video) => (await detector.detect(video))[0]?.rawValue ?? null;
  }
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return async (video) => {
    if (!ctx) return null;
    // The middle square is where the frame on screen is; 480 px is plenty for a ticket QR.
    const side = Math.min(video.videoWidth, video.videoHeight);
    const size = Math.min(480, side);
    canvas.width = size;
    canvas.height = size;
    const x = (video.videoWidth - side) / 2;
    const y = (video.videoHeight - side) / 2;
    ctx.drawImage(video, x, y, side, side, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    return jsQR(data, size, size, { inversionAttempts: 'dontInvert' })?.data || null;
  };
}

/** How long a code must be out of view before the same code counts again. */
const SAME_CODE_MS = 2500;
const EVERY_MS = 180;

/**
 * Rear camera that reports each QR once: holding a ticket in front of it does not scan it again and
 * again. Stops when the page is hidden, so it never drains a pocketed phone.
 */
export function useCamera(onCode: (value: string) => void) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CameraState>('off');
  const [torch, setTorch] = useState<boolean | null>(null);
  const handler = useRef(onCode);
  handler.current = onCode;
  const stopRef = useRef<() => void>(() => undefined);
  const trackRef = useRef<MediaStreamTrack | null>(null);

  const stop = useCallback(() => {
    stopRef.current();
    setState('off');
    setTorch(null);
  }, []);

  const start = useCallback(async () => {
    stopRef.current();
    if (!window.isSecureContext) return setState('insecure');
    if (!navigator.mediaDevices?.getUserMedia) return setState('missing');
    setState('starting');
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stream: MediaStream | undefined;
    let lock: { release(): Promise<void> } | undefined;
    stopRef.current = () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      void lock?.release().catch(() => undefined);
      trackRef.current = null;
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      const decode = await createDecoder();
      const video = videoRef.current;
      if (stopped || !video) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const track = stream.getVideoTracks()[0] ?? null;
      trackRef.current = track;
      const can = track?.getCapabilities?.() as { torch?: boolean } | undefined;
      setTorch(can?.torch ? false : null);
      video.srcObject = stream;
      await video.play();
      setState('on');
      // Keeps the screen awake between guests, where the phone allows it.
      const wake = (navigator as { wakeLock?: { request(t: 'screen'): Promise<typeof lock> } })
        .wakeLock;
      lock = await wake?.request('screen').catch(() => undefined);

      let last = { value: '', seen: 0 };
      const tick = async () => {
        if (stopped) return;
        if (video.readyState >= 2) {
          const value = await decode(video).catch(() => null);
          if (stopped) return;
          if (value) {
            const again = value === last.value && Date.now() - last.seen < SAME_CODE_MS;
            last = { value, seen: Date.now() };
            if (!again) handler.current(value);
          }
        }
        timer = setTimeout(() => void tick(), EVERY_MS);
      };
      void tick();
    } catch (e) {
      stopRef.current();
      const name = e instanceof DOMException ? e.name : '';
      setState(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'blocked'
          : name === 'NotReadableError' || name === 'AbortError'
            ? 'busy'
            : 'missing',
      );
    }
  }, []);

  const toggleTorch = useCallback(async () => {
    const next = !torch;
    try {
      await trackRef.current?.applyConstraints({ advanced: [{ torch: next } as object] });
      setTorch(next);
    } catch {
      setTorch(null);
    }
  }, [torch]);

  useEffect(() => {
    const onHide = () => document.hidden && stop();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      stopRef.current();
    };
  }, [stop]);

  return { videoRef, state, start, stop, torch, toggleTorch };
}
