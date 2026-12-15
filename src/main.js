import './style.css';
import { $, LS, SV, dec, esc, thumb, showToast } from './utils.js';
import {
  initLyrics,
  fetchLyrics,
  adjustLyricsOffset,
  resetLyricsOffset
} from './lyrics.js';
import {
  getCur,
  getSec,
  setQueue,
  setOnTrackHistory,
  setStage,
  toggleVideoMode,
  applyRate,
  setTempo,
  setSemi,
  resetTp,
  setEqBand,
  setPreset,
  setSleep,
  updSleep,
  dlAudio,
  loadTrack,
  closeNow,
  togglePlay,
  next,
  prev,
  toggleShuf,
  toggleRep,
  seek,
  ui
} from './audio.js';

let isLight = false;
let accent = localStorage.getItem('airrfyx_accent') || 'emerald';
let spotifyGlass = localStorage.getItem('airrfyx_spotify_glass') === '1';
let tab = 'home';
let ip = null;
let hist = LS('airrfyx_history', []);
let liked = LS('airrfyx_liked', []);
let user = localStorage.getItem('airrfyx_username') || 'Airrfyx';
let libTab = 'liked';
let results = [];
let npt = '';
let lq = { mode: 'search', q: '', channelId: '', channelName: '' };

function applyThemePrefs() {
  document.body.dataset.accent = accent;
  document.body.classList.toggle('spotify-glass', spotifyGlass);
  document.body.classList.toggle('light', isLight);

  if ($('tlbl')) $('tlbl').textContent = isLight ? 'Light' : 'Dark';
  if ($('setModeLbl')) $('setModeLbl').textContent = isLight ? 'Light' : 'Dark';

  document.querySelectorAll('.theme-c').forEach((b) => {
    b.classList.toggle('on', b.dataset.accent === accent);
  });

  const spBtn = $('spGlassBtn');
  if (spBtn) {
    spBtn.textContent = spotifyGlass ? 'Aktif' : 'Aktifkan';
    spBtn.classList.toggle('on', spotifyGlass);
  }
}

function setAccent(nextAccent) {
  accent = nextAccent || 'emerald';
  localStorage.setItem('airrfyx_accent', accent);
  applyThemePrefs();
  showToast('Warna UI diperbarui');
}

function toggleSpotifyGlass() {
  spotifyGlass = !spotifyGlass;
  localStorage.setItem('airrfyx_spotify_glass', spotifyGlass ? '1' : '0');
  applyThemePrefs();
  showToast(spotifyGlass ? 'Spotify Liquid Glass aktif' : 'Mode kaca standar aktif');
}

function openSettings() {
  applyThemePrefs();
  $('setModal')?.classList.add('open');
}

function closeSettings() {
  $('setModal')?.classList.remove('open');
}

async function api(p) {
  const r = await fetch('/api/youtube?' + new URLSearchParams(p));
  const d = await r.json();
  if (!r.ok) throw Error(d.error || `HTTP ${r.status}`);
  return d;
}

function dsec(v) {
  if (!v) return 0;
  const d = v.durationSec > 0 ? v.durationSec : v.duration ?? v.contentDetails?.duration;
  if (typeof d === 'number') return Math.round(d) || 0;
  if (typeof d !== 'string') return 0;
  const m = d.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (m) return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
  const p = d.split(':').map(Number);
  return p.some(isNaN) ? 0 : p.reduce((a, b) => a * 60 + b, 0);
}

const sitem = (v) => ({
  kind: v.kind || 'video',
  id: v.id || v.videoId,
  title: dec(v.title),
  channel: dec(v.channel || 'YouTube'),
  channelId: v.channelId || (v.kind === 'channel' ? v.id || '' : ''),
  durationSec: dsec(v),
  thumbnail: v.thumbnail
});

const img = (t, c = '') =>
  `<img class="${c}" src="${esc(t.thumbnail || thumb(t.id))}" alt="" loading="lazy" decoding="async">`;

