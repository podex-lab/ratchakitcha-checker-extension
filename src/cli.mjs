#!/usr/bin/env node
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as inputStream, stdout as outputStream } from 'node:process';
import { loadCheckpoint, saveCheckpoint } from './checkpoint.mjs';
import { buildEnrichedRows, readInputTable, writeOutputTable } from './io.mjs';
import { launchHeadedBrowser, openHomepageAndReady, searchJuristicId } from './browser.mjs';
import { normalizeJuristicId } from './parser.mjs';

function printHelp() {
  console.log(`
Ratchakitcha Bankruptcy Checker (Headed Playwright + Human-in-the-Loop)

Usage:
  npm start -- --input <path-to-csv-or-xlsx> [options]

Options:
  -i, --input <path>        (Required) Input CSV / XLSX / XLS file path
  -o, --output <path>       Output file path (.xlsx or .csv). Default: <input>_checked.xlsx
  -c, --column <name>       Column name containing 13-digit juristic IDs (auto-detected if omitted)
  -s, --sheet <name>        Excel sheet name (default: first sheet)
  --delay <ms>              Minimum delay between searches in ms (default: 3500)
  --jitter <ms>             Additional random delay 0..jitter ms (default: 1500)
  --checkpoint <path>       Checkpoint JSON file for pause/resume (default: <output>.checkpoint.json)
  --profile <path>          Persistent Chrome/Edge profile directory (default: ./.browser-profile)
  --channel <chrome|msedge> Browser channel to launch (default: chrome, fallback msedge)
  --browser-path <path>     Custom Chrome/Edge executable path
  --limit <n>               Process at most N unchecked unique IDs (useful for test runs)
  --recheck-errors          Retry IDs previously marked as ERROR in checkpoint
  -h, --help                Show this help message

Example:
  npm start -- --input sample/sample-juristic-ids.csv
  npm start -- --input companies.xlsx --column "เลขทะเบียนนิติบุคคล" --output output/result.xlsx --delay 4000
`);
}

