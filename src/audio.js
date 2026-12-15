import { $, LS, SV, PLAY, PAUSE, dec, fmt, showToast, setHdThumb } from './utils.js';
import { lySync, resetLyricHighlight, fetchLyrics } from './lyrics.js';

const getYt = () => $('ytp');
const embedUrl = (id) =>
  `https://www.youtube.com/embed/${encodeURIComponent(id)}?autoplay=1&controls=0&disablekb=1&fs=0&iv_load_policy=3&playsinline=1&rel=0&modestbranding=1&enablejsapi=1`;

let isPlaying = false;
let isShuf = false;
let isRep = false;
let videoMode = false;
let activeStage = 'cover'; // 'cover' | 'lyrics'
let queue = [];
let cur = null;
let wl = null;
let sec = 0;
let dur = 0;
let tickId = 0;
let lS = -1;
let lD = -1;
let userPaused = false;
let onTrackHistory = null;

export const getCur = () => cur;
export const getSec = () => sec;
export const setQueue = (q) => { queue = Array.isArray(q) ? q : []; };
export function setOnTrackHistory(fn) { onTrackHistory = fn; }

function syncStage() {
  const cov = $('cov');
  const ytw = $('ytwrap');
  const lyrc = $('lyrc');
  const onLyrics = activeStage === 'lyrics';

  lyrc?.classList.toggle('hide', !onLyrics);

  if (ytw) {
    const showVideo = !onLyrics && videoMode;
    ytw.classList.toggle('bg-yt', !showVideo);
    ytw.classList.toggle('hide', onLyrics && !cur);
  }

  if (cov) {
    cov.classList.toggle('hide', onLyrics || videoMode);
  }

  $('sc')?.classList.toggle('on', !onLyrics);
  $('sl')?.classList.toggle('on', onLyrics);

  if ($('vmlbl')) $('vmlbl').textContent = videoMode ? 'Tampilkan Sampul' : 'Tampilkan Video';
  $('vmbadge')?.classList.toggle('hide', !videoMode);
}

export function setStage(s) {
  activeStage = s === 'lyrics' ? 'lyrics' : 'cover';
  syncStage();
  if (activeStage === 'lyrics' && cur) {
    fetchLyrics(cur, getCur, getSec);
  }
}

export function toggleVideoMode() {
  videoMode = !videoMode;
  activeStage = 'cover';
  syncStage();
  if (typeof window.closeMenu === 'function') window.closeMenu();
}

function ytCmd(func, args = []) {
  const f = getYt();
  if (!f || !f.contentWindow) return;
  try {
    f.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
  } catch {}
}

/* ---------- Tempo & Nada ---------- */
let tempo = +LS('airrfyx_tempo', 1) || 1;
let semi = +LS('airrfyx_semi', 0) || 0;

export function applyRate() {
  ytCmd('setPlaybackRate', [tempo]);
  const tr = $('tempoR');
  if (!tr) return;
  tr.value = tempo;
  tr.disabled = false;
  if ($('tempoV')) $('tempoV').textContent = tempo.toFixed(2) + '×';
  if ($('semiR')) {
    $('semiR').value = semi;
    $('semiR').disabled = true;
  }
  if ($('semiV')) $('semiV').textContent = (semi > 0 ? '+' : '') + semi;
  if ($('tpn')) $('tpn').textContent = 'Mode pemutar YouTube: kontrol nada dinonaktifkan.';
  $('tpbadge')?.classList.toggle('hide', tempo === 1);
  updEqUi();
}

export function setTempo(v) {
  tempo = Math.max(0.5, Math.min(2, +v || 1));
  SV('airrfyx_tempo', tempo);
  applyRate();
}

export function setSemi(v) {
  semi = Math.max(-6, Math.min(6, Math.round(+v) || 0));
  SV('airrfyx_semi', semi);
  applyRate();
}

export function resetTp() {
  tempo = 1;
  semi = 0;
  SV('airrfyx_tempo', 1);
  SV('airrfyx_semi', 0);
  applyRate();
}

function updEqUi() {
  if ($('eqn')) $('eqn').textContent = 'Equalizer tidak tersedia pada mode pemutar YouTube.';
  $('eqbadge')?.classList.add('hide');
  $('mmb')?.classList.toggle('on', tempo !== 1 || !!sleepEnd || sleepAtEnd || videoMode);
}

export function setEqBand() { updEqUi(); }
export function setPreset() { updEqUi(); }

/* ---------- Sleep Timer ---------- */
let sleepEnd = 0;
let sleepT = 0;
let sleepTick = 0;
let sleepAtEnd = false;

function clearSleep() {
  clearTimeout(sleepT);
  clearInterval(sleepTick);
  sleepT = sleepTick = 0;
  sleepEnd = 0;
  sleepAtEnd = false;
}

