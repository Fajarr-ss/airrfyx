import { $, dec, esc, fmt } from './utils.js';

const LRC_API = 'https://lrclib.net/api';
const OFFSET_STORAGE_KEY = 'airrfyx_lrc_offsets_v1';
const CACHE_STORAGE_KEY = 'airrfyx_lrc_cache_v2';
const CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 14;
const EMPTY_TTL_MS = 1000 * 60 * 30;

let lrcCache = loadCache();
let lrcOffsets = loadOffsets();
let lines = [];
let activeIdx = -1;
let hi = -1;
let lyLock = 0;
let lastLyTrackId = null;
let lastFetchedKey = null;
let lastSecSynced = 0;
let onSeekCb = null;
let getCurCb = () => null;
let getSecCb = () => 0;

function byId(id) {
  try {
    return typeof $ === 'function' ? $(id) : document.getElementById(id);
  } catch {
    return document.getElementById(id);
  }
}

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

function loadCache() {
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const clean = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || !v.savedAt) continue;
      const ttl = v.type === 'none' ? EMPTY_TTL_MS : CACHE_TTL_MS;
      if (now - v.savedAt <= ttl) clean[k] = v;
    }
    return clean;
  } catch {
    return {};
  }
}

function saveCache() {
  try {
    const entries = Object.entries(lrcCache);
    if (entries.length > 120) {
      entries.sort((a, b) => (b[1]?.savedAt || 0) - (a[1]?.savedAt || 0));
      lrcCache = Object.fromEntries(entries.slice(0, 120));
    }
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(lrcCache));
  } catch {}
}

function writeCacheEntry(key, entry) {
  if (!key || !entry) return;
  lrcCache[key] = { ...entry, savedAt: Date.now() };
  saveCache();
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
  const box = byId('lyOffsetControls');
  if (!box) return;

  if (!trackId) {
    box.classList.add('hide');
    return;
  }

  box.classList.remove('hide');
  const label = byId('lyOffsetVal');
  if (label) {
    label.textContent = formatOffsetLabel(getTrackOffset(trackId));
  }
}

function playLyricsLoadingAnim(box, text = 'Menyiapkan lirik...') {
  if (!box) return;
  box.classList.remove('is-ready');
  box.classList.add('is-loading');
  box.innerHTML = `
    <div class="ly-loader">
      <div class="ly-wave"><i></i><i></i><i></i><i></i></div>
      <p class="sub s12">${esc(text)}</p>
    </div>
  `;
}

function playLyricsRevealAnim(box, html, currentSec = 0) {
  if (!box) return;
  box.classList.remove('is-loading');
  box.classList.remove('is-ready');
  box.innerHTML = html;
  box.scrollTop = 0;

  // Beri jeda 1 frame agar animasi reveal Liquid Glass terlihat mulus
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      box.classList.add('is-ready');
      lySync(currentSec);
    });
  });
}

export function resetLyricHighlight() {
  activeIdx = -1;
  hi = -1;
  const box = getBodyEl();
  if (!box) return;
  box.querySelectorAll('.ly.cur').forEach((el) => el.classList.remove('cur'));
  box.scrollTo({ top: 0, behavior: 'smooth' });
}

