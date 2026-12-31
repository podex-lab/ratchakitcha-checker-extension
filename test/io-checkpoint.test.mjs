import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import XLSX from 'xlsx';
import { buildEnrichedRows, readInputTable, writeOutputTable } from '../src/io.mjs';
import { loadCheckpoint, saveCheckpoint } from '../src/checkpoint.mjs';

test('readInputTable reads CSV and auto-detects juristic_id column', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rkj-test-'));
  try {
    const csvPath = path.join(tmpDir, 'input.csv');
    fs.writeFileSync(
      csvPath,
      'juristic_id,note\n0105546083874,Funai\n9999999999999,None\nBAD_ID,Invalid\n',
      'utf8'
    );

    const table = readInputTable(csvPath);
    assert.equal(table.idColumn, 'juristic_id');
    assert.equal(table.rows.length, 3);
    assert.equal(table.rows[0].juristic_id, '0105546083874');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('readInputTable reads XLSX, preserves leading zero, and writeOutputTable exports XLSX & CSV', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rkj-xlsx-'));
  try {
    const xlsxIn = path.join(tmpDir, 'companies.xlsx');
    const ws = XLSX.utils.json_to_sheet([
      { เลขทะเบียนนิติบุคคล: '0105546083874', หมายเหตุ: 'ทดสอบ' },
      { เลขทะเบียนนิติบุคคล: '105546083874', หมายเหตุ: 'ซ้ำแบบไม่มีเลขศูนย์นำหน้า' },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    XLSX.writeFile(wb, xlsxIn);

    const table = readInputTable(xlsxIn);
    assert.equal(table.idColumn, 'เลขทะเบียนนิติบุคคล');

    const resultsById = {
      '0105546083874': {
        status: 'FOUND',
        bankruptcyFlag: 'YES',
        categories: ['คำสั่งพิทักษ์ทรัพย์เด็ดขาด'],
        totalMatches: 1,
        latestTitle: 'ประกาศเจ้าพนักงานพิทักษ์ทรัพย์ เรื่อง คำสั่งพิทักษ์ทรัพย์เด็ดขาด',
        latestDate: '26 ม.ค. 2569',
        latestRef: 'เล่ม 143 ตอนพิเศษ 23 ง หน้า 66',
        latestPdfUrl: 'https://ratchakitcha.soc.go.th/documents/103013.pdf',
        allPdfUrls: ['https://ratchakitcha.soc.go.th/documents/103013.pdf'],
        checkedAt: '2027-01-01T00:00:00.000Z',
        error: '',
      },
    };

    const enriched = buildEnrichedRows(table.rows, table.idColumn, resultsById);
    assert.equal(enriched.length, 2);
    assert.equal(enriched[0].rkj_bankruptcy_flag, 'YES');
    // Second row (12 digits missing leading zero) should normalize to same 13-digit ID and receive same result
    assert.equal(enriched[1].rkj_juristic_id_normalized, '0105546083874');
    assert.equal(enriched[1].rkj_bankruptcy_flag, 'YES');

    const xlsxOut = path.join(tmpDir, 'out.xlsx');
    writeOutputTable(xlsxOut, enriched);
    assert.equal(fs.existsSync(xlsxOut), true);

    const csvOut = path.join(tmpDir, 'out.csv');
    writeOutputTable(csvOut, enriched);
    const csvContent = fs.readFileSync(csvOut, 'utf8');
    assert.ok(csvContent.startsWith('\uFEFF'));
    assert.ok(csvContent.includes('103013.pdf'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('checkpoint save and load round-trip atomically', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rkj-ckpt-'));
  try {
    const ckptPath = path.join(tmpDir, 'run.checkpoint.json');
    const initial = loadCheckpoint(ckptPath);
    assert.deepEqual(initial.results, {});

    initial.results['0105546083874'] = { status: 'FOUND', bankruptcyFlag: 'YES' };
    saveCheckpoint(ckptPath, initial);

    const reloaded = loadCheckpoint(ckptPath);
    assert.equal(reloaded.results['0105546083874'].status, 'FOUND');
    assert.ok(reloaded.updatedAt);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
