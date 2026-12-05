export interface CsvColumn<T> {
  header: string;
  value: (row: T) => string | number | null | undefined;
}

function cell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  // Neutralise spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? "'" + s : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  const lines = [columns.map((c) => cell(c.header)).join(",")];
  for (const row of rows) lines.push(columns.map((c) => cell(c.value(row))).join(","));
  return lines.join("\r\n");
}

export async function saveCsv<T>(fileName: string, rows: T[], columns: CsvColumn<T>[]) {
  const result = await window.ck.file.saveText({
    content: toCsv(rows, columns),
    defaultFileName: fileName.endsWith(".csv") ? fileName : `${fileName}.csv`,
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (!result.ok) throw new Error(result.error);
  return result.data;
}