export function adjustLyricsOffset(deltaSec, trackId, currentSec = 0) {
  const id = trackId || lastLyTrackId;
  if (!id) return 0;

  const prevOff = getTrackOffset(id);
  const nextOff = setTrackOffset(id, prevOff + deltaSec);
  renderOffsetBadge(id);

  hi = -1;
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

export function setStage(stage) {
  const isLyrics = stage === 'lyrics';
  const cov = byId('cov');
  const lyrc = byId('lyrc');
  const sc = byId('sc');
  const sl = byId('sl');

  if (cov) cov.classList.toggle('hide', isLyrics);
  if (lyrc) lyrc.classList.toggle('hide', !isLyrics);
  if (sc) sc.classList.toggle('on', !isLyrics);
  if (sl) sl.classList.toggle('on', isLyrics);

  if (isLyrics) {
    const curTrack = typeof getCurCb === 'function' ? getCurCb() : null;
    if (curTrack) {
      fetchLyrics(curTrack, getCurCb, getSecCb);
    }
  }
}

export function parseLRC(lrc) {
  const out = [];
  for (const raw of String(lrc || '').split(/\r?\n/)) {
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
  const rawTitle = dec(t && t.title ? t.title : '');
  const rawChannel = dec(t && t.channel ? t.channel : '');

  let artist = rawChannel
    .replace(/\s*-\s*topic$/i, '')
    .replace(/\b(official|music|records|vevo|channel|id|indonesia)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let title = rawTitle
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(official\s*(music\s*)?video|audio|lyrics?|lirik|mv|visualizer|hd|4k|prod\.?\s*by\s*\S+|feat\.?\s*.*|ft\.?\s*.*)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const dash = title.match(/^(.+?)\s*[-–—|]\s*(.+)$/);
  if (dash) {
    const left = dash[1].trim();
    const right = dash[2].trim();
    if (!artist || rawChannel.toLowerCase().includes('topic') || rawChannel.toLowerCase().includes('official')) {
      artist = left;
      title = right;
    } else if (title.toLowerCase().startsWith(artist.toLowerCase())) {
      title = right;
    }
  }

  return {
    title: title.trim() || rawTitle.trim() || '',
    artist: artist.trim() || ''
  };
}

function getBodyEl() {
  return byId('lyr') || byId('lyBody') || byId('lyrc');
}

function renderLyrics(entry, currentSec = 0) {
  const box = getBodyEl();
  if (!box) return;
  renderOffsetBadge(lastLyTrackId);

  if (!entry || entry.type === 'none') {
    lines = [];
    playLyricsRevealAnim(box, '<p class="sub emp">Lirik tidak ditemukan untuk lagu ini.</p>', currentSec);
    return;
  }

  if (entry.type === 'plain') {
    lines = [];
    playLyricsRevealAnim(box, `<div class="ly-plain">${esc(entry.text)}</div>`, currentSec);
    return;
  }

  lines = entry.lines;
  activeIdx = -1;
  hi = -1;

  const listHtml = `<div class="ly-list">${lines
    .map((l, i) => {
      const delay = Math.min(i * 18, 280);
      return `<div class="ly" style="--d:${delay}ms" data-i="${i}" data-t="${l.time}"><span class="ly-t">${fmt(l.time)}</span><span class="ly-txt">${esc(l.text)}</span></div>`;
    })
    .join('')}</div>`;

  playLyricsRevealAnim(box, listHtml, currentSec);
}

async function fetchJsonWithTimeout(url, timeoutMs = 6500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function pickBestCandidate(arr, targetTitle, targetArtist) {
  if (!Array.isArray(arr) || !arr.length) return null;
  const tLow = (targetTitle || '').toLowerCase();
  const aLow = (targetArtist || '').toLowerCase();

  const scored = arr
    .filter((item) => item && (item.syncedLyrics || item.plainLyrics))
    .map((item) => {
      let score = item.syncedLyrics ? 10 : 3;
      const name = String(item.trackName || item.name || '').toLowerCase();
      const art = String(item.artistName || '').toLowerCase();
      if (tLow && name.includes(tLow)) score += 6;
      if (aLow && art.includes(aLow)) score += 6;
      return { item, score };
    })
    .sort((a, b) => b.score - a.score);

  return scored.length ? scored[0].item : null;
}

export async function fetchLyrics(t, getCurFn = null, getSecFn = null) {
  if (typeof getCurFn === 'function') getCurCb = getCurFn;
  if (typeof getSecFn === 'function') getSecCb = getSecFn;

  const track = t || (typeof getCurCb === 'function' ? getCurCb() : null);
  const box = getBodyEl();
  const trackId = track && track.id ? track.id : null;
  lastLyTrackId = trackId;
  renderOffsetBadge(trackId);

  if (!box) return;
  if (!track) {
    lines = [];
    lastFetchedKey = null;
    playLyricsRevealAnim(box, '<p class="sub emp">Belum ada lagu yang diputar.</p>', 0);
    return;
  }

  const secNow = typeof getSecCb === 'function' ? Number(getSecCb()) || 0 : 0;
  const meta = lyMeta(track);
  const key = track.id || `${meta.title}|${meta.artist}`;
  lastFetchedKey = key;

  const cached = lrcCache[key];
  if (cached && cached.type !== 'none') {
    renderLyrics(cached, secNow);
    return;
  }

  lines = [];
  activeIdx = -1;
  hi = -1;
  playLyricsLoadingAnim(box, 'Menyelaraskan lirik...');

  const { title, artist } = meta;
  const dur = Number(track.durationSec || track.duration || 0);
  let data = null;

  if (title) {
    const q1 = new URLSearchParams({ track_name: title });
    if (artist) q1.set('artist_name', artist);
    if (dur > 0) q1.set('duration', Math.round(dur));
    const res1 = await fetchJsonWithTimeout(`${LRC_API}/get?${q1}`);
    if (res1 && (res1.syncedLyrics || res1.plainLyrics)) data = res1;
  }

  if (!data && title) {
    const q2 = new URLSearchParams({ track_name: title });
    if (artist) q2.set('artist_name', artist);
    const res2 = await fetchJsonWithTimeout(`${LRC_API}/get?${q2}`);
    if (res2 && (res2.syncedLyrics || res2.plainLyrics)) data = res2;
  }

  if (!data) {
    const queryMain = `${title} ${artist}`.trim() || dec(track.title || '');
    const arr1 = await fetchJsonWithTimeout(`${LRC_API}/search?q=${encodeURIComponent(queryMain)}`);
    data = pickBestCandidate(arr1, title, artist);
  }

  if (!data && title) {
    const arr2 = await fetchJsonWithTimeout(`${LRC_API}/search?q=${encodeURIComponent(title)}`);
    data = pickBestCandidate(arr2, title, artist);
  }

  if (lastLyTrackId !== trackId) return;

  if (!data || (!data.syncedLyrics && !data.plainLyrics)) {
    const entry = cached && cached.type === 'none' ? cached : { type: 'none' };
    writeCacheEntry(key, entry);
    renderLyrics(entry, secNow);
    return;
  }

  if (data.syncedLyrics) {
    const parsed = parseLRC(data.syncedLyrics);
    if (parsed.length) {
      const entry = { type: 'synced', lines: parsed };
      writeCacheEntry(key, entry);
      renderLyrics(entry, secNow);
      return;
    }
  }

  const entry = { type: 'plain', text: data.plainLyrics };
  writeCacheEntry(key, entry);
  renderLyrics(entry, secNow);
}

export function lyScroll(el) {
  const box = getBodyEl();
  if (!box || !el || Date.now() < lyLock) return;
  const target = el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2;
  box.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
}

export function lySync(s) {
  if (!lines.length) return;
  const curSec = Number(s) || 0;

  if (curSec + 0.6 < lastSecSynced) {
    hi = -1;
  }
  lastSecSynced = curSec;

  const off = getTrackOffset(lastLyTrackId);
  const adjustedSec = curSec + off + 0.35;

  let c = -1;
  for (let i = 0; i < lines.length; i++) {
    if (adjustedSec >= lines[i].time) c = i;
    else break;
  }

  const n = hi >= 0 && c < hi ? c : Math.max(hi, c);
  if (n === activeIdx) return;

  hi = n;
  activeIdx = n;

  const box = getBodyEl();
  const list = box ? box.querySelector('.ly-list') : null;
  if (!list) return;

  list.querySelectorAll('.ly.cur').forEach((el) => el.classList.remove('cur'));
  if (n >= 0) {
    const el = list.children[n];
    if (el) {
      el.classList.add('cur');
      lyScroll(el);
    }
  }
}

export function initLyrics(seekFn) {
  onSeekCb = typeof seekFn === 'function' ? seekFn : null;
  const box = getBodyEl();
  if (!box) return;

  box.addEventListener(
    'touchstart',
    () => {
      lyLock = Date.now() + 2400;
    },
    { passive: true }
  );

  box.addEventListener(
    'wheel',
    () => {
      lyLock = Date.now() + 2400;
    },
    { passive: true }
  );

  box.addEventListener('click', (e) => {
    const line = e.target.closest('.ly');
    if (!line) return;
    const t = parseFloat(line.dataset.t);
    const off = getTrackOffset(lastLyTrackId);
    if (!isNaN(t) && onSeekCb) {
      const seekTarget = Math.max(0, t - off);
      hi = -1;
      activeIdx = -1;
      onSeekCb(seekTarget);
      lyLock = 0;
      lySync(seekTarget);
    }
  });
}
