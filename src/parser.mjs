const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
const ARABIC_DIGITS = '0123456789';

/**
 * Convert Thai numerals (๐-๙) to Arabic numerals (0-9).
 */
export function thaiDigitsToArabic(text) {
  if (text == null) return '';
  return String(text).replace(/[๐-๙]/g, (ch) => {
    const idx = THAI_DIGITS.indexOf(ch);
    return idx >= 0 ? ARABIC_DIGITS[idx] : ch;
  });
}

/**
 * Convert Arabic numerals (0-9) to Thai numerals (๐-๙).
 */
export function arabicToThaiDigits(text) {
  if (text == null) return '';
  return String(text).replace(/[0-9]/g, (ch) => THAI_DIGITS[Number(ch)]);
}

/**
 * Normalize a Thai 13-digit juristic person registration ID.
 * - Converts Thai digits to Arabic digits.
 * - Strips spaces, hyphens, dashes, underscores, and leading Excel quote.
 * - Optionally pads 12-digit numeric values with a leading "0"
 *   (common when Excel strips the leading zero from Thai juristic IDs).
 */
export function normalizeJuristicId(raw, { padLeadingZero = true } = {}) {
  const original = raw == null ? '' : String(raw).trim();
  if (!original) {
    return { valid: false, normalized: '', original, reason: 'EMPTY' };
  }

  const cleaned = thaiDigitsToArabic(original)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/^'+/, '')
    .replace(/[\s\-–—\u2010-\u2015\u2212_.,]/g, '');

  if (/^\d{13}$/.test(cleaned)) {
    return { valid: true, normalized: cleaned, original, padded: false, reason: null };
  }

  if (padLeadingZero && /^\d{12}$/.test(cleaned)) {
    return {
      valid: true,
      normalized: `0${cleaned}`,
      original,
      padded: true,
      reason: null,
    };
  }

  return {
    valid: false,
    normalized: cleaned,
    original,
    padded: false,
    reason: `Expected 13 digits, got "${cleaned}" (${cleaned.length} chars)`,
  };
}

/**
 * Detect whether the current browser response/page is a Cloudflare security / anti-bot challenge.
 * Strictly used to pause execution and hand control to the human user in the visible browser window.
 */
export function isCloudflareChallenge({ status = 200, title = '', bodyText = '', url = '' } = {}) {
  const t = String(title || '');
  const b = String(bodyText || '');
  const u = String(url || '');

  if (/__cf_chl_/i.test(u)) {
    return { blocked: true, reason: 'Cloudflare challenge query parameter detected in URL' };
  }
  if (/just a moment|attention required|security verification/i.test(t)) {
    return { blocked: true, reason: `Cloudflare challenge page title: "${t}"` };
  }
  if (
    /performing security verification/i.test(b) ||
    /verify you are human/i.test(b) ||
    /this website uses a security service to protect against malicious bots/i.test(b) ||
    (/cloudflare/i.test(b) && /ray id:/i.test(b))
  ) {
    return { blocked: true, reason: 'Cloudflare security verification text detected on page' };
  }
  if ((status === 403 || status === 503) && /cloudflare|cf-ray|challenge/i.test(`${t} ${b}`)) {
    return { blocked: true, reason: `HTTP ${status} Cloudflare protection page` };
  }

  return { blocked: false, reason: null };
}

/**
 * Parse the summary banner from https://ratchakitcha.soc.go.th/search-result
 * Example:
 *   ผลการค้นหาข้อมูล “๐๑๐๕๕๔๖๐๘๓๘๗๔” แสดงข้อมูล ๑ - ๑ จาก “๑” รายการ
 */
