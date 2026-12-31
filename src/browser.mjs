import path from 'node:path';
import { chromium } from 'playwright-core';
import {
  classifyBankruptcyResults,
  extractDateAndRef,
  isCloudflareChallenge,
  parseSearchSummary,
  thaiDigitsToArabic,
} from './parser.mjs';

export const BASE_URL = 'https://ratchakitcha.soc.go.th/';
export const SEARCH_RESULT_URL = 'https://ratchakitcha.soc.go.th/search-result';

/**
 * Launch a real visible (headed) Chrome/Edge browser with a persistent profile directory.
 * Always runs in headed mode so the user can see the browser and handle any Cloudflare verification.
 */
export async function launchHeadedBrowser({ profileDir, channel = null, executablePath = null }) {
  const absProfile = path.resolve(profileDir);
  const channelsToTry = executablePath
    ? [null]
    : channel
      ? [channel]
      : ['chrome', 'msedge'];

  let lastError = null;
  for (const ch of channelsToTry) {
    try {
      const options = {
        headless: false,
        viewport: null,
        locale: 'th-TH',
        acceptDownloads: false,
      };
      if (executablePath) {
        options.executablePath = executablePath;
      } else if (ch) {
        options.channel = ch;
      }

      const context = await chromium.launchPersistentContext(absProfile, options);
      const page = context.pages()[0] || (await context.newPage());
      return { context, page, browserLabel: executablePath || ch || 'chromium' };
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `Unable to launch headed Chrome/Edge browser. Last error: ${lastError?.message || lastError}`
  );
}

/**
 * Inspect the current page for a Cloudflare anti-bot challenge.
 * If detected, pause execution and wait for the human user to verify in the browser window.
 */
export async function pauseIfCloudflare(page, rl, lastStatus = 200, contextLabel = '') {
  let statusToCheck = lastStatus;
  let pausedAtLeastOnce = false;

  while (true) {
    const url = page.url();
    const title = await page.title().catch(() => '');
    const bodyText = await page
      .locator('body')
      .innerText({ timeout: 5000 })
      .catch(() => '');

    const check = isCloudflareChallenge({
      status: statusToCheck,
      title,
      bodyText,
      url,
    });

    if (!check.blocked) {
      return { paused: pausedAtLeastOnce };
    }

    pausedAtLeastOnce = true;
    process.stdout.write('\x07'); // terminal bell
    console.log('\n============================================================');
    console.log(`[AUTO-PAUSE] พบหน้าตรวจสอบความปลอดภัย Cloudflare${contextLabel ? ` (${contextLabel})` : ''}`);
    console.log(`สาเหตุ: ${check.reason}`);
    console.log('กรุณากดยืนยันตัวตนในหน้าต่างเบราว์เซอร์ที่เปิดอยู่ให้ผ่านเรียบร้อยก่อน');
    console.log('============================================================');

    await rl.question('เมื่อหน้าเว็บ ratchakitcha.soc.go.th โหลดปกติแล้ว กด Enter เพื่อทำต่อ... ');
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    statusToCheck = 200;
  }
}

/**
 * Dismiss the announcement/mourning modal overlay on the homepage if it is visible.
 */
export async function dismissHomepagePopup(page) {
  try {
    const closeLink = page.locator('a.close-popup').first();
    if (await closeLink.isVisible({ timeout: 1500 }).catch(() => false)) {
      await closeLink.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(300);
    }
    await page.keyboard.press('Escape').catch(() => {});
  } catch {
    // Non-critical: popup may not exist
  }
}

/**
 * Open the homepage and wait for the user if Cloudflare appears.
 */
export async function openHomepageAndReady(page, rl) {
  const resp = await page.goto(BASE_URL, {
    waitUntil: 'domcontentloaded',
    timeout: 45000,
  });

  const status = resp ? resp.status() : 200;
  await pauseIfCloudflare(page, rl, status, 'เปิดหน้าแรก');
  await dismissHomepagePopup(page);
}

/**
 * Extract matching announcement items from the current /search-result page.
 */
async function extractResultsFromDom(page) {
  return await page.evaluate(() => {
    const seenUrls = new Set();
    const items = [];

    // All PDF document links under /documents/
    const pdfLinks = Array.from(document.querySelectorAll('a[href*="/documents/"][href$=".pdf"]'));

    for (const link of pdfLinks) {
      const href = link.href;
      const text = (link.textContent || '').replace(/\s+/g, ' ').trim();
      if (!href || !text) continue;
      // Skip action links ("ดูรายละเอียด" / "คัดลอกชื่อเรื่องและลิงค์") as primary title nodes
      if (text === 'ดูรายละเอียด' || text.includes('คัดลอกชื่อเรื่อง')) continue;
      // Skip links inside navigation/header/footer
      if (link.closest('header, nav, footer, [role="contentinfo"]')) continue;
      if (seenUrls.has(href)) continue;

      seenUrls.add(href);

      // Walk up a couple of ancestors to capture the metadata (date + volume/part/page)
      let container = link.parentElement;
      for (let depth = 0; depth < 4 && container; depth += 1) {
        const cText = (container.innerText || '').replace(/\s+/g, ' ');
        if (cText.includes('ดูรายละเอียด') || cText.includes('เล่ม')) {
          break;
        }
        container = container.parentElement;
      }

      items.push({
        title: text,
        pdfUrl: href,
        cardText: container ? (container.innerText || '').replace(/\s+/g, ' ').trim() : text,
      });
    }

    return items;
  });
}

/**
 * Ensure the search page reflects the newly requested juristic ID before parsing.
 */
async function waitForSearchResultUpdate(page, juristicId, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const bodyText = await page
      .locator('body')
      .innerText({ timeout: 3000 })
      .catch(() => '');

    const cf = isCloudflareChallenge({
      title: await page.title().catch(() => ''),
      bodyText,
      url: page.url(),
    });
    if (cf.blocked) {
      return { cloudflare: true, bodyText };
    }

    const summary = parseSearchSummary(bodyText);
    const matchesQuery =
      summary.queryNormalized &&
      thaiDigitsToArabic(summary.queryNormalized).includes(juristicId);

    if (summary.parsed && (matchesQuery || summary.totalMatches === 0)) {
      return { cloudflare: false, bodyText, summary };
    }

    await page.waitForTimeout(400);
  }

  const bodyText = await page
    .locator('body')
    .innerText({ timeout: 3000 })
    .catch(() => '');
  return {
    cloudflare: false,
    bodyText,
    summary: parseSearchSummary(bodyText),
  };
}