export function setSleep(m) {
  clearSleep();
  if (m === 'end') {
    sleepAtEnd = true;
    showToast('Berhenti di akhir lagu');
  } else if (m > 0) {
    sleepEnd = Date.now() + m * 60000;
    sleepT = setTimeout(sleepFire, m * 60000);
    sleepTick = setInterval(updSleep, 15000);
    showToast(`Timer tidur ${m} menit`);
  } else {
    showToast('Timer tidur dimatikan');
  }
  updSleep();
  updEqUi();
}

function sleepFire() {
  clearSleep();
  updSleep();
  updEqUi();
  pauseAudio();
}

export function updSleep() {
  if (!$('sln')) return;
  const left = sleepEnd ? Math.max(1, Math.ceil((sleepEnd - Date.now()) / 60000)) : 0;
  const b = $('slbadge');
  if (b) {
    b.classList.toggle('hide', !(left || sleepAtEnd));
    b.textContent = sleepAtEnd ? 'Akhir lagu' : left + ' mnt';
  }
  $('sln').textContent = sleepAtEnd
    ? 'Musik berhenti saat lagu ini selesai.'
    : left
    ? `Musik berhenti sekitar ${left} menit lagi.`
    : 'Musik berhenti otomatis setelah waktu yang dipilih.';
  document.querySelectorAll('.sl').forEach((x) => {
    const m = x.dataset.m;
    x.classList.toggle('on', m === 'end' ? sleepAtEnd : m === '0' ? !left && !sleepAtEnd : false);
  });
}

export function dlAudio() {
  if (!cur) return;
  window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(cur.id)}`, '_blank', 'noopener');
  showToast('Membuka video di YouTube');
}

/* ---------- MediaSession & Kontrol ---------- */
function syncMediaSession() {
  if (!('mediaSession' in navigator) || !cur) return;
  const u = `https://i.ytimg.com/vi/${cur.id}/hqdefault.jpg`;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: cur.title || 'Airrfyx',
      artist: cur.channel || 'Artis',
      album: 'Airrfyx',
      artwork: [{ src: u, sizes: '512x512', type: 'image/jpeg' }]
    });
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
  } catch {}
}

if ('mediaSession' in navigator) {
  try {
    navigator.mediaSession.setActionHandler('play', () => { if (cur) resumeAudio(); });
    navigator.mediaSession.setActionHandler('pause', () => { if (cur) pauseAudio(); });
    navigator.mediaSession.setActionHandler('previoustrack', () => { if (cur) prev(); });
    navigator.mediaSession.setActionHandler('nexttrack', () => { if (cur) next(); });
    navigator.mediaSession.setActionHandler('seekto', (e) => {
      if (cur && typeof e.seekTime === 'number') seek(e.seekTime, true);
    });
  } catch {}
}

window.addEventListener('message', (e) => {
  if (!String(e.origin).includes('youtube.com')) return;
  let d;
  try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
  if (!d || typeof d !== 'object') return;

  if (d.event === 'infoDelivery' && d.info) {
    if (typeof d.info.currentTime === 'number' && d.info.currentTime >= 0) {
      sec = d.info.currentTime;
    }
    if (typeof d.info.duration === 'number' && d.info.duration > 0) {
      dur = Math.round(d.info.duration);
    }
    if (d.info.playerState === 1 && !userPaused) {
      isPlaying = true;
      setPlay(true);
      startTick();
      syncMediaSession();
    } else if (d.info.playerState === 2) {
      isPlaying = false;
      setPlay(false);
      syncMediaSession();
    } else if (d.info.playerState === 0) {
      if (sleepAtEnd) {
        clearSleep();
        updSleep();
        updEqUi();
        pauseAudio();
      } else if (isRep) {
        seek(0);
        resumeAudio();
      } else {
        next();
      }
    }
    ui();
  }
});

export function pauseAudio() {
  userPaused = true;
  ytCmd('pauseVideo');
  isPlaying = false;
  stopTick();
  unwake();
  setPlay(false);
  syncMediaSession();
}

export function resumeAudio() {
  const f = getYt();
  if (!cur || !f) return;
  userPaused = false;
  if (!f.src || f.src === 'about:blank' || !f.src.includes(cur.id)) {
    f.src = embedUrl(cur.id);
  } else {
    ytCmd('playVideo');
  }
  isPlaying = true;
  startTick();
  setPlay(true);
  wake();
  syncMediaSession();
}

async function wake() {
  if (!('wakeLock' in navigator) || wl) return;
  try {
    wl = await navigator.wakeLock.request('screen');
    wl.addEventListener('release', () => { wl = null; });
  } catch {}
}

function unwake() {
  wl?.release().catch(() => {});
  wl = null;
}

export function ui() {
  const s = sec | 0;
  if (s !== lS) {
    lS = s;
    if ($('te')) $('te').textContent = fmt(s);
  }
  if (dur !== lD) {
    lD = dur;
    if ($('td')) $('td').textContent = dur > 0 ? fmt(dur) : '0:00';
  }
  lySync(sec);
}