export function parseSearchSummary(bodyText) {
  const normalized = thaiDigitsToArabic(bodyText || '');

  const queryMatch = normalized.match(/ผลการค้นหาข้อมูล\s*[“"']?([^\s”"'\n]+)[”"']?/);
  const queryNormalized = queryMatch ? queryMatch[1].trim() : null;

  const totalMatch = normalized.match(/จาก\s*[“"']?([\d,]+)[”"']?\s*รายการ/);
  if (totalMatch) {
    const total = Number(totalMatch[1].replace(/,/g, ''));
    return {
      parsed: true,
      queryNormalized,
      totalMatches: Number.isFinite(total) ? total : 0,
    };
  }

  if (/ไม่พบข้อมูล|ไม่พบรายการ|พบ\s*0\s*รายการ|แสดงข้อมูล\s*0\s*-\s*0/.test(normalized)) {
    return {
      parsed: true,
      queryNormalized,
      totalMatches: 0,
    };
  }

  return {
    parsed: false,
    queryNormalized,
    totalMatches: null,
  };
}

/**
 * Extract Thai publication date and volume/part/page reference from a result card's text.
 */
export function extractDateAndRef(cardText) {
  const raw = String(cardText || '').replace(/\s+/g, ' ').trim();
  const arabic = thaiDigitsToArabic(raw);

  const dateMatch = arabic.match(/(\d{1,2}\s+(?:ม\.ค\.|ก\.พ\.|มี\.ค\.|เม\.ย\.|พ\.ค\.|มิ\.ย\.|ก\.ค\.|ส\.ค\.|ก\.ย\.|ต\.ค\.|พ\.ย\.|ธ\.ค\.|[ก-ฮ]{3,12})\s+\d{4})/);
  const refMatch = arabic.match(/(เล่ม\s*\d+\s*ตอน[^\n·|]*?หน้า\s*\d+)/);

  return {
    date: dateMatch ? dateMatch[1].trim() : '',
    ref: refMatch ? refMatch[1].replace(/\s+/g, ' ').trim() : '',
  };
}

const ACTIVE_PATTERNS = [
  { label: 'คำสั่งพิทักษ์ทรัพย์เด็ดขาด', regex: /พิทักษ์ทรัพย์เด็ดขาด/ },
  { label: 'คำสั่งพิทักษ์ทรัพย์ชั่วคราว', regex: /พิทักษ์ทรัพย์ชั่วคราว/ },
  { label: 'คำพิพากษาให้ล้มละลาย', regex: /คำพิพากษา.*ล้มละลาย|พิพากษาให้.*ล้มละลาย/ },
  { label: 'ฟื้นฟูกิจการ', regex: /ฟื้นฟูกิจการ/ },
  { label: 'ประนอมหนี้', regex: /ประนอมหนี้/ },
  { label: 'นัดประชุมเจ้าหนี้', regex: /ประชุมเจ้าหนี้/ },
  { label: 'แบ่งทรัพย์สิน', regex: /แบ่งทรัพย์สิน/ },
  { label: 'ประกาศเจ้าพนักงานพิทักษ์ทรัพย์', regex: /เจ้าพนักงานพิทักษ์ทรัพย์/ },
];

const CLEARED_PATTERNS = [
  { label: 'ปลดจากล้มละลาย', regex: /ปลด.{0,20}ล้มละลาย/ },
  { label: 'ยกเลิกการล้มละลาย', regex: /ยกเลิก.{0,10}ล้มละลาย/ },
  { label: 'ยกเลิก/ถอนคำสั่งพิทักษ์ทรัพย์', regex: /(?:ยกเลิก|ถอน)คำสั่งพิทักษ์ทรัพย์/ },
  { label: 'จำหน่ายคดี/ยกฟ้อง', regex: /จำหน่ายคดี|ยกฟ้อง/ },
];

/**
 * Classify search result announcements into bankruptcy status flags and category labels.
 */
export function classifyBankruptcyResults(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return {
      bankruptcyFlag: 'NO',
      categories: [],
    };
  }

  const activeSet = new Set();
  const clearedSet = new Set();

  for (const item of items) {
    const title = String(item?.title || '');
    let matchedCleared = false;

    for (const p of CLEARED_PATTERNS) {
      if (p.regex.test(title)) {
        clearedSet.add(p.label);
        matchedCleared = true;
      }
    }

    for (const p of ACTIVE_PATTERNS) {
      if (p.regex.test(title)) {
        // Avoid labeling a pure discharge/cancellation notice under generic receivership
        if (matchedCleared && p.label === 'ประกาศเจ้าพนักงานพิทักษ์ทรัพย์') {
          continue;
        }
        activeSet.add(p.label);
      }
    }
  }

  const categories = [...activeSet, ...clearedSet];

  if (activeSet.size > 0) {
    return { bankruptcyFlag: 'YES', categories };
  }
  if (clearedSet.size > 0) {
    return { bankruptcyFlag: 'CLEARED', categories };
  }
  return { bankruptcyFlag: 'OTHER_NOTICE', categories: ['ประกาศอื่นในหมวดพิทักษ์ทรัพย์/ล้มละลาย'] };
}
