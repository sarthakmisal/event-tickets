import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { ScanMode, ScanResultDto } from '@et/shared';
import { Icon } from '../../components/Icon';
import { Button, Empty, Field, Input, PageHead, Select } from '../../components/ui';
import { api, demo } from '../../lib/api';
import { fmtTime } from '../../lib/format';
import { errorMessage, useQuery } from '../../lib/hooks';
import { ScanLogRow } from './ScanLogRow';
import { playResult, unlockSound } from './sound';
import { useCamera } from './useCamera';
import type { CameraState } from './useCamera';

const CAMERA_HELP: Partial<Record<CameraState, { title: string; text: string }>> = {
  blocked: {
    title: 'Camera is blocked',
    text: 'Allow the camera for this site in your browser settings, then try again.',
  },
  missing: {
    title: 'No camera found',
    text: 'This device or browser has no camera we can use. Type the code instead.',
  },
  busy: {
    title: 'Camera is in use',
    text: 'Close other apps that use the camera, then try again.',
  },
  insecure: {
    title: 'Camera needs a secure address',
    text: 'Open this page with https:// at the start of the address.',
  },
};

/** How long a result covers the camera before the next guest. */
const RESULT_MS = { ok: 1600, bad: 3200 };

export function ScannerPage() {
  const events = useQuery(() => api.gate.events(), [], 10_000);
  const [eventId, setEventId] = useState('');
  const [mode, setMode] = useState<ScanMode>('ENTRY');
  const [code, setCode] = useState('');
  const [result, setResult] = useState<ScanResultDto | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(false);
  const [typing, setTyping] = useState(false);
  const working = useRef(false);

  useEffect(() => {
    if (!eventId && events.data?.[0]) setEventId(events.data[0].id);
  }, [events.data, eventId]);

  const recent = useQuery(
    () => (eventId ? api.gate.recent(eventId) : Promise.resolve([])),
    [eventId],
    4000,
  );
  const current = events.data?.find((e) => e.id === eventId);

  async function scan(value: string) {
    if (!value.trim() || working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const res = await api.gate.scan({ code: value, mode, eventId: eventId || undefined });
      setResult(res);
      setFlash(true);
      setCode('');
      playResult(res.ok);
      navigator.vibrate?.(res.ok ? 60 : [120, 70, 120]);
      recent.reload();
      events.reload();
    } catch (e) {
      setFlash(false);
      setError(errorMessage(e));
      playResult(false);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  // The next guest can be scanned while a result is showing; it is then simply replaced.
  const camera = useCamera((v) => void scan(v));
  useEffect(() => {
    if (!flash || !result) return undefined;
    const t = setTimeout(() => setFlash(false), result.ok ? RESULT_MS.ok : RESULT_MS.bad);
    return () => clearTimeout(t);
  }, [flash, result]);

  // Permission already given on an earlier day: open straight into scanning.
  useEffect(() => {
    let live = true;
    navigator.permissions
      ?.query({ name: 'camera' as PermissionName })
      .then((p) => {
        if (live && p.state === 'granted') void camera.start();
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void scan(code);
  };
  const help = CAMERA_HELP[camera.state];
  const on = camera.state === 'on' || camera.state === 'starting';

  return (
    <>
      <PageHead title="Gate scanner" />
      <div className="gate">
        <div className="gate-main">
          <div className="gate-top">
            <Field label="Event">
              <Select
                value={eventId}
                onChange={(e) => {
                  setEventId(e.target.value);
                  setResult(null);
                }}
              >
                {events.data?.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                  </option>
                ))}
                {events.data?.length === 0 && <option value="">No live events</option>}
              </Select>
            </Field>
            <div className="seg gate-mode" role="radiogroup" aria-label="Scan for">
              {(['ENTRY', 'EXIT'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  onClick={() => setMode(m)}
                >
                  {m === 'ENTRY' ? 'Entry' : 'Exit'}
                </button>
              ))}
            </div>
          </div>

          <div className={`viewer${on ? ' is-on' : ''}`} data-mode={mode}>
            <video ref={camera.videoRef} muted playsInline aria-label="Camera" />
            {on && !flash && <span className="viewer-frame" aria-hidden="true" />}
            {!on && (
              <div className="viewer-off">
                <Icon name="scan" />
                <b>{help?.title ?? 'Scan tickets with the camera'}</b>
                <p>{help?.text ?? 'Point it at the QR on the phone or the printed ticket.'}</p>
                <Button
                  variant="primary"
                  disabled={!eventId}
                  onClick={() => {
                    unlockSound();
                    void camera.start();
                  }}
                >
                  {help ? 'Try again' : 'Start scanning'}
                </Button>
              </div>
            )}
            {on && (
              <div className="viewer-bar">
                <span>
                  {camera.state === 'starting'
                    ? 'Opening the camera…'
                    : busy
                      ? 'Checking…'
                      : mode === 'ENTRY'
                        ? 'Ready for entry'
                        : 'Ready for exit'}
                </span>
                {camera.torch !== null && (
                  <button type="button" onClick={() => void camera.toggleTorch()}>
                    {camera.torch ? 'Light off' : 'Light on'}
                  </button>
                )}
                <button type="button" onClick={camera.stop}>
                  Stop
                </button>
              </div>
            )}
            {flash && result && (
              <button
                type="button"
                className={`verdict ${result.ok ? 'good' : 'bad'}`}
                onClick={() => setFlash(false)}
                aria-label="Next ticket"
              >
                <ResultText result={result} />
              </button>
            )}
          </div>
          {error && (
            <p className="gate-error" role="alert">
              {error}
            </p>
          )}

          <div className="gate-type">
            {typing ? (
              <form onSubmit={submit}>
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Ticket code, like 7K3M9Q2XPA"
                  aria-label="Ticket code"
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                />
                <Button
                  variant="primary"
                  type="submit"
                  busy={busy}
                  disabled={!code.trim() || !eventId}
                >
                  {mode === 'ENTRY' ? 'Check in' : 'Check out'}
                </Button>
              </form>
            ) : (
              <button type="button" className="link" onClick={() => setTyping(true)}>
                QR not readable? Type the ticket code
              </button>
            )}
          </div>
          {/* Screen readers, and the last result once the big one has faded. */}
          <div className="gate-last" role="status">
            {result && !flash && (
              <div className={`scan-result ${result.ok ? 'good' : 'bad'}`}>
                <ResultText result={result} />
              </div>
            )}
          </div>
        </div>

        <div className="gate-side">
          {current && (
            <div className="kpis">
              <div className="kpi">
                <span className="kpi-label">Inside now</span>
                <div className="kpi-value num">{current.inside}</div>
              </div>
            </div>
          )}
          {demo && eventId && <DemoCodes eventId={eventId} onPick={(c) => void scan(c)} />}
          <div className="card">
            <div className="card-head">
              <h2>Recent scans</h2>
            </div>
            {recent.data?.slice(0, 8).map((s) => (
              <ScanLogRow key={s.id} scan={s} time={fmtTime(s.createdAt)} />
            ))}
            {recent.data?.length === 0 && <Empty title="No scans yet" />}
          </div>
        </div>
      </div>
    </>
  );
}

function ResultText({ result }: { result: ScanResultDto }) {
  return (
    <>
      <Icon name={result.ok ? 'check' : 'x'} />
      <span>
        <b>{result.message}</b>
        <span>{result.attendeeName ?? result.code}</span>
        {(result.seatLabel || result.ticketType) && (
          <span className="scan-seat">
            {[result.ticketType, result.seatLabel].filter(Boolean).join(', ')}
          </span>
        )}
      </span>
    </>
  );
}

/** Demo only: tickets that exist in the in-memory store, so scanning can be tried without a phone. */
function DemoCodes({ eventId, onPick }: { eventId: string; onPick: (code: string) => void }) {
  const codes = useQuery(() => Promise.resolve(demo?.ticketCodes(eventId) ?? []), [eventId], 2000);
  if (!codes.data?.length) return null;
  return (
    <div className="card card-body">
      <b>Demo tickets: tap to scan</b>
      <div className="chips">
        {codes.data.slice(-8).map((t) => (
          <button
            key={t.code}
            type="button"
            className="vchip"
            onClick={() => onPick(t.code)}
            title={t.attendeeName}
          >
            {t.code}, {t.state.toLowerCase()}
          </button>
        ))}
      </div>
    </div>
  );
}