const row = (t, i, s, lbl, sub, rd) =>
  `<div class="tile item row bt" data-l="${s}" data-i="${i}"><div class="row col">${img(t, 'th' + (rd ? ' rd' : ''))}<div class="col"><p class="tr b s12">${esc(dec(t.title))}</p><p class="tr sub s11">${sub}</p></div></div><span class="pill fx">${lbl}</span></div>`;

function renderLib() {
  const L = libTab === 'liked' ? liked : hist;
  $('likedSub').textContent = `${liked.length} lagu tersimpan`;
  $('libCnt').textContent = `${L.length} lagu`;
  $('rwrap').classList.toggle('hide', !hist.length);
  $('hempty').classList.toggle('hide', hist.length > 0);
  if (hist.length) {
    $('rec').innerHTML = hist
      .slice(0, 8)
      .map((t, i) => `<div class="tile card sm" data-l="rec" data-i="${i}">${img(t)}<h3 class="tr">${esc(dec(t.title))}</h3></div>`)
      .join('');
  }
  $('lib').innerHTML = L.length
    ? L.map((t, i) => row(t, i, 'lib', 'Putar', esc(dec(t.channel)))).join('')
    : `<p class="sub s12 emp">${libTab === 'liked' ? 'Ketuk ikon hati pada lagu untuk menyimpannya di sini.' : 'Belum ada riwayat lagu yang diputar.'}</p>`;
}

function renderSearch(items, append) {
  results = append ? [...results, ...items] : items;
  $('cats').classList.toggle('hide', results.length > 0);
  $('res').innerHTML = results
    .map((t, i) => {
      const c = t.kind === 'channel';
      return row(t, i, 'res', c ? 'Buka' : 'Putar', c ? 'Artis / Channel' : `Lagu • ${esc(dec(t.channel))}`, c);
    })
    .join('');
  moreBtn();
}

const moreBtn = () => $('more').classList.toggle('hide', !npt);

async function runSearch(q, token = '', append = false) {
  lq = { mode: 'search', q, channelId: '', channelName: '' };
  const b = $('sbtn');
  const m = $('more');
  const s = $('sst');
  b.disabled = m.disabled = true;
  s.classList.remove('hide');
  s.textContent = 'Mencari di katalog...';
  if (!append) {
    npt = '';
    moreBtn();
  }
  try {
    const p = { q };
    if (token) p.pageToken = token;
    const d = await api(p);
    npt = d.nextPageToken || '';
    renderSearch((d.items || []).map(sitem).filter((v) => v.id), append);
    s.textContent = results.length ? `Hasil teratas (${results.length})` : 'Tidak ada hasil ditemukan.';
  } catch (e) {
    s.textContent = `Gagal mencari (${e.message})`;
    if (!append) renderSearch([], false);
  } finally {
    b.disabled = m.disabled = false;
  }
}

async function loadChannel(id, name, token = '', append = false) {
  const n = dec(name || 'Channel');
  lq = { mode: 'channel', q: '', channelId: id, channelName: n };
  switchTab('search', true);
  $('cban').classList.remove('hide');
  $('cbt').textContent = n;
  const s = $('sst');
  s.classList.remove('hide');
  s.textContent = `Memuat ${n}...`;
  if (!append) {
    npt = '';
    moreBtn();
    $('res').innerHTML = '';
  }
  try {
    const p = { channelId: id };
    if (token) p.pageToken = token;
    const d = await api(p);
    npt = d.nextPageToken || '';
    renderSearch(
      (d.items || [])
        .map((v) => ({
          kind: 'video',
          id: v.id || v.videoId,
          title: dec(v.title),
          channel: dec(v.channel || n),
          channelId: v.channelId || id,
          durationSec: dsec(v),
          thumbnail: v.thumbnail
        }))
        .filter((v) => v.id),
      append
    );
    s.textContent = results.length ? `${results.length} lagu` : `Tidak ada lagu di ${n}.`;
  } catch (e) {
    s.textContent = `Gagal memuat channel (${e.message})`;
  }
}

