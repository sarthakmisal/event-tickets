/**
 * CSV that Excel opens correctly: a BOM so Marathi names survive, quoted cells, and cells that would
 * start a formula (a buyer can type "=..." as a name) turned into plain text.
 */
export function toCsv(rows: string[][]): string {
  const cell = (value: string) => {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