function parseArgs(argv) {
  const args = {
    input: null,
    output: null,
    column: null,
    sheet: null,
    delay: 3500,
    jitter: 1500,
    checkpoint: null,
    profile: path.resolve('.browser-profile'),
    channel: null,
    browserPath: null,
    limit: null,
    recheckErrors: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '-h':
      case '--help':
        args.help = true;
        break;
      case '-i':
      case '--input':
        args.input = argv[++i];
        break;
      case '-o':
      case '--output':
        args.output = argv[++i];
        break;
      case '-c':
      case '--column':
        args.column = argv[++i];
        break;
      case '-s':
      case '--sheet':
        args.sheet = argv[++i];
        break;
      case '--delay':
        args.delay = Math.max(500, Number(argv[++i]) || 3500);
        break;
      case '--jitter':
        args.jitter = Math.max(0, Number(argv[++i]) || 0);
        break;
      case '--checkpoint':
        args.checkpoint = argv[++i];
        break;
      case '--profile':
        args.profile = path.resolve(argv[++i]);
        break;
      case '--channel':
        args.channel = argv[++i];
        break;
      case '--browser-path':
        args.browserPath = argv[++i];
        break;
      case '--limit':
        args.limit = Math.max(1, Number(argv[++i]) || 1);
        break;
      case '--recheck-errors':
        args.recheckErrors = true;
        break;
      default:
        if (!arg.startsWith('-') && !args.input) {
          args.input = arg;
        } else {
          throw new Error(`Unknown option: ${arg}`);
        }
    }
  }

  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeDefaultOutput(inputPath) {
  const parsed = path.parse(path.resolve(inputPath));
  return path.join(parsed.dir, `${parsed.name}_checked.xlsx`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.input) {
    printHelp();
    process.exit(args.help ? 0 : 1);
  }

  const inputPath = path.resolve(args.input);
  const outputPath = path.resolve(args.output || computeDefaultOutput(inputPath));
  const checkpointPath = path.resolve(args.checkpoint || `${outputPath}.checkpoint.json`);

  console.log(`\n[1/4] กำลังอ่านไฟล์ต้นฉบับ: ${inputPath}`);
  const table = readInputTable(inputPath, {
    sheetName: args.sheet,
    columnName: args.column,
  });

  console.log(`      ชีต: ${table.sheetName} | คอลัมน์เลขนิติบุคคล: "${table.idColumn}" | ทั้งหมด ${table.rows.length} แถว`);

  const checkpoint = loadCheckpoint(checkpointPath);
  const uniqueValidIds = [];
  const seenIds = new Set();
  let invalidCount = 0;

  for (const row of table.rows) {
    const norm = normalizeJuristicId(row[table.idColumn]);
    if (!norm.valid) {
      invalidCount += 1;
      continue;
    }
    if (!seenIds.has(norm.normalized)) {
      seenIds.add(norm.normalized);
      uniqueValidIds.push(norm.normalized);
    }
  }

  const pendingIds = uniqueValidIds.filter((id) => {
    const prev = checkpoint.results[id];
    if (!prev) return true;
    if (args.recheckErrors && prev.status === 'ERROR') return true;
    return false;
  });

  const idsToRun = args.limit ? pendingIds.slice(0, args.limit) : pendingIds;

  console.log(
    `[2/4] เลขที่ถูกต้อง (ไม่ซ้ำ): ${uniqueValidIds.length} | ไม่ถูกต้อง/ว่าง: ${invalidCount} | ตรวจแล้วใน Checkpoint: ${uniqueValidIds.length - pendingIds.length} | คงเหลือรอบนี้: ${idsToRun.length}`
  );

  if (idsToRun.length === 0) {
    const enriched = buildEnrichedRows(table.rows, table.idColumn, checkpoint.results);
    writeOutputTable(outputPath, enriched);
    console.log(`\nไม่มีรายการคงเหลือ ส่งออกผลลัพธ์เรียบร้อยแล้วที่: ${outputPath}`);
    return;
  }

  const rl = readline.createInterface({ input: inputStream, output: outputStream });
  let browserContext = null;
  let stopRequested = false;

  const handleSigInt = () => {
    if (!stopRequested) {
      stopRequested = true;
      console.log('\n[INTERRUPT] กำลังหยุดอย่างปลอดภัยและบันทึก Checkpoint + ไฟล์ผลลัพธ์...');
    }
  };
  process.on('SIGINT', handleSigInt);

  try {
    console.log(`[3/4] กำลังเปิดเบราว์เซอร์จริง (Headed Mode)...`);
    const launched = await launchHeadedBrowser({
      profileDir: args.profile,
      channel: args.channel,
      executablePath: args.browserPath,
    });
    browserContext = launched.context;
    const page = launched.page;
    console.log(`      เปิดเบราว์เซอร์สำเร็จ (${launched.browserLabel}) | Profile: ${args.profile}`);

    await openHomepageAndReady(page, rl);

    console.log(`[4/4] เริ่มค้นหาทั้งหมด ${idsToRun.length} รายการ (หน่วงเวลา ${args.delay}–${args.delay + args.jitter} ms/รายการ)\n`);

    for (let i = 0; i < idsToRun.length; i += 1) {
      if (stopRequested) break;

      const id = idsToRun[i];
      const prefix = `[${i + 1}/${idsToRun.length}] ${id}`;

      try {
        const result = await searchJuristicId(page, rl, id);
        checkpoint.results[id] = result;
        saveCheckpoint(checkpointPath, checkpoint);

        if (result.status === 'FOUND') {
          console.log(
            `${prefix} -> พบ ${result.totalMatches} รายการ | Flag: ${result.bankruptcyFlag} | ${result.latestDate} | ${result.latestTitle.slice(0, 70)}`
          );
        } else {
          console.log(`${prefix} -> ไม่พบประกาศ (NOT_FOUND)`);
        }
      } catch (err) {
        checkpoint.results[id] = {
          status: 'ERROR',
          bankruptcyFlag: 'UNKNOWN',
          categories: [],
          totalMatches: '',
          latestTitle: '',
          latestDate: '',
          latestRef: '',
          latestPdfUrl: '',
          allPdfUrls: [],
          checkedAt: new Date().toISOString(),
          error: err.message || String(err),
        };
        saveCheckpoint(checkpointPath, checkpoint);
        console.error(`${prefix} -> ERROR: ${err.message}`);
      }

      if (i < idsToRun.length - 1 && !stopRequested) {
        const waitMs = args.delay + Math.floor(Math.random() * (args.jitter + 1));
        await sleep(waitMs);
      }
    }
  } finally {
    process.off('SIGINT', handleSigInt);
    const enriched = buildEnrichedRows(table.rows, table.idColumn, checkpoint.results);
    writeOutputTable(outputPath, enriched);
    saveCheckpoint(checkpointPath, checkpoint);

    const stats = enriched.reduce(
      (acc, r) => {
        acc[r.rkj_bankruptcy_flag || r.rkj_status || 'PENDING'] =
          (acc[r.rkj_bankruptcy_flag || r.rkj_status || 'PENDING'] || 0) + 1;
        return acc;
      },
      {}
    );

    console.log('\n==================== สรุปผลการทำงาน ====================');
    console.log(`ไฟล์ผลลัพธ์:   ${outputPath}`);
    console.log(`Checkpoint:   ${checkpointPath}`);
    console.log('สรุปตามสถานะ:', stats);
    console.log('========================================================\n');

    rl.close();
    if (browserContext) {
      await browserContext.close().catch(() => {});
    }
  }
}

main().catch((err) => {
  console.error(`\n[FATAL] ${err.message}`);
  process.exit(1);
});
