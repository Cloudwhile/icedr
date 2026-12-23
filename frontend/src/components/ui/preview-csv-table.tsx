"use client";

import { useMemo } from "react";

const MAX_RENDERED_CSV_ROWS = 500;
const numericCellPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?%?$/;

type ParsedCsvTable = {
  columns: number;
  headers: string[];
  rows: string[][];
  totalDataRows: number;
  truncatedRows: boolean;
};

function parseCsvTableContent(
  raw: string,
  fileName = "",
  maxRows = MAX_RENDERED_CSV_ROWS,
): ParsedCsvTable {
  if (!raw.trim()) {
    return {
      columns: 0,
      headers: [],
      rows: [],
      totalDataRows: 0,
      truncatedRows: false,
    };
  }

  const normalizedName = fileName.trim().toLowerCase();
  const delimiter = detectDelimiter(raw, normalizedName.endsWith(".tsv"));
  const allRows = parseDelimitedRows(raw, delimiter);
  while (
    allRows.length > 0 &&
    allRows[allRows.length - 1]!.every((cell) => cell === "")
  ) {
    allRows.pop();
  }
  if (allRows.length === 0) {
    return {
      columns: 0,
      headers: [],
      rows: [],
      totalDataRows: 0,
      truncatedRows: false,
    };
  }

  const columns = allRows.reduce((max, row) => Math.max(max, row.length), 0);
  const rawHeaders = allRows[0] ?? [];
  const headers = Array.from({ length: columns }, (_, index) => {
    const cell = rawHeaders[index]?.trim() ?? "";
    return cell || `Col ${index + 1}`;
  });
  const totalDataRows = Math.max(0, allRows.length - 1);
  const slicedRows = allRows.slice(1, 1 + maxRows).map((row) =>
    Array.from({ length: columns }, (_, index) => row[index] ?? ""),
  );

  return {
    columns,
    headers,
    rows: slicedRows,
    totalDataRows,
    truncatedRows: totalDataRows > maxRows,
  };
}

function detectDelimiter(raw: string, preferTab: boolean): string {
  if (preferTab) return "\t";
  const firstLineEnd = raw.indexOf("\n");
  const sample = (firstLineEnd >= 0 ? raw.slice(0, firstLineEnd) : raw).slice(0, 4096);
  const tabCount = countUnquotedChar(sample, "\t");
  const commaCount = countUnquotedChar(sample, ",");
  const semicolonCount = countUnquotedChar(sample, ";");
  if (tabCount > commaCount && tabCount >= semicolonCount && tabCount > 0) return "\t";
  if (commaCount === 0 && semicolonCount > 0) return ";";
  return ",";
}

function countUnquotedChar(line: string, target: string): number {
  let inQuotes = false;
  let count = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === target) {
      count += 1;
    }
  }
  return count;
}

function parseDelimitedRows(input: string, delimiter: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      row.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += ch;
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function PreviewCsvTable({
  content,
  emptyLabel,
  fileName,
  summaryFormatter,
  truncatedFormatter,
}: {
  content: string;
  emptyLabel: string;
  fileName?: string;
  summaryFormatter: (rows: number, cols: number) => string;
  truncatedFormatter: (limit: number, total: number) => string;
}) {
  const parsed = useMemo(
    () => parseCsvTableContent(content, fileName, MAX_RENDERED_CSV_ROWS),
    [content, fileName],
  );

  if (parsed.columns === 0) {
    return <div className="icedr-preview-csv-empty">{emptyLabel}</div>;
  }

  return (
    <div className="icedr-preview-csv-shell">
      <div className="icedr-preview-csv-meta">
        <span>{summaryFormatter(parsed.totalDataRows, parsed.columns)}</span>
        {parsed.truncatedRows ? (
          <span className="icedr-preview-csv-truncated">
            {truncatedFormatter(MAX_RENDERED_CSV_ROWS, parsed.totalDataRows)}
          </span>
        ) : null}
      </div>
      <div className="icedr-preview-csv-scroll">
        <table className="icedr-preview-csv-table">
          <thead>
            <tr>
              <th className="icedr-preview-csv-index" scope="col">#</th>
              {parsed.headers.map((header, index) => (
                <th key={`${index}-${header}`} scope="col" title={header}>
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {parsed.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                <td className="icedr-preview-csv-index">{rowIndex + 1}</td>
                {row.map((value, colIndex) => {
                  const trimmed = value.trim();
                  const isNumeric = trimmed.length > 0 && numericCellPattern.test(trimmed);
                  return (
                    <td
                      className={isNumeric ? "icedr-preview-csv-num" : undefined}
                      key={colIndex}
                      title={value.length > 48 ? value : undefined}
                    >
                      {value}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
