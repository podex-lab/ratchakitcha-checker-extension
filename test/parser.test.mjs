import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arabicToThaiDigits,
  classifyBankruptcyResults,
  extractDateAndRef,
  isCloudflareChallenge,
  normalizeJuristicId,
  parseSearchSummary,
  thaiDigitsToArabic,
} from '../src/parser.mjs';

test('thaiDigitsToArabic and arabicToThaiDigits round-trip correctly', () => {
  assert.equal(thaiDigitsToArabic('๐๑๐๕๕๔๖๐๘๓๘๗๔'), '0105546083874');
  assert.equal(arabicToThaiDigits('0105546083874'), '๐๑๐๕๕๔๖๐๘๓๘๗๔');
});

test('normalizeJuristicId handles standard, formatted, Thai-digit, and 12-digit Excel IDs', () => {
  assert.deepEqual(normalizeJuristicId('0105546083874'), {
    valid: true,
    normalized: '0105546083874',
    original: '0105546083874',
    padded: false,
    reason: null,
  });

  assert.equal(normalizeJuristicId('0-1055-46083-87-4').normalized, '0105546083874');
  assert.equal(normalizeJuristicId('๐๑๐๕๕๔๖๐๘๓๘๗๔').normalized, '0105546083874');

  const padded = normalizeJuristicId('105546083874');
  assert.equal(padded.valid, true);
  assert.equal(padded.normalized, '0105546083874');
  assert.equal(padded.padded, true);

  assert.equal(normalizeJuristicId('12345').valid, false);
  assert.equal(normalizeJuristicId('').valid, false);
});

test('isCloudflareChallenge detects Cloudflare challenge pages and allows normal pages', () => {
  assert.equal(
    isCloudflareChallenge({
      status: 403,
      title: 'Just a moment...',
      bodyText: 'Performing security verification. Ray ID: a72af3d698227b62 Cloudflare',
      url: 'https://ratchakitcha.soc.go.th/',
    }).blocked,
    true
  );

  assert.equal(
    isCloudflareChallenge({
      status: 200,
      title: 'ราชกิจจานุเบกษา',
      bodyText: 'ผลการค้นหาข้อมูล “๐๑๐๕๕๔๖๐๘๓๘๗๔” แสดงข้อมูล ๑ - ๑ จาก “๑” รายการ',
      url: 'https://ratchakitcha.soc.go.th/search-result',
    }).blocked,
    false
  );
});

test('parseSearchSummary parses real Ratchakitcha search result text', () => {
  const sample = `
    ผลการค้นหาข้อมูล
    “๐๑๐๕๕๔๖๐๘๓๘๗๔”
    แสดงข้อมูล ๑ - ๑ จาก
    “๑”
    รายการ
  `;
  const parsed = parseSearchSummary(sample);
  assert.equal(parsed.parsed, true);
  assert.equal(parsed.queryNormalized, '0105546083874');
  assert.equal(parsed.totalMatches, 1);

  const emptySample = 'ผลการค้นหาข้อมูล “๙๙๙๙๙๙๙๙๙๙๙๙๙” ไม่พบข้อมูล';
  const emptyParsed = parseSearchSummary(emptySample);
  assert.equal(emptyParsed.parsed, true);
  assert.equal(emptyParsed.totalMatches, 0);
});

test('extractDateAndRef parses Thai date and volume/part/page', () => {
  const card =
    'ประกาศเจ้าพนักงานพิทักษ์ทรัพย์ เรื่อง คำสั่งพิทักษ์ทรัพย์เด็ดขาด ๒๖ ม.ค. ๒๕๖๙ เล่ม ๑๔๓ ตอนพิเศษ ๒๓ ง หน้า ๖๖ ดูรายละเอียด';
  const { date, ref } = extractDateAndRef(card);
  assert.equal(date, '26 ม.ค. 2569');
  assert.equal(ref, 'เล่ม 143 ตอนพิเศษ 23 ง หน้า 66');
});

test('classifyBankruptcyResults distinguishes active, cleared, and empty cases', () => {
  const active = classifyBankruptcyResults([
    {
      title:
        'ประกาศเจ้าพนักงานพิทักษ์ทรัพย์ เรื่อง คำสั่งพิทักษ์ทรัพย์เด็ดขาด [คดีหมายเลขแดงที่ ล.๑๖๘/๒๕๖๙ บริษัทฟูไน (ไทยแลนด์) จำกัด ลูกหนี้]',
    },
  ]);
  assert.equal(active.bankruptcyFlag, 'YES');
  assert.ok(active.categories.includes('คำสั่งพิทักษ์ทรัพย์เด็ดขาด'));

  const cleared = classifyBankruptcyResults([
    {
      title: 'ประกาศเจ้าพนักงานพิทักษ์ทรัพย์ เรื่อง ปลดลูกหนี้จากล้มละลาย [บริษัทตัวอย่าง จำกัด]',
    },
  ]);
  assert.equal(cleared.bankruptcyFlag, 'CLEARED');

  const none = classifyBankruptcyResults([]);
  assert.equal(none.bankruptcyFlag, 'NO');
});