/**
 * Perform search from the homepage tab "พิทักษ์ทรัพย์/ล้มละลาย คนไร้ความสามารถ ฯลฯ".
 */
async function submitFromHomepage(page, juristicId) {
  await dismissHomepagePopup(page);

  const tab = page.getByRole('tab', { name: /พิทักษ์ทรัพย์\/ล้มละลาย/ }).first();
  await tab.scrollIntoViewIfNeeded();
  await tab.click();

  const panel = page.getByRole('tabpanel', { name: /พิทักษ์ทรัพย์\/ล้มละลาย/ }).first();
  await panel.waitFor({ state: 'visible', timeout: 10000 });

  const input = panel.getByRole('textbox').first();
  const submitBtn = panel.getByRole('button', { name: 'ค้นหา' }).first();

  await input.fill(juristicId);

  const [navResp] = await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null),
    submitBtn.click(),
  ]);

  return navResp ? navResp.status() : 200;
}

/**
 * Perform search directly on /search-result while ensuring "ค้นหาเนื้อความ"
 * and "พิทักษ์ทรัพย์/ล้มละลาย/คนไร้ความสามารถ ฯลฯ" filter remain active.
 */
async function submitFromSearchResultPage(page, juristicId) {
  const input = page.getByRole('textbox', { name: /กรอกข้อมูลที่ต้องการค้นหา/ }).first();
  await input.waitFor({ state: 'visible', timeout: 10000 });

  // Ensure search mode is "ค้นหาเนื้อความ" (full-text search so 13-digit IDs inside PDFs are matched)
  const modeSelect = page
    .locator('select')
    .filter({ hasText: 'ค้นหาเนื้อความ' })
    .first();
  if (await modeSelect.count()) {
    const selectedLabel = await modeSelect
      .evaluate((el) => el.options[el.selectedIndex]?.text?.trim() || '')
      .catch(() => '');
    if (!selectedLabel.includes('ค้นหาเนื้อความ')) {
      await modeSelect.selectOption({ label: 'ค้นหาเนื้อความ' });
    }
  }

  // Ensure category checkbox "พิทักษ์ทรัพย์/ล้มละลาย/คนไร้ความสามารถ ฯลฯ" is checked
  const bankruptcyCheckbox = page
    .getByRole('checkbox', { name: /พิทักษ์ทรัพย์\/ล้มละลาย/ })
    .first();
  if (await bankruptcyCheckbox.count()) {
    const isChecked = await bankruptcyCheckbox.isChecked().catch(() => false);
    if (!isChecked) {
      await bankruptcyCheckbox.check({ force: true }).catch(async () => {
        await bankruptcyCheckbox.click({ force: true });
      });
    }
  }

  await input.fill('');
  await input.fill(juristicId);

  // Top search submit button (first "ค้นหา" button in the search form header)
  const topSearchBtn = page.getByRole('button', { name: 'ค้นหา' }).first();

  let capturedStatus = 200;
  const onResponse = (resp) => {
    try {
      const u = resp.url();
      if (u.startsWith(BASE_URL) && (resp.status() === 403 || resp.status() === 503 || u.includes('search'))) {
        capturedStatus = resp.status();
      }
    } catch {
      // ignore
    }
  };
  page.on('response', onResponse);

  try {
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 6000 }).catch(() => null),
      topSearchBtn.click(),
    ]);
  } finally {
    page.off('response', onResponse);
  }

  return capturedStatus;
}

