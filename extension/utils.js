const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
const ARABIC_DIGITS = '0123456789';

export function thaiDigitsToArabic(text) {
  if (text == null) return '';
  return String(text).replace(/[๐-๙]/g, (ch) => {
    const idx = THAI_DIGITS.indexOf(ch);
    return idx >= 0 ? ARABIC_DIGITS[idx] : ch;
  });
}

/**
 * Normalize Unicode dashes and invisible characters before parsing IDs.
 */
function sanitizeRawText(text) {
  return thaiDigitsToArabic(text)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-');
}

/**
 * Normalize a single candidate string into a searchable ID (13 digits, preserving
 * standard hyphen format like 5-4808-90001-42-9 if the input had hyphens).
 */
function normalizeCandidate(candidate) {
  const trimmed = String(candidate || '')
    .trim()
    .replace(/^["']+/, '')
    .replace(/["']+$/, '')
    .trim();

  if (!trimmed) return null;

  const hasDash = trimmed.includes('-');
  const digits = trimmed.replace(/[\s\-_]/g, '');

  if (/^\d{13}$/.test(digits)) {
    const value = hasDash ? trimmed.replace(/\s+/g, '') : digits;
    return { key: digits, value };
  }

  if (!hasDash && /^\d{12}$/.test(digits)) {
    const padded = `0${digits}`;
    return { key: padded, value: padded };
  }

  return null;
}

/**
 * Parse a plain CSV / newline / comma-separated list of 13-digit IDs.
 * Supports:
 * - Thai or Arabic digits (e.g. 0105546083874, ๐๑๐๕๕๔๖๐๘๓๘๗๔)
 * - Dashed Thai/Arabic formats (e.g. ๕-๔๘๐๘-๙๐๐๐๑-๔๒-๙, 5-4808-90001-42-9)
 * - 12-digit numbers missing leading zero from Excel
 * - Text lines containing embedded 13-digit IDs
 * Works with or without a header row.
 */
export function parsePlainIdList(rawText) {
  const clean = sanitizeRawText(rawText || '');
  const lines = clean.split(/\r?\n/);
  const seenKeys = new Set();
  const ids = [];

  const pushUnique = (parsed) => {
    if (!parsed) return;
    if (!seenKeys.has(parsed.key)) {
      seenKeys.add(parsed.key);
      ids.push(parsed.value);
    }
  };

  for (const line of lines) {
    const trimmedLine = line.trim();
    if (!trimmedLine) continue;

    const cells = trimmedLine.split(/[,;\t]+/);
    for (const cell of cells) {
      const direct = normalizeCandidate(cell);
      if (direct) {
        pushUnique(direct);
        continue;
      }

      // Fallback: extract embedded 13-digit IDs (with optional dashes/spaces) from surrounding text
      const embeddedMatches = cell.matchAll(/(?<!\d)(\d(?:[\s-]*\d){12})(?!\d)/g);
      for (const m of embeddedMatches) {
        pushUnique(normalizeCandidate(m[1]));
      }
    }
  }

  return ids;
}

export function escapeCsvCell(val) {
  const str = val == null ? '' : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildSimpleCsv(results) {
  const header = ['เลขนิติบุคคล', 'ผลตรวจ', 'ชื่อประกาศ', 'ลิงก์'];
  const rows = [header.join(',')];

  for (const r of results) {
    rows.push(
      [
        escapeCsvCell(r.id),
        escapeCsvCell(r.result),
        escapeCsvCell(r.title || ''),
        escapeCsvCell(r.pdfUrl || ''),
      ].join(',')
    );
  }

  return `\uFEFF${rows.join('\r\n')}\r\n`;
}
