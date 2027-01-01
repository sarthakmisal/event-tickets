import { useState } from 'react';
import { createStaffSchema } from '@et/shared';
import {
  Button,
  Empty,
  Field,
  Input,
  LoadState,
  Modal,
  PageHead,
  PasswordInput,
  useToast,
} from '../../components/ui';
import { useUser } from '../../app/auth';
import { Icon } from '../../components/Icon';
import { api } from '../../lib/api';
import { PeopleTable } from './PeopleTable';
import { errorMessage, useQuery } from '../../lib/hooks';

export function TeamPage() {
  const toast = useToast();
  const owner = useUser().role === 'OWNER';
  const staff = useQuery(() => api.staff.list(), []);
  const [q, setQ] = useState('');
  const shown = (staff.data ?? []).filter((p) =>
    `${p.name} ${p.phone} ${p.email ?? ''} ${p.organiserName ?? ''}`
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  );
  const [f, setF] = useState({ name: '', phone: '', password: '' });
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF({ ...f, [k]: e.target.value });
  const err = (k: string) => (error?.field === k ? error.message : undefined);

  async function add() {
    const parsed = createStaffSchema.safeParse({ ...f, email: null });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError({ field: issue?.path[0]?.toString(), message: issue?.message ?? 'Invalid input' });
      return;
    }
    setBusy(true);
    try {
      await api.staff.create(parsed.data);
      toast('Gate staff added');
      setAdding(false);
      setF({ name: '', phone: '', password: '' });
      setError(null);
      staff.reload();
    } catch (e) {
      setError({ field: 'phone', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title={owner ? 'People' : 'Gate staff'}
        sub={
          owner
            ? 'Every organiser and gate staff login. You can set a new password for anyone; nobody can see the old one.'
            : 'People who scan tickets at the door. They only see the scanner. If one forgets the password, give them a reset code.'
        }
      >
        <Button variant="primary" onClick={() => setAdding(true)}>
          <Icon name="plus" />
          Add gate staff
        </Button>
      </PageHead>
      <div className="card">
        <LoadState loading={staff.loading} error={staff.error} onRetry={staff.reload} />
        {staff.data && (
          <>
            {owner && staff.data.length > 5 && (
              <div className="card-tools">
                <div className="search">
                  <Icon name="search" />
                  <Input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Name, phone or organiser"
                    aria-label="Search people"
                  />
                </div>
              </div>
            )}
            <PeopleTable people={shown} showOrganiser={owner} onChanged={staff.reload} />
            {shown.length === 0 && (
              <Empty title={q ? 'Nobody matches' : 'No gate staff yet'}>
                {!q && 'Add someone to start scanning tickets.'}
              </Empty>
            )}
          </>
        )}
      </div>
      {adding && (
        <Modal title="Add gate staff" onClose={() => setAdding(false)}>
          <div className="stack" style={{ gap: 14 }}>
            <Field label="Name" error={err('name')}>
              <Input value={f.name} onChange={set('name')} />
            </Field>
            <Field label="Phone (login)" error={err('phone')}>
              <Input type="tel" value={f.phone} onChange={set('phone')} />
            </Field>
            <Field label="Password" error={err('password')}>
              <PasswordInput
                value={f.password}
                onChange={set('password')}
                autoComplete="new-password"
              />
            </Field>
          </div>
          <div className="row">
            <Button onClick={() => setAdding(false)}>Cancel</Button>
            <Button variant="primary" busy={busy} onClick={() => void add()}>
              Add staff
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
