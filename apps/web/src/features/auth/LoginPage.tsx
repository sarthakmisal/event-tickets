import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Door } from '../../components/Theatre';
import { Button, Field, Input, PasswordInput } from '../../components/ui';
import { useAuth } from '../../app/auth';
import { errorMessage } from '../../lib/hooks';

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={user.role === 'GATE_STAFF' ? '/admin/gate' : '/admin'} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const next = await login(id, password);
      navigate(next.role === 'GATE_STAFF' ? '/admin/gate' : '/admin', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Door>
      <div>
        <h1>Sign in</h1>
        <p className="sub">For organisers and gate staff.</p>
      </div>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <Field label="Phone or email">
          <Input
            value={id}
            onChange={(e) => setId(e.target.value)}
            autoComplete="username"
            placeholder="9876543210"
            autoFocus
          />
        </Field>
        <Field label="Password" error={error}>
          <PasswordInput
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </Field>
        <Button variant="primary" busy={busy} type="submit" disabled={!id || !password}>
          Sign in
        </Button>
      </form>
      <div className="door-links">
        <Link className="link" to="/forgot-password">
          Forgot password?
        </Link>
        <Link className="link" to="/">
          Buy tickets instead
        </Link>
      </div>
    </Door>
  );
}
