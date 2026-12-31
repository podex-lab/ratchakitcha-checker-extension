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
 * Read input CSV or Excel (.xlsx/.xls) file into row objects.
 */
export function readInputTable(inputPath, { sheetName = null, columnName = null } = {}) {
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input file not found: ${inputPath}`);
  }

  const ext = path.extname(inputPath).toLowerCase();
  let workbook;

  if (ext === '.csv') {
    const csvText = fs.readFileSync(inputPath, 'utf8').replace(/^\uFEFF/, '');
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

export const RESULT_COLUMNS = [
  'rkj_juristic_id_normalized',
  'rkj_status',
  'rkj_bankruptcy_flag',
  'rkj_category_summary',
  'rkj_total_matches',
  'rkj_latest_title',
  'rkj_latest_date',
  'rkj_latest_ref',
  'rkj_latest_pdf_url',
  'rkj_all_pdf_urls',
  'rkj_checked_at',
  'rkj_error',
];

/**
 * Merge input rows with lookup results keyed by normalized 13-digit juristic ID.
 */
export function buildEnrichedRows(rows, idColumn, resultsById) {
  return rows.map((row) => {
    const norm = normalizeJuristicId(row[idColumn]);

    if (!norm.valid) {
      return {
        ...row,
        rkj_juristic_id_normalized: norm.normalized,
        rkj_status: 'INVALID_ID',
        rkj_bankruptcy_flag: 'UNKNOWN',
        rkj_category_summary: '',
        rkj_total_matches: '',
        rkj_latest_title: '',
        rkj_latest_date: '',
        rkj_latest_ref: '',
        rkj_latest_pdf_url: '',
        rkj_all_pdf_urls: '',
        rkj_checked_at: '',
        rkj_error: norm.reason || 'INVALID_ID',
      };
    }

    const res = resultsById[norm.normalized];
    if (!res) {
      return {
        ...row,
        rkj_juristic_id_normalized: norm.normalized,
        rkj_status: 'PENDING',
        rkj_bankruptcy_flag: '',
        rkj_category_summary: '',
        rkj_total_matches: '',
        rkj_latest_title: '',
        rkj_latest_date: '',
        rkj_latest_ref: '',
        rkj_latest_pdf_url: '',
        rkj_all_pdf_urls: '',
        rkj_checked_at: '',
        rkj_error: '',
      };
    }

    return {
      ...row,
      rkj_juristic_id_normalized: norm.normalized,
      rkj_status: res.status || '',
      rkj_bankruptcy_flag: res.bankruptcyFlag || '',
      rkj_category_summary: Array.isArray(res.categories) ? res.categories.join('; ') : '',
      rkj_total_matches: res.totalMatches ?? '',
      rkj_latest_title: res.latestTitle || '',
      rkj_latest_date: res.latestDate || '',
      rkj_latest_ref: res.latestRef || '',
      rkj_latest_pdf_url: res.latestPdfUrl || '',
      rkj_all_pdf_urls: Array.isArray(res.allPdfUrls) ? res.allPdfUrls.join(' | ') : '',
      rkj_checked_at: res.checkedAt || '',
      rkj_error: res.error || '',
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
 * Write enriched rows to .xlsx or .csv (with UTF-8 BOM for Thai compatibility in Windows Excel).
 */
export function writeOutputTable(outputPath, enrichedRows) {
  const dir = path.dirname(outputPath);
  fs.mkdirSync(dir, { recursive: true });

  const ext = path.extname(outputPath).toLowerCase();

  if (ext === '.csv') {
    const headers = enrichedRows.length > 0 ? Object.keys(enrichedRows[0]) : RESULT_COLUMNS;
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...enrichedRows.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(',')),
    ];
    fs.writeFileSync(outputPath, `\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
    return outputPath;
  }

  const worksheet = XLSX.utils.json_to_sheet(enrichedRows);

  // Set readable column widths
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
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Ratchakitcha_Results');
  XLSX.writeFile(workbook, outputPath);
  return outputPath;
}
