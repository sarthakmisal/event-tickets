import { useEffect, useMemo, useState } from 'react';
import type { EventDto, LayoutRow, SeatingMode, SeatLayout } from '@et/shared';
import {
  auditoriumLayout,
  layoutProblems,
  rowLabelAt,
  rupeesToPaise,
  sellableSeats,
  TIER_COLORS,
  updateSeatingSchema,
} from '@et/shared';
import { Icon } from '../../components/Icon';
import { SeatMap } from '../../components/SeatMap';
import { Button, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { formatINR } from '../../lib/format';
import { errorMessage, useQuery } from '../../lib/hooks';

interface TierDraft {
  id: string;
  name: string;
  rupees: string;
  color: string;
  capacity: string;
  used: number;
}

const uuid = () => crypto.randomUUID();
const nextColor = (tiers: TierDraft[]) =>
  TIER_COLORS.find((c) => !tiers.some((t) => t.color === c)) ?? TIER_COLORS[0];

function QuickRows({
  tiers,
  nextLabel,
  onAdd,
}: {
  tiers: TierDraft[];
  nextLabel: string;
  onAdd: (rows: LayoutRow[]) => void;
}) {
  const [count, setCount] = useState('5');
  const [seats, setSeats] = useState('20');
  const [aisle, setAisle] = useState('');
  const [tierId, setTierId] = useState(tiers[0]?.id ?? '');
  useEffect(() => {
    if (!tiers.some((t) => t.id === tierId)) setTierId(tiers[0]?.id ?? '');
  }, [tiers, tierId]);
  const first = nextLabel.charCodeAt(0) - 65;
  return (
    <div className="quick-rows">
      <label>
        Rows
        <input
          type="number"
          min="1"
          max="40"
          value={count}
          onChange={(e) => setCount(e.target.value)}
        />
      </label>
      <label>
        Seats each
        <input
          type="number"
          min="1"
          max="150"
          value={seats}
          onChange={(e) => setSeats(e.target.value)}
        />
      </label>
      <label>
        Aisle after
        <input value={aisle} onChange={(e) => setAisle(e.target.value)} placeholder="10" />
      </label>
      <label>
        Ticket type
        <select value={tierId} onChange={(e) => setTierId(e.target.value)}>
          {tiers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name || 'Unnamed'}
            </option>
          ))}
        </select>
      </label>
      <Button
        size="sm"
        onClick={() => {
          const n = Math.max(1, Math.min(40, Number(count) || 1));
          const s = Math.max(1, Math.min(150, Number(seats) || 1));
          const gaps = aisle
            .split(/[ ,]+/)
            .map(Number)
            .filter((g) => g > 0 && g < s);
          onAdd(
            Array.from({ length: n }, (_, i) => ({
              label: rowLabelAt(Math.max(0, first) + i),
              seats: s,
              tierId,
              ...(gaps.length ? { gapsAfter: gaps } : {}),
            })),
          );
        }}
      >
        <Icon name="plus" />
        Add rows {nextLabel}…
      </Button>
    </div>
  );
}

/**
 * Ticket types and (optionally) the seat map. The organiser describes rows; the preview draws exactly
 * what customers will see, and clicking a seat there takes it out of sale (or back in).
 */
