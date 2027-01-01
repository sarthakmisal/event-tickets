import { useState } from 'react';
import { RESET_CODE_MINUTES, setPasswordSchema } from '@et/shared';
import type { PersonDto } from '@et/shared';
import { useUser } from '../../app/auth';
import { Avatar, Button, Field, Modal, PasswordInput, Pill, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import type { StaffCode } from '../../lib/api/types';
import { fmtDateTime, whatsappLink } from '../../lib/format';
import { errorMessage } from '../../lib/hooks';

const ROLE = { OWNER: 'Owner', ORGANISER: 'Organiser', GATE_STAFF: 'Gate staff' } as const;

/** Logins with what they scanned, and help with a forgotten password. */
export function PeopleTable({
  people,
  showOrganiser = false,
  onChanged,
}: {
  people: PersonDto[];
  showOrganiser?: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const owner = useUser().role === 'OWNER';
  const [setting, setSetting] = useState<PersonDto | null>(null);
  const [code, setCode] = useState<{ person: PersonDto; value: StaffCode } | null>(null);
  const [busy, setBusy] = useState('');

  async function run(id: string, job: () => Promise<unknown>) {
    setBusy(id);
    try {
      await job();
    } catch (e) {
      toast(errorMessage(e), 'bad');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="tbl stack-tbl wide">
      {people.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Scans</th>
              <th>Last seen</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id}>
                <td className="full">
                  <div className="person">
                    <Avatar name={p.name} />
                    <div>
                      <b>{p.name}</b>
                      <small>{p.phone}</small>
                      {(owner || p.role !== 'GATE_STAFF') && (
                        <small>
                          {ROLE[p.role]}
                          {showOrganiser && p.role === 'GATE_STAFF' && p.organiserName
                            ? `, ${p.organiserName}`
                            : ''}
                        </small>
                      )}
                    </div>
                  </div>
                </td>
                <td data-label="Scans" className="num">
                  {p.entries} in, {p.exits} out
                  {p.rejected > 0 && <span className="cell-sub">{p.rejected} rejected</span>}
                </td>
                <td data-label="Last seen">
                  {p.lastScanAt ? (
                    <>
                      {fmtDateTime(p.lastScanAt)}
                      <span className="cell-sub">scanned a ticket</span>
                    </>
                  ) : p.lastLoginAt ? (
                    <>
                      {fmtDateTime(p.lastLoginAt)}
                      <span className="cell-sub">signed in</span>
                    </>
                  ) : (
                    'Not yet'
                  )}
                </td>
                <td data-label="Status">
                  <Pill tone={p.active ? 'good' : 'bad'}>{p.active ? 'Active' : 'Disabled'}</Pill>
                </td>
                <td className="r full">
                  <div className="row-actions">
                    {p.active && p.role === 'GATE_STAFF' && (
                      <Button
                        size="sm"
                        busy={busy === p.id}
                        onClick={() =>
                          void run(p.id, async () =>
                            setCode({ person: p, value: await api.staff.resetCode(p.id) }),
                          )
                        }
                      >
                        Reset code
                      </Button>
                    )}
                    {p.active && owner && (
                      <Button size="sm" onClick={() => setSetting(p)}>
                        New password
                      </Button>
                    )}
                    {p.role === 'GATE_STAFF' && (
                      <Button
                        size="sm"
                        busy={busy === p.id}
                        onClick={() =>
                          void run(p.id, async () => {
                            await api.staff.setActive(p.id, !p.active);
                            toast(p.active ? `${p.name} disabled` : `${p.name} enabled`);
                            onChanged();
                          })
                        }
                      >
                        {p.active ? 'Disable' : 'Enable'}
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {code && <CodeDialog person={code.person} code={code.value} onClose={() => setCode(null)} />}
      {setting && (
        <NewPassword
          person={setting}
          onClose={() => setSetting(null)}
          onDone={() => {
            setSetting(null);
            toast('New password set');
          }}
        />
      )}
    </div>
  );
}

/** Shown once. The gate staff member types it on "Forgot password" and picks their own new password. */
function CodeDialog({
  person,
  code,
  onClose,
}: {
  person: PersonDto;
  code: StaffCode;
  onClose: () => void;
}) {
  const spoken = `${code.code.slice(0, 3)} ${code.code.slice(3)}`;
  const text = `Your code is ${spoken}. Open ${window.location.origin}/forgot-password, choose Gate staff and set a new password. It works for ${RESET_CODE_MINUTES} minutes.`;
  return (
    <Modal title={`Code for ${person.name}`} onClose={onClose}>
      <p className="otp" aria-label={code.code.split('').join(' ')}>
        {spoken}
      </p>
      <p className="sub">
        Tell it only to {person.name}. They open “Forgot password”, choose “Gate staff” and set a
        new password. It works once, for {RESET_CODE_MINUTES} minutes.
      </p>
      <div className="row">
        <a className="btn" href={whatsappLink(person.phone, text)} target="_blank" rel="noreferrer">
          Send on WhatsApp
        </a>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </Modal>
  );
}

/** Owner only. */
function NewPassword({
  person,
  onClose,
  onDone,
}: {
  person: PersonDto;
  onClose: () => void;
  onDone: () => void;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    const parsed = setPasswordSchema.safeParse({ password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid password');
      return;
    }
    setBusy(true);
    try {
      await api.staff.setPassword(person.id, password);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <Modal title={`New password for ${person.name}`} onClose={onClose}>
      <Field
        label="New password"
        note="They are signed out everywhere. Tell them the new one."
        error={error}
      >
        <PasswordInput
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          autoFocus
        />
      </Field>
      <div className="row">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </Modal>
  );
}