function clearChannel() {
  ['cban', 'sst'].forEach((i) => $(i).classList.add('hide'));
  $('res').innerHTML = '';
  $('cats').classList.remove('hide');
  results = [];
  npt = '';
  moreBtn();
}

function openChannel() {
  const cur = getCur();
  if (!cur) return;
  if (cur.channelId) loadChannel(cur.channelId, cur.channel);
  else if (cur.channel) {
    switchTab('search', true);
    $('q').value = cur.channel;
    runSearch(cur.channel);
  }
}

function loadMore() {
  if (!npt) return;
  if (lq.mode === 'channel' && lq.channelId) loadChannel(lq.channelId, lq.channelName, npt, true);
  else if (lq.mode === 'search' && lq.q) runSearch(lq.q, npt, true);
}

function quickSearch(q) {
  $('q').value = q;
  runSearch(q);
}

$('sf').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('q').value.trim();
  if (!q) {
    clearChannel();
    return;
  }
  $('cban').classList.add('hide');
  const m = q.match(/(?:youtu\.be\/|(?:music\.)?youtube(?:-nocookie)?\.com\/(?:watch\?v=|shorts\/|embed\/))([\w-]{11})/);
  if (m) {
    $('sst').classList.add('hide');
    npt = '';
    moreBtn();
    setQueue([]);
    playTrack({ id: m[1], title: `Track (${m[1]})`, channel: 'Direct Link', channelId: '' }, 'Tautan Langsung');
    return;
  }
  runSearch(q);
});

function likeIcons() {
  const cur = getCur();
  const on = cur && liked.some((t) => t.id === cur.id);
  ['mheart', 'fheart'].forEach((i) => {
    const e = $(i);
    if (!e) return;
    e.setAttribute('fill', on ? '#38bdf8' : 'none');
    e.setAttribute('stroke', on ? '#38bdf8' : 'currentColor');
  });
}

function toggleLike() {
  const cur = getCur();
  if (!cur) return;
  if (liked.some((t) => t.id === cur.id)) {
    liked = liked.filter((t) => t.id !== cur.id);
    showToast('Dihapus dari Lagu Disukai');
  } else {
    liked = [cur, ...liked];
    showToast('Ditambahkan ke Lagu Disukai');
  }
  SV('airrfyx_liked', liked);
  likeIcons();
  renderLib();
}

function addHist(t) {
  hist = [t, ...hist.filter((x) => x.id !== t.id)].slice(0, 15);
  SV('airrfyx_history', hist);
  renderLib();
}

setOnTrackHistory((t) => {
  addHist(t);
  likeIcons();
});

function playTrack(t, label) {
  loadTrack(t, label, likeIcons);
}

function setLibTab(t) {
  libTab = t;
  document.querySelectorAll('[data-lt]').forEach((b) => b.classList.toggle('on', b.dataset.lt === t));
  $('likedBan').classList.toggle('hide', t !== 'liked');
  renderLib();
}

function playLiked() {
  if (!liked.length) {
    showToast('Belum ada lagu yang disukai');
    return;
  }
  const q = liked.slice();
  setQueue(q);
  playTrack(q[0], 'Lagu yang Disukai');
}

const openFull = () => {
  if (getCur()) $('sheet').classList.add('open');
};
const closeFull = () => $('sheet').classList.remove('open');

function openMenu() {
  if (!getCur()) return;
  $('mm').classList.add('open');
  applyRate();
  updSleep();
}
function closeMenu() {
  $('mm').classList.remove('open');
}
function toggleSec(id, btn) {
  $('sec-' + id).classList.toggle('hide');
  btn.classList.toggle('o');
}

function copyLink() {
  const cur = getCur();
  if (!cur) return;
  const u = `https://youtu.be/${cur.id}`;
  const ok = () => showToast('Tautan disalin');
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(u).then(ok).catch(() => showToast(u));
  else showToast(u);
}

