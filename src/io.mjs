import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { normalizeJuristicId } from './parser.mjs';

const KNOWN_ID_COLUMN_PATTERNS = [
  /^เลขทะเบียนนิติบุคคล$/i,
  /^เลขนิติบุคคล$/i,
  /^เลขประจำตัวผู้เสียภาษี/i,
  /^juristic[_\s-]?id$/i,
  /^tax[_\s-]?id$/i,
  /^reg(?:istration)?[_\s-]?(?:no|id|num)$/i,
  /^company[_\s-]?id$/i,
  /นิติบุคคล/i,
  /ผู้เสียภาษี/i,
  /^id$/i,
];

/**
 * Auto-detect the column containing Thai 13-digit juristic person IDs.
 */
export function detectIdColumn(headers, rows) {
  for (const pattern of KNOWN_ID_COLUMN_PATTERNS) {
    const match = headers.find((h) => pattern.test(String(h).trim()));
    if (match) return match;
  }

  const sampleRows = rows.slice(0, 30);
  let bestCol = null;
  let bestScore = 0;

  for (const col of headers) {
    let score = 0;
    for (const row of sampleRows) {
      const res = normalizeJuristicId(row[col]);
      if (res.valid) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestCol = col;
    }
  }

  return bestCol || headers[0] || null;
}

/**
 * Check if a raw CSV/TXT file is a plain list of IDs without a header row
 * (e.g. first non-empty token is already a 12-13 digit juristic ID).
 */
function parseHeaderlessCsvIfApplicable(csvText) {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return null;

  const firstTokens = lines[0].split(/[,;\t]+/).map((s) => s.trim()).filter(Boolean);
  const firstIsId = firstTokens.length > 0 && firstTokens.every((tok) => normalizeJuristicId(tok).valid);
  if (!firstIsId) return null;

  const rows = [];
  for (const line of lines) {
    const tokens = line.split(/[,;\t]+/).map((s) => s.trim()).filter(Boolean);
    for (const tok of tokens) {
      rows.push({ เลขนิติบุคคล: tok });
    }
  }

  return {
    sheetName: 'CSV',
    headers: ['เลขนิติบุคคล'],
    idColumn: 'เลขนิติบุคคล',
    rows,
  };
}

/**
 * Read input CSV/TXT or Excel (.xlsx/.xls) file into row objects.
 * Supports both plain headerless lists of IDs and tabular files with headers.
 */
export function readInputTable(inputPath, { sheetName = null, columnName = null } = {}) {
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input file not found: ${inputPath}`);
  }

  const ext = path.extname(inputPath).toLowerCase();
  let workbook;

  if (ext === '.csv' || ext === '.txt') {
    const csvText = fs.readFileSync(inputPath, 'utf8').replace(/^\uFEFF/, '');
    if (!columnName) {
      const plain = parseHeaderlessCsvIfApplicable(csvText);
      if (plain) return plain;
    }
    workbook = XLSX.read(csvText, { type: 'string', raw: true });
  } else {
    workbook = XLSX.readFile(inputPath, { raw: false, codepage: 65001 });
  }

  const selectedSheetName = sheetName || workbook.SheetNames[0];
  if (!selectedSheetName || !workbook.Sheets[selectedSheetName]) {
    throw new Error(
      `Sheet "${selectedSheetName}" not found. Available sheets: ${workbook.SheetNames.join(', ')}`
    );
  }

  const sheet = workbook.Sheets[selectedSheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, {
    defval: '',
    raw: false,
  });

  if (rows.length === 0) {
    throw new Error(`Input file "${inputPath}" (sheet: ${selectedSheetName}) contains no data rows.`);
  }

  const headers = Object.keys(rows[0]);
  let idColumn = columnName;

  if (idColumn) {
    if (!headers.includes(idColumn)) {
      throw new Error(`Column "${idColumn}" not found. Available columns: ${headers.join(', ')}`);
    }
  } else {
    idColumn = detectIdColumn(headers, rows);
  }

  if (!idColumn) {
    throw new Error('Unable to detect juristic ID column. Please pass --column <name>.');
  }

  return {
    sheetName: selectedSheetName,
    headers,
    idColumn,
    rows,
  };
}

export const SIMPLE_OUTPUT_COLUMNS = ['เลขนิติบุคคล', 'ผลตรวจ', 'ชื่อประกาศ', 'ลิงก์'];

/**
 * Build simple 4-column output rows: เลขนิติบุคคล, ผลตรวจ (พบ/ไม่พบ/ผิดพลาด), ชื่อประกาศ, ลิงก์
 */
export function buildEnrichedRows(rows, idColumn, resultsById) {
  return rows.map((row) => {
    const norm = normalizeJuristicId(row[idColumn]);

    if (!norm.valid) {
      return {
        เลขนิติบุคคล: norm.original || norm.normalized,
        ผลตรวจ: 'เลขไม่ถูกต้อง',
        ชื่อประกาศ: '',
        ลิงก์: '',
      };
    }

    const res = resultsById[norm.normalized];
    if (!res) {
      return {
        เลขนิติบุคคล: norm.normalized,
        ผลตรวจ: 'ยังไม่ตรวจ',
        ชื่อประกาศ: '',
        ลิงก์: '',
      };
    }

    const resultLabel =
      res.status === 'FOUND' ? 'พบ' : res.status === 'NOT_FOUND' ? 'ไม่พบ' : 'ผิดพลาด';

    return {
      เลขนิติบุคคล: norm.normalized,
      ผลตรวจ: resultLabel,
      ชื่อประกาศ: res.latestTitle || res.error || '',
      ลิงก์: res.latestPdfUrl || '',
    };
  });
}

function escapeCsvCell(val) {
  const str = val == null ? '' : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Write output rows to .csv (UTF-8 BOM for Thai Excel) or .xlsx.
 */
export function writeOutputTable(outputPath, enrichedRows) {
  const dir = path.dirname(outputPath);
  fs.mkdirSync(dir, { recursive: true });

  const ext = path.extname(outputPath).toLowerCase();

  if (ext === '.csv') {
    const headers = enrichedRows.length > 0 ? Object.keys(enrichedRows[0]) : SIMPLE_OUTPUT_COLUMNS;
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...enrichedRows.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(',')),
    ];
    fs.writeFileSync(outputPath, `\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
    return outputPath;
  }

  const worksheet = XLSX.utils.json_to_sheet(enrichedRows);

  if (enrichedRows.length > 0) {
    const headers = Object.keys(enrichedRows[0]);
    worksheet['!cols'] = headers.map((h) => {
      let maxLen = h.length;
      for (const row of enrichedRows.slice(0, 100)) {
        const len = String(row[h] ?? '').length;
        if (len > maxLen) maxLen = len;
      }
      return { wch: Math.min(Math.max(maxLen + 2, 14), 60) };
    });
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Results');
  XLSX.writeFile(workbook, outputPath);
  return outputPath;
}
