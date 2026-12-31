import { buildSimpleCsv, parsePlainIdList } from './utils.js';

const STATE_KEY = 'rkjCheckerState';

const csvFile = document.getElementById('csvFile');
const idInput = document.getElementById('idInput');
const delaySec = document.getElementById('delaySec');
const idCount = document.getElementById('idCount');
const btnStart = document.getElementById('btnStart');
const btnResume = document.getElementById('btnResume');
const btnPause = document.getElementById('btnPause');
const btnReset = document.getElementById('btnReset');
const btnExport = document.getElementById('btnExport');
const statusBox = document.getElementById('statusBox');
const siteAlert = document.getElementById('siteAlert');
const btnOpenSite = document.getElementById('btnOpenSite');
const inlineOpenSite = document.getElementById('inlineOpenSite');
const statDone = document.getElementById('statDone');
const statTotal = document.getElementById('statTotal');
const statFound = document.getElementById('statFound');
const statNotFound = document.getElementById('statNotFound');
const resultBody = document.getElementById('resultBody');

let latestState = null;

function updateInputCount() {
  const ids = parsePlainIdList(idInput.value);
  idCount.textContent = `${ids.length} เลข`;
  return ids;
}

csvFile.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  const ids = parsePlainIdList(text);
  idInput.value = ids.join('\n');
  updateInputCount();
});

idInput.addEventListener('input', updateInputCount);

async function refreshSiteBanner() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'CHECK_SITE_TAB' });
    siteAlert.style.display = res?.open ? 'none' : 'block';
  } catch {
    siteAlert.style.display = 'block';
  }
}

async function handleOpenSiteClick(e) {
  e.preventDefault();
  await chrome.runtime.sendMessage({ type: 'OPEN_SITE' });
  setTimeout(refreshSiteBanner, 400);
}

btnOpenSite.addEventListener('click', handleOpenSiteClick);
inlineOpenSite.addEventListener('click', handleOpenSiteClick);

btnStart.addEventListener('click', async () => {
  const ids = updateInputCount();
  if (ids.length === 0) {
    statusBox.textContent = 'ไม่พบเลข 13 หลัก กรุณาเลือกไฟล์ CSV หรือวางเลขก่อนครับ';
    return;
  }
  const delayMs = Math.max(1500, Math.round((Number(delaySec.value) || 3.5) * 1000));
  const res = await chrome.runtime.sendMessage({ type: 'START', ids, delayMs });
  if (!res?.ok) {
    refreshSiteBanner();
  }
});

btnResume.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'RESUME' });
});

btnPause.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'PAUSE' });
});

btnReset.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'RESET' });
  csvFile.value = '';
});

btnExport.addEventListener('click', () => {
  const results = latestState?.results || [];
  if (results.length === 0) return;

  const csv = buildSimpleCsv(results);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `ratchakitcha_checked_${stamp}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

function render(state) {
  latestState = state;
  const results = state.results || [];
  const total = state.ids?.length || 0;
  const foundCount = results.filter((r) => r.result === 'พบ').length;
  const notFoundCount = results.filter((r) => r.result === 'ไม่พบ').length;

  statusBox.textContent = state.message || 'พร้อมใช้งาน';
  statusBox.classList.toggle('warn', state.status === 'paused_cloudflare');

  statDone.textContent = String(results.length);
  statTotal.textContent = String(total);
  statFound.textContent = String(foundCount);
  statNotFound.textContent = String(notFoundCount);

  const isRunning = state.status === 'running';
  const isPaused = state.status === 'paused_cloudflare' || state.status === 'paused_user';

  btnStart.style.display = isRunning || isPaused ? 'none' : 'inline-block';
  btnResume.style.display = isPaused ? 'inline-block' : 'none';
  btnPause.style.display = isRunning ? 'inline-block' : 'none';
  btnExport.disabled = results.length === 0;

  resultBody.innerHTML = '';
  for (const r of results) {
    const tr = document.createElement('tr');

    const tdId = document.createElement('td');
    tdId.textContent = r.id;

    const tdRes = document.createElement('td');
    tdRes.textContent = r.result;
    tdRes.className =
      r.result === 'พบ' ? 'tag-found' : r.result === 'ไม่พบ' ? 'tag-notfound' : 'tag-err';

    const tdTitle = document.createElement('td');
    if (r.pdfUrl) {
      const link = document.createElement('a');
      link.href = r.pdfUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = r.title ? `${r.title.slice(0, 60)}...` : 'เปิด PDF';
      tdTitle.appendChild(link);
    } else {
      tdTitle.textContent = r.title || '-';
    }

    tr.appendChild(tdId);
    tr.appendChild(tdRes);
    tr.appendChild(tdTitle);
    resultBody.appendChild(tr);
  }
}

async function init() {
  const data = await chrome.storage.local.get(STATE_KEY);
  if (data[STATE_KEY]) {
    render(data[STATE_KEY]);
  }
  await refreshSiteBanner();
}

chrome.tabs?.onUpdated?.addListener(() => refreshSiteBanner());
chrome.tabs?.onRemoved?.addListener(() => refreshSiteBanner());
chrome.tabs?.onCreated?.addListener(() => refreshSiteBanner());
chrome.tabs?.onActivated?.addListener(() => refreshSiteBanner());

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STATE_KEY]?.newValue) {
    render(changes[STATE_KEY].newValue);
  }
});

init();