function openYT() {
  const cur = getCur();
  if (cur) window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(cur.id)}`, '_blank', 'noopener');
}

function renderProfile() {
  user = (user || 'Airrfyx').trim() || 'Airrfyx';
  const h = new Date().getHours();
  const g = h >= 4 && h < 11 ? 'Pagi' : h >= 11 && h < 15 ? 'Siang' : h >= 15 && h < 19 ? 'Sore' : 'Malam';
  $('greet').textContent = `Selamat ${g}, ${user}`;
  $('uname').textContent = user;
  $('ini').textContent = user[0].toUpperCase();
  $('libOwner').textContent = user;
}

function openName() {
  const i = $('nameIn');
  i.value = user;
  $('modal').classList.add('open');
  setTimeout(() => {
    i.focus();
    i.select();
  }, 80);
}
const closeName = () => $('modal').classList.remove('open');

$('nf').addEventListener('submit', (e) => {
  e.preventDefault();
  const n = $('nameIn').value.trim();
  if (!n) return;
  user = n.slice(0, 24);
  localStorage.setItem('airrfyx_username', user);
  renderProfile();
  closeName();
  showToast(`Nama diubah menjadi ${user}`);
});

function toggleTheme() {
  isLight = !isLight;
  applyThemePrefs();
}

if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  ip = e;
});
async function installApp() {
  if (!ip) {
    showToast('Buka menu browser lalu pilih Tambahkan ke Layar Utama');
    return;
  }
  ip.prompt();
  const { outcome } = await ip.userChoice;
  if (outcome === 'accepted') showToast('Airrfyx terpasang');
  ip = null;
}

const dockEl = $('dock');
const lensEl = $('lens');
const dis = [...document.querySelectorAll('.di')];
let press = false;
let sx = 0;
let lx = 4;
let px = null;
let raf = 0;
let M = [];

const setX = (x) => lensEl.style.setProperty('--x', x + 'px');
function toBtn(b) {
  if (!b) return;
  lx = b.offsetLeft;
  lensEl.style.width = b.offsetWidth + 'px';
  setX(lx);
}
function under(cx) {
  let c = null;
  let md = 1e9;
  M.forEach((m) => {
    const d = Math.abs(cx - m.c);
    const n = d < m.w * 0.45;
    m.b.classList.toggle('u', n);
    m.b.classList.toggle('on', n);
    if (d < md) {
      md = d;
      c = m.b;
    }
  });
  return c;
}

dockEl.addEventListener('pointerdown', (e) => {
  M = dis.map((b) => ({ b, c: b.offsetLeft + b.offsetWidth / 2, w: b.offsetWidth }));
  press = true;
  sx = e.clientX;
  dockEl.setPointerCapture(e.pointerId);
  lensEl.classList.remove('sl');
  lensEl.classList.add('p');
});

dockEl.addEventListener('pointermove', (e) => {
  if (!press) return;
  if (Math.abs(e.clientX - sx) > 3) lensEl.classList.add('sl');
  px = e.clientX;
  if (!raf) {
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!press || px == null) return;
      const r = dockEl.getBoundingClientRect();
      const w = lensEl.offsetWidth || 100;
      lx = Math.max(4, Math.min(r.width - w - 4, px - r.left - w / 2));
      setX(lx);
      under(lx + w / 2);
    });
  }
});

function release(e) {
  if (!press) return;
  press = false;
  px = null;
  cancelAnimationFrame(raf);
  raf = 0;
  const r = dockEl.getBoundingClientRect();
  const b = under(typeof e.clientX === 'number' ? e.clientX - r.left : lx + lensEl.offsetWidth / 2);
  lensEl.classList.remove('p', 'sl');
  dis.forEach((x) => x.classList.remove('u'));
  b ? switchTab(b.dataset.tab, true) : toBtn($('nav-' + tab));
}

dockEl.addEventListener('pointerup', release);
dockEl.addEventListener('pointercancel', release);
dis.forEach((b) =>
  b.addEventListener('click', (e) => {
    if (e.detail === 0) switchTab(b.dataset.tab);
  })
);

function switchTab(t, snap = false) {
  toBtn($('nav-' + t));
  dis.forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  if (t === tab && !snap) return;
  $('v-' + tab).classList.remove('on');
  $('v-' + t).classList.add('on');
  tab = t;
  if (t === 'search') setTimeout(() => $('q')?.focus(), 100);
}

addEventListener('load', () => toBtn($('nav-home')));
addEventListener('resize', () => toBtn($('nav-' + tab)));

document.addEventListener('click', (e) => {
  const T = e.target;
  const k = T.closest('[data-cat]');
  if (k) {
    if (tab !== 'search') switchTab('search', true);
    quickSearch(k.dataset.cat);
    return;
  }
  const lt = T.closest('[data-lt]');
  if (lt) {
    setLibTab(lt.dataset.lt);
    return;
  }
  const t = T.closest('[data-l]');
  if (!t) return;
  const i = +t.dataset.i;
  const s = t.dataset.l;
  if (s === 'rec') {
    const q = hist.slice(0, 8);
    setQueue(q);
    playTrack(q[i], 'Baru Saja Diputar');
  } else if (s === 'res') {
    const it = results[i];
    if (!it) return;
    if (it.kind === 'channel') loadChannel(it.id, it.title);
    else {
      setQueue(results.filter((x) => x.kind !== 'channel'));
      playTrack(it, 'Hasil Pencarian');
    }
  } else if (s === 'lib') {
    const q = (libTab === 'liked' ? liked : hist).slice();
    setQueue(q);
    playTrack(q[i], libTab === 'liked' ? 'Lagu yang Disukai' : 'Riwayat Putar');
  }
});

$('lyOffMinus')?.addEventListener('click', () => {
  const cur = getCur();
  if (!cur) return;
  const next = adjustLyricsOffset(-0.5, cur.id, getSec());
  showToast(`Offset lirik: ${next > 0 ? `+${next.toFixed(1)}` : next.toFixed(1)}s`);
});

$('lyOffPlus')?.addEventListener('click', () => {
  const cur = getCur();
  if (!cur) return;
  const next = adjustLyricsOffset(0.5, cur.id, getSec());
  showToast(`Offset lirik: ${next > 0 ? `+${next.toFixed(1)}` : next.toFixed(1)}s`);
});

$('lyOffReset')?.addEventListener('click', () => {
  const cur = getCur();
  if (!cur) return;
  resetLyricsOffset(cur.id, getSec());
  showToast('Offset lirik direset ke 0.0s');
});

function hideSplash() {
  const sp = $('splash');
  if (!sp || sp.classList.contains('done')) return;
  sp.classList.add('done');
  setTimeout(() => sp.remove(), 600);
}

Object.assign(window, {
  openName,
  closeName,
  openSettings,
  closeSettings,
  setAccent,
  toggleSpotifyGlass,
  installApp,
  toggleTheme,
  switchTab,
  clearChannel,
  loadMore,
  playLiked,
  openFull,
  closeFull,
  closeNow,
  toggleLike,
  togglePlay,
  setStage,
  toggleVideoMode,
  fetchLyrics: () => fetchLyrics(getCur(), getCur, getSec),
  openChannel,
  openMenu,
  closeMenu,
  toggleShuf,
  prev,
  next,
  toggleRep,
  toggleSec,
  setTempo,
  setSemi,
  resetTp,
  setPreset,
  setEqBand,
  setSleep,
  copyLink,
  openYT,
  dlAudio
});

initLyrics(seek);
applyThemePrefs();
applyRate();
renderProfile();
ui();
renderLib();
requestAnimationFrame(() => toBtn($('nav-home')));

setTimeout(hideSplash, 2200);
window.addEventListener('load', () => setTimeout(hideSplash, 900));
