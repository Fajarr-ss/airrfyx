import { $, esc, fmt } from './utils.js';

const LRC_API = 'https://lrclib.net/api';
const OFFSET_STORAGE_KEY = 'airrfyx_lrc_offsets_v1';

let lrcCache = {};
let lrcOffsets = loadOffsets();
let lines = [];
let activeIdx = -1;
let hi = -1;
let lyLock = 0;
let lastLyTrackId = null;

function loadOffsets() {
  try {
    const raw = localStorage.getItem(OFFSET_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveOffsets() {
  try {
    localStorage.setItem(OFFSET_STORAGE_KEY, JSON.stringify(lrcOffsets));
  } catch {}
}

function getTrackOffset(trackId) {
  if (!trackId) return 0;
  const val = Number(lrcOffsets[trackId]);
  return Number.isFinite(val) ? Math.max(-15, Math.min(15, val)) : 0;
}

function setTrackOffset(trackId, nextOffset) {
  if (!trackId) return 0;
  const clamped = Math.max(-15, Math.min(15, Number(nextOffset.toFixed(1))));
  if (Math.abs(clamped) < 0.05) {
    delete lrcOffsets[trackId];
  } else {
    lrcOffsets[trackId] = clamped;
  }
  saveOffsets();
  return clamped;
}

function formatOffsetLabel(offsetSec) {
  if (Math.abs(offsetSec) < 0.05) return '0.0s';
  const sign = offsetSec > 0 ? '+' : '';
  return `${sign}${offsetSec.toFixed(1)}s`;
}

function renderOffsetBadge(trackId) {
  const box = $('#lyOffsetControls');
  if (!box) return;

  if (!trackId) {
    box.classList.add('hide');
    return;
  }

  box.classList.remove('hide');
  const off = getTrackOffset(trackId);
  const label = $('#lyOffsetVal');
  if (label) {
    label.textContent = formatOffsetLabel(off);
  }
}

export function adjustLyricsOffset(deltaSec, trackId, currentSec = 0) {
  const id = trackId || lastLyTrackId;
  if (!id) return 0;

  const prevOff = getTrackOffset(id);
  const nextOff = setTrackOffset(id, prevOff + deltaSec);
  renderOffsetBadge(id);

  // Jika offset diturunkan (geser mundur), reset hi agar baris bisa mundur mengikuti offset baru
  if (nextOff < prevOff) {
    hi = -1;
  }

  if (lines.length) {
    lySync(currentSec);
  }
  return nextOff;
}

export function resetLyricsOffset(trackId, currentSec = 0) {
  const id = trackId || lastLyTrackId;
  if (!id) return 0;

  setTrackOffset(id, 0);
  hi = -1;
  renderOffsetBadge(id);

  if (lines.length) {
    lySync(currentSec);
  }
  return 0;
}

export function parseLRC(lrc) {
  const out = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!tags.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (!text) continue;
    for (const m of tags) {
      const min = +m[1];
      const sec = +m[2];
      const frac = m[3] ? +m[3].padEnd(3, '0') / 1000 : 0;
      out.push({ time: min * 60 + sec + frac, text });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

export function lyMeta(t) {
  let title = (t.title || '')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(official\s*(music\s*)?video|audio|lyrics?|lirik|mv|visualizer|hd|4k|prod\.?\s*by\s*\S+|feat\.?\s*.*|ft\.?\s*.*)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let artist = (t.channel || '')
    .replace(/\s*-\s*topic$/i, '')
    .replace(/\b(official|music|records|vevo|channel)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const dash = title.match(/^(.+?)\s*[-–—]\s*(.+)$/);
  if (dash && !artist) {
    artist = dash[1].trim();
    title = dash[2].trim();
  }
  return { title: title || t.title || '', artist };
}

export async function fetchLyrics(t, getCurrentSec = () => 0) {
  const box = $('#lyBody');
  const trackId = t?.id || null;
  lastLyTrackId = trackId;
  renderOffsetBadge(trackId);

  if (!t) {
    box.innerHTML = '<div class="ly-msg">Belum ada lagu yang diputar</div>';
    return;
  }

  const key = t.id || `${t.title}|${t.channel}`;
  lines = [];
  activeIdx = -1;
  hi = -1;
  box.innerHTML = '<div class="ly-msg">Mencari lirik...</div>';

  if (lrcCache[key]) {
    renderLyrics(lrcCache[key], getCurrentSec());
    return;
  }

  const { title, artist } = lyMeta(t);
  let data = null;

  try {
    const q = new URLSearchParams({ track_name: title });
    if (artist) q.set('artist_name', artist);
    if (t.duration > 0) q.set('duration', Math.round(t.duration));
    const r = await fetch(`${LRC_API}/get?${q}`);
    if (r.ok) data = await r.json();
  } catch {}

  if (!data || (!data.syncedLyrics && !data.plainLyrics)) {
    try {
      const r = await fetch(`${LRC_API}/search?q=${encodeURIComponent(`${title} ${artist}`.trim())}`);
      if (r.ok) {
        const arr = await r.json();
        if (Array.isArray(arr) && arr.length) {
          data = arr.find((x) => x.syncedLyrics) || arr.find((x) => x.plainLyrics) || arr[0];
        }
      }
    } catch {}
  }

  if (lastLyTrackId !== trackId) return;

  if (!data || (!data.syncedLyrics && !data.plainLyrics)) {
    lrcCache[key] = { type: 'none' };
    box.innerHTML = '<div class="ly-msg">Lirik tidak ditemukan untuk lagu ini</div>';
    return;
  }

  if (data.syncedLyrics) {
    const parsed = parseLRC(data.syncedLyrics);
    if (parsed.length) {
      lrcCache[key] = { type: 'synced', lines: parsed };
      renderLyrics(lrcCache[key], getCurrentSec());
      return;
    }
  }

  lrcCache[key] = { type: 'plain', text: data.plainLyrics };
  renderLyrics(lrcCache[key], getCurrentSec());
}

function renderLyrics(entry, currentSec = 0) {
  const box = $('#lyBody');
  renderOffsetBadge(lastLyTrackId);

  if (entry.type === 'none') {
    box.innerHTML = '<div class="ly-msg">Lirik tidak ditemukan untuk lagu ini</div>';
    return;
  }

  if (entry.type === 'plain') {
    lines = [];
    box.innerHTML = `<div class="ly-plain">${esc(entry.text)}</div>`;
    return;
  }

  lines = entry.lines;
  activeIdx = -1;
  hi = -1;
  box.innerHTML = `<div class="ly-list">${lines
    .map(
      (l, i) =>
        `<div class="ly-line" data-i="${i}" data-t="${l.time}"><span class="ly-t">${fmt(l.time)}</span>${esc(l.text)}</div>`
    )
    .join('')}</div>`;

  lySync(currentSec);
}

export function lySync(s) {
  if (!lines.length) return;
  const off = getTrackOffset(lastLyTrackId);
  const adjustedSec = s + off + 0.35;

  let c = -1;
  for (let i = 0; i < lines.length; i++) {
    if (adjustedSec >= lines[i].time) c = i;
    else break;
  }

  const n = Math.max(hi, c);
  if (n === activeIdx) return;

  hi = Math.max(hi, n);
  activeIdx = n;

  const list = $('#lyBody .ly-list');
  if (!list) return;

  list.querySelectorAll('.ly-line.on').forEach((el) => el.classList.remove('on'));
  if (n >= 0) {
    const el = list.children[n];
    if (el) {
      el.classList.add('on');
      lyScroll(el);
    }
  }
}

export function lyScroll(el) {
  const box = $('#lyBody');
  if (!box || !el || Date.now() < lyLock) return;
  const target = el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2;
  box.scrollTo({ top: Math.max(0, target), behavior: 'auto' });
}

export function initLyricsUI(onSeek) {
  const box = $('#lyBody');
  if (!box) return;

  box.addEventListener(
    'touchstart',
    () => {
      lyLock = Date.now() + 2600;
    },
    { passive: true }
  );

  box.addEventListener(
    'wheel',
    () => {
      lyLock = Date.now() + 2600;
    },
    { passive: true }
  );

  box.addEventListener('click', (e) => {
    const line = e.target.closest('.ly-line');
    if (!line) return;
    const t = parseFloat(line.dataset.t);
    const off = getTrackOffset(lastLyTrackId);
    if (!isNaN(t) && typeof onSeek === 'function') {
      const seekTarget = Math.max(0, t - off);
      hi = parseInt(line.dataset.i, 10) || -1;
      onSeek(seekTarget);
      lyLock = 0;
      lySync(seekTarget);
    }
  });
}
