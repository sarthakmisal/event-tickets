import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  staffResetSchema,
} from '@et/shared';
import { useAuth } from '../../app/auth';
import { Button, Field, Input, Modal, PasswordInput, useToast } from '../../components/ui';
import { Door } from '../../components/Theatre';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/hooks';

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Door>
      <div className="stack">
        <h1>{title}</h1>
        {children}
        <Link className="link" to="/login">
          Back to sign in
        </Link>
      </div>
    </Door>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [staff, setStaff] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a valid email');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.auth.forgot(parsed.data.email);
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <Frame title="Check your email">
        <p className="sub">
          If {email} has an account, a link to set a new password is on its way. It works for 30
          minutes. Check the spam folder too.
        </p>
      </Frame>
    );
  }
  return (
    <Frame title="Forgot password">
      <div className="seg" role="radiogroup" aria-label="I am">
        <button type="button" role="radio" aria-checked={!staff} onClick={() => setStaff(false)}>
          Organiser
        </button>
        <button type="button" role="radio" aria-checked={staff} onClick={() => setStaff(true)}>
          Gate staff
        </button>
      </div>
      {staff ? (
        <StaffReset />
      ) : (
        <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
          <Field label="Email of your account" error={error}>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              autoFocus
            />
          </Field>
          <Button variant="primary" type="submit" busy={busy} disabled={!email}>
            Send link
          </Button>
        </form>
      )}
    </Frame>
  );
}

/** Gate staff cannot do this alone: the organiser gives them a code first. */
function StaffReset() {
  const navigate = useNavigate();
  const toast = useToast();
  const [f, setF] = useState({ phone: '', code: '', newPassword: '' });
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const err = (k: string) => (error?.field === k ? error.message : undefined);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = staffResetSchema.safeParse(f);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError({ field: String(issue?.path[0]), message: issue?.message ?? 'Check this' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.auth.staffReset(parsed.data);
      toast('Password changed. Sign in with it now');
      navigate('/login');
    } catch (e2) {
      setError({ field: 'code', message: errorMessage(e2) });
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
      <p className="sub">Call your organiser and ask for a reset code. It works for 10 minutes.</p>
      <Field label="Your phone number" error={err('phone')}>
        <Input type="tel" autoComplete="username" value={f.phone} onChange={set('phone')} />
      </Field>
      <Field label="Code from your organiser" error={err('code')}>
        <Input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          placeholder="6 digits"
          value={f.code}
          onChange={set('code')}
        />
      </Field>
      <Field label="New password" note="At least 8 characters" error={err('newPassword')}>
        <PasswordInput
          value={f.newPassword}
          onChange={set('newPassword')}
          autoComplete="new-password"
        />
      </Field>
      <Button
        variant="primary"
        type="submit"
        busy={busy}
        disabled={!f.phone || !f.code || !f.newPassword}
      >
        Set new password
      </Button>
    </form>
  );
}

export function ResetPasswordPage() {
  // After #, so it is never sent to a server on opening the page. Removed from the address bar at once.
  const [token] = useState(() => {
    const value = window.location.hash.slice(1);
    if (value) window.history.replaceState(null, '', window.location.pathname);
    return value;
  });
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = resetPasswordSchema.safeParse({ token, newPassword: password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid password');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.auth.reset(token, password);
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Frame title="Password changed">
        <p className="sub">Sign in with your new password.</p>
      </Frame>
    );
  }
  if (!token) {
    return (
      <Frame title="Open the link again">
        <p className="sub">Use the link from your email, or ask for a new one.</p>
        <Link className="btn primary" to="/forgot-password">
          Ask for a new link
        </Link>
      </Frame>
    );
  }
  return (
    <Frame title="Set a new password">
      <form className="stack" style={{ gap: 14 }} onSubmit={(e) => void submit(e)} noValidate>
        <Field label="New password" note="At least 8 characters" error={error}>
          <PasswordInput
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            autoFocus
          />
        </Field>
        <Button variant="primary" type="submit" busy={busy} disabled={!password}>
          Save password
        </Button>
      </form>
    </Frame>
  );
}

/** Signed-in users change their own password; it ends every session, so they sign in again. */
export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const { logout } = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const err = (k: string) => (error?.field === k ? error.message : undefined);

  async function save(e: FormEvent) {
    e.preventDefault();
    const parsed = changePasswordSchema.safeParse({ currentPassword: current, newPassword: next });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError({ field: String(issue?.path[0]), message: issue?.message ?? 'Invalid password' });
      return;
    }
    setBusy(true);
    try {
      await api.auth.changePassword(current, next);
      toast('Password changed. Sign in again');
      await logout();
    } catch (e2) {
      setError({ field: 'currentPassword', message: errorMessage(e2) });
      setBusy(false);
    }
  }

  return (
    <Modal title="Change password" onClose={onClose}>
      <form onSubmit={(e) => void save(e)} noValidate>
        <div className="stack" style={{ gap: 14 }}>
          <Field label="Current password" error={err('currentPassword')}>
            <PasswordInput
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              autoComplete="current-password"
              autoFocus
            />
          </Field>
          <Field label="New password" note="At least 8 characters" error={err('newPassword')}>
            <PasswordInput
              value={next}
              onChange={(e) => setNext(e.target.value)}
              autoComplete="new-password"
            />
          </Field>
        </div>
        <div className="row">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" busy={busy} disabled={!current || !next}>
            Change password
          </Button>
        </div>
      </form>
    </Modal>
  );
}
