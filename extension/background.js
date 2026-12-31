const BASE_URL = 'https://ratchakitcha.soc.go.th/';
const STATE_KEY = 'rkjCheckerState';

let loopRunning = false;

const DEFAULT_STATE = {
  status: 'idle', // idle | running | paused_cloudflare | paused_user | done
  message: 'พร้อมใช้งาน: เปิดเว็บ ratchakitcha.soc.go.th แล้วใส่ไฟล์ CSV',
  tabId: null,
  ids: [],
  currentIndex: 0,
  delayMs: 3500,
  results: [], // [{ id, result: 'พบ'|'ไม่พบ'|'ผิดพลาด', title, pdfUrl }]
};

async function getState() {
  const data = await chrome.storage.local.get(STATE_KEY);
  return { ...DEFAULT_STATE, ...(data[STATE_KEY] || {}) };
}

async function setState(patch) {
  const current = await getState();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ [STATE_KEY]: next });
  return next;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

chrome.action.onClicked.addListener(async (tab) => {
  if (tab?.windowId && chrome.sidePanel?.open) {
    await chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  }
});

/**
 * Find the active tab on ratchakitcha.soc.go.th (prefer current active tab).
 */
async function findRatchakitchaTab(preferredTabId = null) {
  if (preferredTabId) {
    try {
      const tab = await chrome.tabs.get(preferredTabId);
      if (tab && tab.url && tab.url.startsWith(BASE_URL)) {
        return tab;
      }
    } catch {
      // Tab closed
    }
  }

  const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeRkj = activeTabs.find((t) => t.url && t.url.startsWith(BASE_URL));
  if (activeRkj) return activeRkj;

  const allRkj = await chrome.tabs.query({ url: 'https://ratchakitcha.soc.go.th/*' });
  return allRkj[0] || null;
}

/**
 * Injected function: inspect current page for Cloudflare challenge or submit a search query.
 * Strictly targets Ratchakitcha's real search form (never WordPress header ?s= search).
 */