/**
 * Query a single 13-digit juristic person ID on ratchakitcha.soc.go.th.
 * Automatically pauses for human verification if Cloudflare appears, then retries the same ID.
 */
export async function searchJuristicId(page, rl, juristicId) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const currentUrl = page.url();
    let httpStatus = 200;

    if (currentUrl.includes('/search-result')) {
      try {
        httpStatus = await submitFromSearchResultPage(page, juristicId);
      } catch {
        // Fallback to homepage if /search-result DOM is unexpected
        await openHomepageAndReady(page, rl);
        httpStatus = await submitFromHomepage(page, juristicId);
      }
    } else {
      if (!currentUrl.startsWith(BASE_URL)) {
        await openHomepageAndReady(page, rl);
      }
      httpStatus = await submitFromHomepage(page, juristicId);
    }

    const cfCheck = await pauseIfCloudflare(page, rl, httpStatus, `ค้นหา ${juristicId}`);
    if (cfCheck.paused) {
      // User cleared Cloudflare; re-run this ID cleanly on next attempt
      continue;
    }

    const waited = await waitForSearchResultUpdate(page, juristicId);
    if (waited.cloudflare) {
      await pauseIfCloudflare(page, rl, 403, `ค้นหา ${juristicId}`);
      continue;
    }

    const rawItems = await extractResultsFromDom(page);
    const enrichedItems = rawItems.map((item) => {
      const { date, ref } = extractDateAndRef(item.cardText);
      return {
        title: item.title,
        pdfUrl: item.pdfUrl,
        date,
        ref,
      };
    });

    const totalMatches =
      waited.summary?.totalMatches != null ? waited.summary.totalMatches : enrichedItems.length;

    const classification = classifyBankruptcyResults(enrichedItems);
    const latest = enrichedItems[0] || null;

    return {
      status: totalMatches > 0 || enrichedItems.length > 0 ? 'FOUND' : 'NOT_FOUND',
      bankruptcyFlag:
        totalMatches > 0 || enrichedItems.length > 0 ? classification.bankruptcyFlag : 'NO',
      categories: classification.categories,
      totalMatches,
      latestTitle: latest?.title || '',
      latestDate: latest?.date || '',
      latestRef: latest?.ref || '',
      latestPdfUrl: latest?.pdfUrl || '',
      allPdfUrls: enrichedItems.map((i) => i.pdfUrl),
      checkedAt: new Date().toISOString(),
      error: '',
    };
  }

  throw new Error(`Exceeded retry attempts after Cloudflare pause for ${juristicId}`);
}