function startTick() {
  if (tickId) return;
  tickId = setInterval(() => {
    if (!isPlaying || !cur || userPaused) return;
    sec += 0.25 * tempo;
    if (dur > 0 && sec >= dur) {
      if (sleepAtEnd) {
        clearSleep();
        updSleep();
        updEqUi();
        pauseAudio();
      } else if (isRep) {
        seek(0);
      } else {
        next();
      }
      return;
    }
    ui();
  }, 250);
}

function stopTick() {
  clearInterval(tickId);
  tickId = 0;
}

export function seek(t, fb) {
  const maxD = dur > 0 ? dur : 0;
  const c = maxD > 0 ? Math.max(0, Math.min(maxD, Math.round(t))) : Math.max(0, Math.round(t));
  sec = c;
  resetLyricHighlight();
  ytCmd('seekTo', [c, true]);
  ui();
  if (fb) showToast(`Geser ke ${fmt(c)}`);
}

function setPlay(p) {
  $('mpp')?.setAttribute('d', p ? PAUSE : PLAY);
  $('fpp')?.setAttribute('d', p ? PAUSE : PLAY);
  $('sheet')?.classList.toggle('paused', !p);
  $('mini')?.classList.toggle('paused', !p);
}

export function loadTrack(t, label = 'Airrfyx', updateLikeUi = null) {
  const f = getYt();
  if (!t || !t.id) return;
  userPaused = false;
  cur = {
    ...t,
    title: dec(t.title || 'YouTube Video'),
    channel: dec(t.channel || 'Artis'),
    _exact: t.durationSec > 0
  };
  sec = 0;
  dur = cur._exact ? Math.round(t.durationSec) : 0;
  lS = -1;
  lD = -1;
  ui();

  const hdUrl = `https://i.ytimg.com/vi/${cur.id}/maxresdefault.jpg`;
  $('mini')?.classList.remove('hid');
  if ($('mtit')) $('mtit').textContent = cur.title;
  if ($('mch')) $('mch').textContent = cur.channel;
  if ($('mcov')) setHdThumb($('mcov'), cur.id);
  if ($('ntit')) $('ntit').textContent = cur.title;
  if ($('nch')) $('nch').textContent = cur.channel;
  if ($('src')) $('src').textContent = label;
  if ($('cov')) setHdThumb($('cov'), cur.id);
  if ($('amb')) $('amb').style.backgroundImage = `url('${hdUrl}')`;

  syncStage();

  if (f) {
    f.onload = () => {
      try {
        f.contentWindow?.postMessage(JSON.stringify({ event: 'listening' }), '*');
      } catch {}
      if (tempo !== 1) ytCmd('setPlaybackRate', [tempo]);
    };
    f.src = embedUrl(cur.id);
  }

  isPlaying = true;
  stopTick();
  startTick();
  setPlay(true);
  wake();
  syncMediaSession();

  if (typeof updateLikeUi === 'function') updateLikeUi();
  if (typeof onTrackHistory === 'function') onTrackHistory(cur);
  fetchLyrics(cur, getCur, getSec);
}

export function closeNow() {
  const f = getYt();
  userPaused = true;
  isPlaying = false;
  stopTick();
  unwake();
  $('sheet')?.classList.remove('open');
  $('mini')?.classList.add('hid');
  if (f) f.src = 'about:blank';
  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.playbackState = 'none'; } catch {}
  }
}

export function togglePlay() {
  if (!cur) return;
  if (isPlaying) pauseAudio();
  else resumeAudio();
}

function step(d) {
  if (queue.length < 2 || !cur) return;
  const i = queue.findIndex((x) => x.id === cur.id);
  if (i === -1) return;
  const nextIdx = d > 0 && isShuf ? (Math.random() * queue.length) | 0 : (i + d + queue.length) % queue.length;
  loadTrack(queue[nextIdx], $('src')?.textContent || 'Airrfyx');
}

export function next() {
  if (isRep && cur) {
    seek(0);
    resumeAudio();
    return;
  }
  if (queue.length > 1) {
    step(1);
  } else if (cur) {
    seek(0);
    resumeAudio();
  }
}

export const prev = () => {
  if (queue.length > 1) step(-1);
  else if (cur) seek(0);
};

export function toggleShuf() {
  isShuf = !isShuf;
  const b = $('shuf');
  if (b) {
    b.style.color = isShuf ? 'var(--ac)' : '';
    b.style.opacity = isShuf ? 1 : 0.7;
  }
  showToast(isShuf ? 'Mode Acak Aktif' : 'Mode Acak Nonaktif');
}

export function toggleRep() {
  isRep = !isRep;
  const b = $('rep');
  if (b) {
    b.style.color = isRep ? 'var(--ac)' : '';
    b.style.opacity = isRep ? 1 : 0.7;
  }
  showToast(isRep ? 'Ulangi Lagu Aktif' : 'Ulangi Nonaktif');
}