async function injectedSubmitQuery(juristicId) {
  const title = document.title || '';
  const bodyText = document.body?.innerText || '';
  const url = location.href;
  const pathname = location.pathname;

  const isCf =
    /__cf_chl_/i.test(url) ||
    /just a moment|attention required|security verification/i.test(title) ||
    /performing security verification|verify you are human|protect against malicious bots/i.test(
      bodyText
    ) ||
    (/cloudflare/i.test(bodyText) && /ray id:/i.test(bodyText));

  if (isCf) {
    return { ok: false, cloudflare: true };
  }

  // If accidentally on WordPress ?s= search page or another subpage, ask background to go to homepage
  if (location.search.includes('s=') && !pathname.includes('/search-result')) {
    return { ok: false, needHomepage: true };
  }

  // Case 1: Already on /search-result
  if (pathname.includes('/search-result')) {
    const inputs = Array.from(document.querySelectorAll('input'));
    const input = inputs.find((el) => {
      if (el.closest('header, nav, footer, [role="contentinfo"]')) return false;
      if (el.name === 's') return false;
      const ph = el.getAttribute('placeholder') || '';
      return ph.includes('กรอกข้อมูล');
    });

    if (!input) {
      return { ok: false, needHomepage: true };
    }

    // Ensure "ค้นหาเนื้อความ" is selected
    const form = input.closest('form') || document;
    const selects = Array.from(form.querySelectorAll('select'));
    for (const sel of selects) {
      const opt = Array.from(sel.options).find((o) =>
        (o.textContent || '').includes('ค้นหาเนื้อความ')
      );
      if (opt && sel.value !== opt.value) {
        sel.value = opt.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    // Ensure bankruptcy checkbox is checked
    const checkboxes = Array.from(form.querySelectorAll('input[type="checkbox"]'));
    for (const cb of checkboxes) {
      const labelText =
        cb.closest('label')?.textContent ||
        cb.parentElement?.textContent ||
        document.querySelector(`label[for="${cb.id}"]`)?.textContent ||
        '';
      if (labelText.includes('พิทักษ์ทรัพย์') && labelText.includes('ล้มละลาย')) {
        if (!cb.checked) {
          cb.click();
        }
        break;
      }
    }

    input.focus();
    input.value = juristicId;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));

    // Find top search submit button (same form, outside filter tabpanel, not a query chip)
    const buttons = Array.from(form.querySelectorAll('button, input[type="submit"]')).filter(
      (b) => {
        if (b.closest('header, nav, footer, [role="tabpanel"]')) return false;
        const txt = (b.textContent || b.value || '').trim();
        // Exclude active-query chip buttons (which contain Thai/Arabic digits)
        if (/^[0-9๐-๙\-]+$/.test(txt)) return false;
        return true;
      }
    );

    const searchBtn =
      buttons.find((b) => {
        const txt = (b.textContent || b.value || '').trim();
        return txt === 'ค้นหา' || b.type === 'submit' || Boolean(b.querySelector('i, svg'));
      }) || buttons[0];

    if (!searchBtn) {
      return { ok: false, error: 'ไม่พบปุ่มค้นหาในหน้า /search-result' };
    }

    searchBtn.click();
    return { ok: true, mode: 'search-result' };
  }

  // Case 2: Homepage (/)
  const closePopup = document.querySelector('a.close-popup');
  if (closePopup && closePopup.offsetParent !== null) {
    closePopup.click();
    await new Promise((r) => setTimeout(r, 200));
  }

  // Strictly match the [role="tab"] element itself (NOT its parent <li>)
  const roleTabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const targetTab =
    roleTabs.find((el) => (el.textContent || '').includes('พิทักษ์ทรัพย์/ล้มละลาย')) ||
    Array.from(document.querySelectorAll('button, a')).find((el) => {
      if (el.closest('header, nav, footer')) return false;
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      return t.includes('พิทักษ์ทรัพย์/ล้มละลาย') && t.length < 80;
    });

  if (!targetTab) {
    return { ok: false, needHomepage: true };
  }

  targetTab.scrollIntoView({ block: 'center' });
  targetTab.click();
  await new Promise((r) => setTimeout(r, 300));

  // Find the input strictly inside the bankruptcy tabpanel (never header WordPress ?s= box)
  const tabId = targetTab.id;
  const controlledId = targetTab.getAttribute('aria-controls');
  let panel =
    (controlledId && document.getElementById(controlledId)) ||
    (tabId && document.querySelector(`[role="tabpanel"][aria-labelledby="${tabId}"]`)) ||
    Array.from(document.querySelectorAll('[role="tabpanel"]')).find(
      (p) => p.offsetParent !== null && (p.innerText || '').includes('ประเภท ง')
    );

  const searchRoot = panel || document;
  const targetInput = Array.from(searchRoot.querySelectorAll('input')).find((el) => {
    if (el.closest('header, nav, footer')) return false;
    if (el.name === 's') return false;
    const ph = el.getAttribute('placeholder') || '';
    return ph.includes('เลขทะเบียนนิติบุคคล') || ph.includes('เลขประจำตัวประชาชน');
  });

  if (!targetInput) {
    return { ok: false, error: 'ไม่พบช่องกรอกเลขในแท็บพิทักษ์ทรัพย์/ล้มละลาย' };
  }

  targetInput.focus();
  targetInput.value = juristicId;
  targetInput.dispatchEvent(new Event('input', { bubbles: true }));
  targetInput.dispatchEvent(new Event('change', { bubbles: true }));

  const panelForm = targetInput.closest('form') || panel;
  const panelButtons = panelForm
    ? Array.from(panelForm.querySelectorAll('button, input[type="submit"]'))
    : [];
  const submitBtn =
    panelButtons.find((b) => (b.textContent || b.value || '').includes('ค้นหา')) ||
    panelButtons[0];

  if (!submitBtn) {
    return { ok: false, error: 'ไม่พบปุ่มค้นหาในแท็บพิทักษ์ทรัพย์/ล้มละลาย' };
  }

  submitBtn.click();
  return { ok: true, mode: 'homepage' };
}

/**
 * Injected function: read search result state and extract first matching notice.
 */