export function SeatingEditor({ event, onSaved }: { event: EventDto; onSaved: () => void }) {
  const toast = useToast();
  const fromEvent = () =>
    event.tiers.map((t) => ({
      id: t.id,
      name: t.name,
      rupees: String(t.pricePaise / 100),
      color: t.color,
      capacity: String(t.capacity),
      used: t.sold + t.held,
    }));
  const [mode, setMode] = useState<SeatingMode>(event.seatingMode);
  const [tiers, setTiers] = useState<TierDraft[]>(fromEvent);
  const [layout, setLayout] = useState<SeatLayout | null>(event.seatLayout);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const taken = useQuery(
    () =>
      event.status === 'DRAFT' || event.seatingMode !== 'SEATED'
        ? Promise.resolve(null)
        : api.public.seats(event.id).catch(() => null),
    [event.id, event.status, event.seatingMode],
    15_000,
  );

  // Pick up server changes while nothing is being edited.
  useEffect(() => {
    if (dirty) return;
    setMode(event.seatingMode);
    setTiers(fromEvent());
    setLayout(event.seatLayout);
  }, [event]);

  const change =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setDirty(true);
      setError('');
    };
  const editTiers = change(setTiers);
  const editLayout = change(setLayout);
  const anyUsed = event.sold + event.held > 0;

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    if (layout)
      for (const s of sellableSeats(layout).values())
        map.set(s.tierId, (map.get(s.tierId) ?? 0) + 1);
    return map;
  }, [layout]);
  const problems =
    layout && mode === 'SEATED'
      ? layoutProblems(
          layout,
          tiers.map((t) => t.id),
        )
      : [];

  const updateTier = (id: string, patch: Partial<TierDraft>) =>
    editTiers(tiers.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const updateSection = (index: number, patch: Partial<SeatLayout['sections'][number]>) =>
    layout &&
    editLayout({
      ...layout,
      sections: layout.sections.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    });
  const updateRow = (si: number, ri: number, patch: Partial<LayoutRow>) =>
    layout &&
    updateSection(si, {
      rows: layout.sections[si]!.rows.map((r, i) => (i === ri ? { ...r, ...patch } : r)),
    });
  const allLabels = layout?.sections.flatMap((s) => s.rows.map((r) => r.label)) ?? [];
  const nextLabel = rowLabelAt(
    allLabels.reduce(
      (max, l) => (/^[A-Z]$/.test(l) ? Math.max(max, l.charCodeAt(0) - 64) : max),
      0,
    ),
  );

  function switchMode(next: SeatingMode) {
    if (next === mode) return;
    change(setMode)(next);
    if (next === 'SEATED' && !layout) {
      let ts = tiers;
      while (ts.length < 3) {
        ts = [
          ...ts,
          {
            id: uuid(),
            name: ['Gold', 'Silver', 'Balcony'][ts.length] ?? 'Seat',
            rupees: '0',
            color: nextColor(ts),
            capacity: '0',
            used: 0,
          },
        ];
      }
      setTiers(ts);
      setLayout(auditoriumLayout(ts.map((t) => t.id)));
    }
  }

  async function save() {
    const input = {
      mode,
      tiers: tiers.map((t) => ({
        id: t.id,
        name: t.name,
        pricePaise: rupeesToPaise(Number(t.rupees || 0)),
        color: t.color,
        capacity: mode === 'GENERAL' ? Number(t.capacity || 0) : null,
      })),
      layout: mode === 'SEATED' ? layout : null,
    };
    const parsed = updateSeatingSchema.safeParse(input);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the ticket types');
      return;
    }
    if (problems.length) {
      setError(problems[0]!);
      return;
    }
    setBusy(true);
    try {
      await api.events.saveSeating(event.id, parsed.data);
      setDirty(false);
      toast('Tickets & seating saved');
      onSaved();
      taken.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const sold = new Set(taken.data?.sold ?? []);
  const held = new Set(taken.data?.held ?? []);
  const totalSeats = [...counts.values()].reduce((a, b) => a + b, 0);
  const editable = event.status !== 'CANCELLED';

  return (
    <section className="card seating" aria-label="Tickets and seating">
      <div className="card-head">
        <div>
          <h2>Tickets &amp; seating</h2>
          <p className="hint">
            {mode === 'SEATED'
              ? `${totalSeats} seats for sale on a seat map`
              : `${tiers.reduce((s, t) => s + Number(t.capacity || 0), 0)} tickets, no seat numbers`}
          </p>
        </div>
        {editable && (
          <div className="seg-toggle" role="radiogroup" aria-label="Seating type">
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'GENERAL'}
              className={mode === 'GENERAL' ? 'on' : ''}
              disabled={anyUsed && event.seatingMode !== 'GENERAL'}
              onClick={() => switchMode('GENERAL')}
            >
              Open seating
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'SEATED'}
              className={mode === 'SEATED' ? 'on' : ''}
              disabled={anyUsed && event.seatingMode !== 'SEATED'}
              onClick={() => switchMode('SEATED')}
            >
              Seat map
            </button>
          </div>
        )}
      </div>

      <div className="seating-body">
        <table className="tier-table">
          <thead>
            <tr>
              <th style={{ width: 64 }}>Colour</th>
              <th>Ticket type</th>
              <th style={{ width: 120 }}>Price (₹)</th>
              <th style={{ width: 120 }}>{mode === 'GENERAL' ? 'Tickets' : 'Seats'}</th>
              <th style={{ width: 110 }} />
            </tr>
          </thead>
          <tbody>
            {tiers.map((t) => (
              <tr key={t.id}>
                <td>
                  <button
                    type="button"
                    className="swatch"
                    style={{ background: t.color }}
                    aria-label={`Change colour of ${t.name}`}
                    onClick={() => {
                      const i = TIER_COLORS.indexOf(t.color as (typeof TIER_COLORS)[number]);
                      updateTier(t.id, { color: TIER_COLORS[(i + 1) % TIER_COLORS.length]! });
                    }}
                  />
                </td>
                <td>
                  <input
                    value={t.name}
                    onChange={(e) => updateTier(t.id, { name: e.target.value })}
                    placeholder="Gold"
                    aria-label="Ticket type name"
                  />
                </td>
                <td>
                  <input
                    type="number"
                    min="0"
                    value={t.rupees}
                    onChange={(e) => updateTier(t.id, { rupees: e.target.value })}
                    aria-label={`${t.name} price`}
                  />
                </td>
                <td>
                  {mode === 'GENERAL' ? (
                    <input
                      type="number"
                      min={t.used}
                      value={t.capacity}
                      onChange={(e) => updateTier(t.id, { capacity: e.target.value })}
                      aria-label={`${t.name} tickets`}
                    />
                  ) : (
                    <span className="tier-used">{counts.get(t.id) ?? 0} on the map</span>
                  )}
                </td>
                <td>
                  {t.used > 0 ? (
                    <span className="tier-used">{t.used} taken</span>
                  ) : (
                    tiers.length > 1 && (
                      <button
                        type="button"
                        className="link"
                        onClick={() => editTiers(tiers.filter((x) => x.id !== t.id))}
                      >
                        Remove
                      </button>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {editable && tiers.length < 10 && (
          <div>
            <Button
              size="sm"
              onClick={() =>
                editTiers([
                  ...tiers,
                  {
                    id: uuid(),
                    name: '',
                    rupees: '',
                    color: nextColor(tiers),
                    capacity: '',
                    used: 0,
                  },
                ])
              }
            >
              <Icon name="plus" />
              Add ticket type
            </Button>
          </div>
        )}

        {mode === 'SEATED' && layout && (
          <>
            <div className="field" style={{ maxWidth: 260 }}>
              <label htmlFor="stage-text">Stage label</label>
              <input
                id="stage-text"
                value={layout.stage ?? ''}
                onChange={(e) => editLayout({ ...layout, stage: e.target.value })}
                placeholder="STAGE"
              />
            </div>
            {layout.sections.map((section, si) => (
              <div key={section.id} className="section-card">
                <div className="section-head">
                  <input
                    value={section.name}
                    onChange={(e) => updateSection(si, { name: e.target.value })}
                    aria-label="Section name"
                  />
                  <span className="tier-used">{section.rows.length} rows</span>
                  {layout.sections.length > 1 && (
                    <button
                      type="button"
                      className="link"
                      style={{ marginLeft: 'auto' }}
                      onClick={() =>
                        editLayout({
                          ...layout,
                          sections: layout.sections.filter((_, i) => i !== si),
                        })
                      }
                    >
                      Remove section
                    </button>
                  )}
                </div>
                {section.rows.length > 0 && (
                  <table className="rows-table">
                    <thead>
                      <tr>
                        <th style={{ width: 60 }}>Row</th>
                        <th style={{ width: 80 }}>Seats</th>
                        <th>Ticket type</th>
                        <th style={{ width: 110 }}>Aisle after</th>
                        <th style={{ width: 70 }}>First no.</th>
                        <th style={{ width: 70 }} title="Number seats right to left">
                          R→L
                        </th>
                        <th style={{ width: 36 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {section.rows.map((row, ri) => (
                        <tr key={ri}>
                          <td>
                            <input
                              value={row.label}
                              maxLength={4}
                              onChange={(e) =>
                                updateRow(si, ri, { label: e.target.value.toUpperCase() })
                              }
                              aria-label="Row label"
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              min="1"
                              max="150"
                              value={row.seats}
                              onChange={(e) =>
                                updateRow(si, ri, {
                                  seats: Math.max(1, Math.min(150, Number(e.target.value) || 1)),
                                })
                              }
                              aria-label={`Seats in row ${row.label}`}
                            />
                          </td>
                          <td>
                            <select
                              value={row.tierId}
                              onChange={(e) => updateRow(si, ri, { tierId: e.target.value })}
                              aria-label={`Ticket type for row ${row.label}`}
                            >
                              {tiers.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name || 'Unnamed'}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <input
                              defaultValue={(row.gapsAfter ?? []).join(', ')}
                              onBlur={(e) => {
                                const gaps = e.target.value
                                  .split(/[ ,]+/)
                                  .map(Number)
                                  .filter((g) => g > 0 && g < row.seats);
                                updateRow(si, ri, { gapsAfter: gaps.length ? gaps : undefined });
                              }}
                              placeholder="none"
                              aria-label={`Aisles in row ${row.label}`}
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              value={row.start ?? 1}
                              onChange={(e) =>
                                updateRow(si, ri, {
                                  start: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              aria-label={`First seat number in row ${row.label}`}
                            />
                          </td>
                          <td className="check">
                            <input
                              type="checkbox"
                              checked={row.reverse ?? false}
                              onChange={(e) =>
                                updateRow(si, ri, { reverse: e.target.checked || undefined })
                              }
                              aria-label={`Number row ${row.label} right to left`}
                            />
                          </td>
                          <td>
                            <button
                              type="button"
                              className="link"
                              aria-label={`Remove row ${row.label}`}
                              onClick={() =>
                                updateSection(si, { rows: section.rows.filter((_, i) => i !== ri) })
                              }
                            >
                              <Icon name="x" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <QuickRows
                  tiers={tiers}
                  nextLabel={nextLabel}
                  onAdd={(rows) => updateSection(si, { rows: [...section.rows, ...rows] })}
                />
              </div>
            ))}
            <div>
              <Button
                size="sm"
                onClick={() =>
                  editLayout({
                    ...layout,
                    sections: [
                      ...layout.sections,
                      {
                        id: `sec-${Date.now().toString(36)}`,
                        name: layout.sections.length ? 'Balcony' : 'Stalls',
                        rows: [],
                      },
                    ],
                  })
                }
              >
                <Icon name="plus" />
                Add section
              </Button>
            </div>

            <div className="seating-preview">
              <div className="seating-stats">
                <span>Preview: click a seat to take it out of sale (or put it back).</span>
                {tiers.map((t) => (
                  <span key={t.id}>
                    <i style={{ background: t.color }} />
                    {t.name || 'Unnamed'} {counts.get(t.id) ?? 0} ×{' '}
                    {formatINR(rupeesToPaise(Number(t.rupees || 0)))}
                  </span>
                ))}
                <span>{layout.blocked.length} blocked</span>
              </div>
              <SeatMap
                layout={layout}
                tiers={tiers.map((t) => ({
                  id: t.id,
                  name: t.name,
                  color: t.color,
                  pricePaise: rupeesToPaise(Number(t.rupees || 0)),
                }))}
                sold={sold}
                held={held}
                editing
                onSeat={(seat) => {
                  if (sold.has(seat.key) || held.has(seat.key)) {
                    toast('This seat is already booked', 'bad');
                    return;
                  }
                  const blocked = layout.blocked.includes(seat.key)
                    ? layout.blocked.filter((k) => k !== seat.key)
                    : [...layout.blocked, seat.key];
                  editLayout({ ...layout, blocked });
                }}
              />
            </div>
          </>
        )}

        {(error || problems.length > 0) && (
          <p className="err" role="alert">
            {error || problems[0]}
          </p>
        )}
        {editable && (
          <div className="form-actions">
            <Button variant="primary" busy={busy} disabled={!dirty} onClick={() => void save()}>
              Save tickets &amp; seating
            </Button>
            {dirty && (
              <Button
                onClick={() => {
                  setDirty(false);
                  setError('');
                  setMode(event.seatingMode);
                  setTiers(fromEvent());
                  setLayout(event.seatLayout);
                }}
              >
                Discard changes
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
