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
 * Parse a plain CSV / newline / comma-separated list of juristic person IDs.
 * Works with or without a header row.
 */
export function parsePlainIdList(rawText) {
  const clean = String(rawText || '').replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/);
  const seen = new Set();
  const ids = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Split by comma/tab/semicolon in case user has multiple columns or comma-separated IDs
    const cells = trimmed.split(/[,;\t]+/);
    for (const cell of cells) {
      const normalized = thaiDigitsToArabic(cell)
        .trim()
        .replace(/^["']+/, '')
        .replace(/["']+$/, '')
        .replace(/[\s\-–—_]/g, '');

      if (/^\d{13}$/.test(normalized)) {
        if (!seen.has(normalized)) {
          seen.add(normalized);
          ids.push(normalized);
        }
      } else if (/^\d{12}$/.test(normalized)) {
        const padded = `0${normalized}`;
        if (!seen.has(padded)) {
          seen.add(padded);
          ids.push(padded);
        }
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