function injectedReadResult(juristicId) {
  const thaiDigits = '๐๑๒๓๔๕๖๗๘๙';
  const toArabic = (s) =>
    String(s || '').replace(/[๐-๙]/g, (c) => {
      const i = thaiDigits.indexOf(c);
      return i >= 0 ? String(i) : c;
    });

  const title = document.title || '';
  const bodyText = document.body?.innerText || '';
  const url = location.href;

  const isCf =
    /__cf_chl_/i.test(url) ||
    /just a moment|attention required|security verification/i.test(title) ||
    /performing security verification|verify you are human|protect against malicious bots/i.test(
      bodyText
    ) ||
    (/cloudflare/i.test(bodyText) && /ray id:/i.test(bodyText));

  if (isCf) {
    return { ready: false, cloudflare: true };
  }

  if (!url.includes('/search-result')) {
    return { ready: false, cloudflare: false };
  }

  const arabicBody = toArabic(bodyText);
  const queryMatch = arabicBody.match(/ผลการค้นหาข้อมูล\s*[“"']?([^\s”"'\n]+)[”"']?/);
  const displayedQuery = queryMatch ? queryMatch[1].trim() : '';

  const totalMatch = arabicBody.match(/จาก\s*[“"']?([\d,]+)[”"']?\s*รายการ/);
  const noDataMatch = /ไม่พบข้อมูล|ไม่พบรายการ|แสดงข้อมูล\s*0\s*-\s*0/.test(arabicBody);

  const digitsOnly = (s) => toArabic(s || '').replace(/\D/g, '');
  const targetDigits = digitsOnly(juristicId);
  const displayedDigits = digitsOnly(displayedQuery);

  // Confirm DOM has updated to this specific ID (works with or without hyphens/Thai digits)
  if (!displayedDigits || !displayedDigits.includes(targetDigits)) {
    const input = document.querySelector('input[placeholder*="กรอกข้อมูล"]');
    const inputDigits = digitsOnly(input?.value || '');
    if (!(noDataMatch && inputDigits === targetDigits)) {
      return { ready: false, cloudflare: false };
    }
  }

  const totalMatches = totalMatch
    ? Number(totalMatch[1].replace(/,/g, ''))
    : noDataMatch
      ? 0
      : null;

  if (totalMatches === null) {
    return { ready: false, cloudflare: false };
  }

  const pdfLinks = Array.from(document.querySelectorAll('a[href*="/documents/"][href$=".pdf"]'));
  let firstTitle = '';
  let firstPdfUrl = '';

  for (const link of pdfLinks) {
    const text = (link.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text || text === 'ดูรายละเอียด' || text.includes('คัดลอกชื่อเรื่อง')) continue;
    if (link.closest('header, nav, footer, [role="contentinfo"]')) continue;
    firstTitle = text;
    firstPdfUrl = link.href;
    break;
  }

  const found = totalMatches > 0 || Boolean(firstPdfUrl);

  return {
    ready: true,
    cloudflare: false,
    found,
    totalMatches,
    title: firstTitle,
    pdfUrl: firstPdfUrl,
  };
}

async function execInTab(tabId, func, args = []) {
  const res = await chrome.scripting.executeScript({
    target: { tabId },
    func,
    args,
  });
  return res?.[0]?.result;
}

async function runQueueLoop() {
  if (loopRunning) return;
  loopRunning = true;

  try {
    while (true) {
      const state = await getState();
      if (state.status !== 'running') break;

      if (state.currentIndex >= state.ids.length) {
        await setState({
          status: 'done',
          message: `เช็คครบทั้งหมด ${state.ids.length} รายการแล้ว`,
        });
        break;
      }

      const tab = await findRatchakitchaTab(state.tabId);
      if (!tab) {
        await setState({
          status: 'paused_user',
          message: 'ไม่พบแท็บ ratchakitcha.soc.go.th กรุณาเปิดเว็บก่อนแล้วกด "ทำต่อ"',
        });
        break;
      }

      const id = state.ids[state.currentIndex];
      await setState({
        tabId: tab.id,
        message: `กำลังเช็ค [${state.currentIndex + 1}/${state.ids.length}]: ${id}`,
      });

      let submitRes;
      try {
        submitRes = await execInTab(tab.id, injectedSubmitQuery, [id]);
      } catch (err) {
        await setState({
          status: 'paused_user',
          message: `ไม่สามารถสั่งแท็บได้ (${err.message}) กรุณาเช็คหน้าเว็บแล้วกด "ทำต่อ"`,
        });
        break;
      }

      if (submitRes?.cloudflare) {
        await setState({
          status: 'paused_cloudflare',
          message: 'พบหน้าตรวจสอบ Cloudflare กรุณากดยืนยันในหน้าเว็บให้ผ่าน แล้วกด "ทำต่อ"',
        });
        break;
      }

      if (submitRes?.needHomepage) {
        await chrome.tabs.update(tab.id, { url: BASE_URL });
        await sleep(2500);
        continue;
      }

      if (!submitRes?.ok) {
        const nextResults = [
          ...state.results,
          { id, result: 'ผิดพลาด', title: submitRes?.error || 'ส่งคำค้นไม่สำเร็จ', pdfUrl: '' },
        ];
        await setState({
          results: nextResults,
          currentIndex: state.currentIndex + 1,
        });
        await sleep(state.delayMs);
        continue;
      }

      // Wait for navigation / result update
      const deadline = Date.now() + 18000;
      let parsed = null;
      let hitCf = false;

      await sleep(1200);

      while (Date.now() < deadline) {
        const latestState = await getState();
        if (latestState.status !== 'running') {
          break;
        }

        try {
          const readRes = await execInTab(tab.id, injectedReadResult, [id]);
          if (readRes?.cloudflare) {
            hitCf = true;
            break;
          }
          if (readRes?.ready) {
            parsed = readRes;
            break;
          }
        } catch {
          // Tab may still be navigating
        }

        await sleep(600);
      }

      const checkAfter = await getState();
      if (checkAfter.status !== 'running') break;

      if (hitCf) {
        await setState({
          status: 'paused_cloudflare',
          message: 'พบหน้าตรวจสอบ Cloudflare ระหว่างค้นหา กรุณากดยืนยันในหน้าเว็บแล้วกด "ทำต่อ"',
        });
        break;
      }

      const nextResults = [...checkAfter.results];
      if (parsed) {
        nextResults.push({
          id,
          result: parsed.found ? 'พบ' : 'ไม่พบ',
          title: parsed.title || '',
          pdfUrl: parsed.pdfUrl || '',
        });
      } else {
        nextResults.push({
          id,
          result: 'ผิดพลาด',
          title: 'หมดเวลารอผลลัพธ์จากหน้าเว็บ',
          pdfUrl: '',
        });
      }

      const nextIndex = checkAfter.currentIndex + 1;
      const done = nextIndex >= checkAfter.ids.length;

      await setState({
        results: nextResults,
        currentIndex: nextIndex,
        status: done ? 'done' : 'running',
        message: done
          ? `เช็คครบทั้งหมด ${checkAfter.ids.length} รายการแล้ว`
          : `เช็คแล้ว ${nextIndex}/${checkAfter.ids.length} รอหน่วงเวลาก่อนเช็ครายการถัดไป...`,
      });

      if (done) break;

      const jitter = Math.floor(Math.random() * 1200);
      await sleep(checkAfter.delayMs + jitter);
    }
  } finally {
    loopRunning = false;
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg.type === 'OPEN_SITE') {
      const existing = await findRatchakitchaTab();
      if (existing) {
        await chrome.tabs.update(existing.id, { active: true });
        if (existing.windowId) {
          await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
        }
        sendResponse({ ok: true, tabId: existing.id });
      } else {
        const created = await chrome.tabs.create({ url: BASE_URL });
        sendResponse({ ok: true, tabId: created.id });
      }
      return;
    }

    if (msg.type === 'CHECK_SITE_TAB') {
      const existing = await findRatchakitchaTab();
      sendResponse({ open: Boolean(existing), tabId: existing?.id || null });
      return;
    }

    if (msg.type === 'START') {
      const tab = await findRatchakitchaTab();
      if (!tab) {
        await setState({
          status: 'idle',
          message: 'กรุณาเปิดหน้า https://ratchakitcha.soc.go.th/ ในแท็บก่อนกดเริ่มเช็ค',
        });
        sendResponse({ ok: false });
        return;
      }

      await setState({
        status: 'running',
        tabId: tab.id,
        ids: msg.ids,
        currentIndex: 0,
        delayMs: Math.max(1500, Number(msg.delayMs) || 3500),
        results: [],
        message: `เริ่มเช็ค ${msg.ids.length} รายการ...`,
      });
      runQueueLoop();
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'RESUME') {
      const state = await getState();
      if (state.ids.length === 0 || state.currentIndex >= state.ids.length) {
        sendResponse({ ok: false });
        return;
      }
      await setState({
        status: 'running',
        message: `ทำต่อจากรายการที่ ${state.currentIndex + 1}/${state.ids.length}...`,
      });
      runQueueLoop();
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'PAUSE') {
      await setState({
        status: 'paused_user',
        message: 'หยุดชั่วคราวแล้ว (กด "ทำต่อ" เมื่อพร้อม)',
      });
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'RESET') {
      await setState({ ...DEFAULT_STATE });
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false });
  })();

  return true;
});
