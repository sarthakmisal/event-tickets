/**
 * Seat layouts: the organiser describes sections made of rows ("row F, 20 seats, Gold, aisle after 10");
 * everyone (editor preview, customer seat map, server validation, demo) expands that description into
 * the same seats with the same keys and grid positions.
 */

export interface LayoutRow {
  /** Shown at both ends of the row and on the ticket ("F"). */
  label: string;
  /** Number of seats in the row. */
  seats: number;
  /** Ticket type every seat in this row belongs to. */
  tierId: string;
  /** Number of the first seat (default 1). */
  start?: number;
  /** Aisles: leave a gap after these seat positions (1-based, counted from the left). */
  gapsAfter?: number[];
  /** Empty places before the first seat, to shift a row right (default: rows are centred). */
  offset?: number;
  /** Number seats right-to-left (common in Indian auditoriums). */
  reverse?: boolean;
}

export interface LayoutSection {
  /** Stable id, part of every seat key. Short, no colons. */
  id: string;
  name: string;
  rows: LayoutRow[];
}

export interface SeatLayout {
  /** Text on the stage bar (default "STAGE"). */
  stage?: string;
  sections: LayoutSection[];
  /** Seat keys the organiser keeps out of sale (VIP, broken, camera position). */
  blocked: string[];
}

export interface Seat {
  key: string;
  sectionId: string;
  sectionName: string;
  row: string;
  number: number;
  tierId: string;
  /** Grid column and line, in seat-sized units. */
  x: number;
  y: number;
}

export interface RowLabelPos {
  label: string;
  y: number;
  left: number;
  right: number;
}

export interface ExpandedLayout {
  seats: Seat[];
  rowLabels: RowLabelPos[];
  sectionTitles: { name: string; y: number }[];
  /** Grid size in seat units (seats only; labels sit outside 0..width). */
  width: number;
  height: number;
}

export const seatKey = (sectionId: string, row: string, number: number) =>
  `${sectionId}:${row}:${number}`;

/** "F-10" (row and number); add the section name when several sections exist. */
export const seatLabel = (seat: Pick<Seat, 'row' | 'number'>) => `${seat.row}-${seat.number}`;

const rowWidth = (row: LayoutRow) => (row.offset ?? 0) + row.seats + (row.gapsAfter?.length ?? 0);

export function expandLayout(layout: SeatLayout): ExpandedLayout {
  const seats: Seat[] = [];
  const rowLabels: RowLabelPos[] = [];
  const sectionTitles: { name: string; y: number }[] = [];
  const width = Math.max(1, ...layout.sections.flatMap((s) => s.rows.map((r) => rowWidth(r))));
  let y = 0;
  layout.sections.forEach((section, sIndex) => {
    if (sIndex > 0) y += 1; // breathing room between sections
    sectionTitles.push({ name: section.name, y });
    y += 1;
    for (const row of section.rows) {
      const w = rowWidth(row);
      const left = row.offset !== undefined ? row.offset : Math.floor((width - w) / 2);
      const gaps = new Set(row.gapsAfter ?? []);
      let x = left;
      const start = row.start ?? 1;
      const first = x;
      for (let i = 1; i <= row.seats; i += 1) {
        const number = row.reverse ? start + row.seats - i : start + i - 1;
        seats.push({
          key: seatKey(section.id, row.label, number),
          sectionId: section.id,
          sectionName: section.name,
          row: row.label,
          number,
          tierId: row.tierId,
          x,
          y,
        });
        x += 1;
        if (gaps.has(i)) x += 1;
      }
      rowLabels.push({ label: row.label, y, left: first, right: x - 1 });
      y += 1;
    }
  });
  return { seats, rowLabels, sectionTitles, width, height: y };
}

/** Seats the layout offers for sale (blocked ones removed), keyed by seat key. */
export function sellableSeats(layout: SeatLayout): Map<string, Seat> {
  const blocked = new Set(layout.blocked);
  return new Map(
    expandLayout(layout)
      .seats.filter((s) => !blocked.has(s.key))
      .map((s) => [s.key, s]),
  );
}

/** Problems a layout can have beyond its shape (duplicates, unknown ticket types). */
export function layoutProblems(layout: SeatLayout, tierIds: string[]): string[] {
  const problems: string[] = [];
  const tiers = new Set(tierIds);
  const sectionIds = new Set<string>();
  for (const section of layout.sections) {
    if (sectionIds.has(section.id)) problems.push(`Section id "${section.id}" is used twice`);
    sectionIds.add(section.id);
    const labels = new Set<string>();
    for (const row of section.rows) {
      if (labels.has(row.label)) problems.push(`${section.name}: row ${row.label} appears twice`);
      labels.add(row.label);
      if (!tiers.has(row.tierId))
        problems.push(`${section.name} row ${row.label}: pick a ticket type`);
    }
  }
  const keys = new Set<string>();
  for (const seat of expandLayout(layout).seats) {
    if (keys.has(seat.key))
      problems.push(`Seat ${seat.sectionName} ${seatLabel(seat)} appears twice`);
    keys.add(seat.key);
  }
  return problems;
}

/** Row labels A, B, … Z, AA, AB … for the quick row generator. */
export function rowLabelAt(index: number): string {
  let n = index;
  let label = '';
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}

/**
 * A typical Indian auditorium (used by the demo, the showcase seed and the editor's starting point):
 * stalls in three price blocks with a centre aisle, numbered right to left, and a balcony.
 * `tierIds` are [front stalls, middle stalls, back stalls, balcony]; missing ones reuse the last.
 */
export function auditoriumLayout(tierIds: string[]): SeatLayout {
  const t = (i: number) => tierIds[Math.min(i, tierIds.length - 1)]!;
  const rows = (from: number, to: number, seats: number, tierId: string, aisle: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => ({
      label: rowLabelAt(from + i),
      seats,
      tierId,
      gapsAfter: [aisle],
      reverse: true,
    }));
  return {
    stage: 'STAGE',
    sections: [
      {
        id: 'stalls',
        name: 'Stalls',
        rows: [
          ...rows(0, 2, 20, t(0), 10),
          ...rows(3, 7, 24, t(1), 12),
          ...rows(8, 11, 28, t(2), 14),
        ],
      },
      { id: 'balcony', name: 'Balcony', rows: rows(12, 15, 30, t(3), 15) },
    ],
    blocked: ['stalls:A:1', 'stalls:A:20'],
  };
}
