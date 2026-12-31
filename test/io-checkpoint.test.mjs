import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import XLSX from 'xlsx';
import { buildEnrichedRows, readInputTable, writeOutputTable } from '../src/io.mjs';
import { loadCheckpoint, saveCheckpoint } from '../src/checkpoint.mjs';
import { buildSimpleCsv, parsePlainIdList } from '../extension/utils.js';

test('readInputTable supports plain headerless CSV with IDs stacked line by line', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rkj-plain-'));
  try {
    const csvPath = path.join(tmpDir, 'ids.csv');
    fs.writeFileSync(csvPath, '0105546083874\n9999999999999\n', 'utf8');

    const table = readInputTable(csvPath);
    assert.equal(table.idColumn, 'เลขนิติบุคคล');
    assert.equal(table.rows.length, 2);
    assert.equal(table.rows[0]['เลขนิติบุคคล'], '0105546083874');
    assert.equal(table.rows[1]['เลขนิติบุคคล'], '9999999999999');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('readInputTable reads CSV with header and auto-detects juristic_id column', () => {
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

test('buildEnrichedRows and writeOutputTable produce clean 4-column CSV & XLSX', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rkj-xlsx-'));
  try {
    const xlsxIn = path.join(tmpDir, 'companies.xlsx');
    const ws = XLSX.utils.json_to_sheet([
      { เลขทะเบียนนิติบุคคล: '0105546083874' },
      { เลขทะเบียนนิติบุคคล: '105546083874' },
      { เลขทะเบียนนิติบุคคล: '9999999999999' },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    XLSX.writeFile(wb, xlsxIn);

    const table = readInputTable(xlsxIn);
    assert.equal(table.idColumn, 'เลขทะเบียนนิติบุคคล');

    const resultsById = {
      '0105546083874': {
        status: 'FOUND',
        latestTitle: 'ประกาศเจ้าพนักงานพิทักษ์ทรัพย์ เรื่อง คำสั่งพิทักษ์ทรัพย์เด็ดขาด',
        latestPdfUrl: 'https://ratchakitcha.soc.go.th/documents/103013.pdf',
      },
      '9999999999999': {
        status: 'NOT_FOUND',
        latestTitle: '',
        latestPdfUrl: '',
      },
    };

    const enriched = buildEnrichedRows(table.rows, table.idColumn, resultsById);
    assert.deepEqual(Object.keys(enriched[0]), ['เลขนิติบุคคล', 'ผลตรวจ', 'ชื่อประกาศ', 'ลิงก์']);
    assert.equal(enriched[0]['ผลตรวจ'], 'พบ');
    assert.equal(enriched[1]['เลขนิติบุคคล'], '0105546083874');
    assert.equal(enriched[1]['ผลตรวจ'], 'พบ');
    assert.equal(enriched[2]['ผลตรวจ'], 'ไม่พบ');

    const csvOut = path.join(tmpDir, 'out.csv');
    writeOutputTable(csvOut, enriched);
    const csvContent = fs.readFileSync(csvOut, 'utf8');
    assert.ok(csvContent.startsWith('\uFEFF'));
    assert.ok(csvContent.includes('เลขนิติบุคคล,ผลตรวจ,ชื่อประกาศ,ลิงก์'));
    assert.ok(csvContent.includes('103013.pdf'));

    const xlsxOut = path.join(tmpDir, 'out.xlsx');
    writeOutputTable(xlsxOut, enriched);
    assert.equal(fs.existsSync(xlsxOut), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('extension utils parse plain ID list including Thai dashed format and build simple CSV', () => {
  const ids = parsePlainIdList(
    '0105546083874\n๑-๕๗๙๙-๐๐๓๔๓-๕๕-๑\n๕-๔๘๐๘-๙๐๐๐๑-๔๒-๙\n5-4808-90001-42-9\n9999999999999, 0105546083874\n105546083874\nลูกหนี้ ๕–๔๘๐๘–๙๐๐๐๑–๔๒–๙\nheader_text'
  );
  assert.deepEqual(ids, ['0105546083874', '1579900343551', '5480890001429', '9999999999999']);

  const csv = buildSimpleCsv([
    {
      id: '0105546083874',
      result: 'พบ',
      title: 'ประกาศเจ้าพนักงานพิทักษ์ทรัพย์',
      pdfUrl: 'https://ratchakitcha.soc.go.th/documents/103013.pdf',
    },
    { id: '9999999999999', result: 'ไม่พบ', title: '', pdfUrl: '' },
  ]);
  assert.ok(csv.startsWith('\uFEFFเลขนิติบุคคล,ผลตรวจ,ชื่อประกาศ,ลิงก์'));
  assert.ok(csv.includes('0105546083874,พบ,ประกาศเจ้าพนักงานพิทักษ์ทรัพย์,https://ratchakitcha.soc.go.th/documents/103013.pdf'));
  assert.ok(csv.includes('9999999999999,ไม่พบ,,'));
});

test('checkpoint save and load round-trip atomically', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rkj-ckpt-'));
  try {
    const ckptPath = path.join(tmpDir, 'run.checkpoint.json');
    const initial = loadCheckpoint(ckptPath);
    assert.deepEqual(initial.results, {});

    initial.results['0105546083874'] = { status: 'FOUND' };
    saveCheckpoint(ckptPath, initial);

    const reloaded = loadCheckpoint(ckptPath);
    assert.equal(reloaded.results['0105546083874'].status, 'FOUND');
    assert.ok(reloaded.updatedAt);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
