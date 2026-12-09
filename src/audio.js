import { $, LS, SV, PLAY, PAUSE, AUDIO_SERVER, dec, fmt, showToast } from './utils.js';
import { lySync, resetLyricHighlight, fetchLyrics } from './lyrics.js';

const getAud = () => $('aud');
const streamUrl = (id) => `${AUDIO_SERVER}/stream?id=${encodeURIComponent(id)}`;

let isPlaying = false;
let isShuf = false;
let isRep = false;
let queue = [];
let cur = null;
let wl = null;
let sec = 0;
let dur = 0;
let tickId = 0;
let lS = -1;
let lD = -1;
let userPaused = false;
let recovering = false;
let retryCount = 0;
let recoverTimer = 0;
let lastReal = 0;
let onTrackHistory = null;
let listenersBound = false;

export const getCur = () => cur;
export const getSec = () => sec;
export const setQueue = (q) => { queue = q; };

export function setOnTrackHistory(fn) {
  onTrackHistory = fn;
}

/* ---------- Tempo, Pitch & EQ (AudioWorklet) ---------- */
let tempo = +LS('airrfyx_tempo', 1) || 1;
let semi = +LS('airrfyx_semi', 0) || 0;
let corsOK = false;
let trackCors = false;
let fx = null;
let fxBusy = null;

function setSrc(u, useCors = false) {
  const aud = getAud();
  if (!aud) return;
  bindAudioEvents(aud);
  if (useCors) {
    aud.crossOrigin = 'anonymous';
    trackCors = true;
  } else {
    aud.removeAttribute('crossorigin');
    trackCors = false;
  }
  aud.src = u;
}

const PS_CODE = `class PS extends AudioWorkletProcessor{
static get parameterDescriptors(){return[{name:'pitch',defaultValue:1,minValue:.25,maxValue:4,automationRate:'k-rate'}]}
constructor(){super();this.W=Math.round(sampleRate*.09);this.N=this.W*2+8;this.b=[];this.w=0;this.ph=0}
process(i,o,p){
 const I=i[0],O=o[0];if(!I||!I.length)return true;
 const f=p.pitch[0],W=this.W,N=this.N,len=I[0].length;
 while(this.b.length<I.length)this.b.push(new Float32Array(N));
 let ph=this.ph,w=this.w;
 for(let n=0;n<len;n++){
  const d1=ph*W+2,ph2=ph+.5>=1?ph-.5:ph+.5,d2=ph2*W+2;
  const g1=.5-.5*Math.cos(6.283185307*ph),g2=1-g1;
  for(let c=0;c<I.length;c++){
   const buf=this.b[c];buf[w]=I[c][n];
   let r1=w-d1;if(r1<0)r1+=N;let r2=w-d2;if(r2<0)r2+=N;
   const a1=r1|0,f1=r1-a1,a2=r2|0,f2=r2-a2;
   const x1=buf[a1]*(1-f1)+buf[(a1+1)%N]*f1,x2=buf[a2]*(1-f2)+buf[(a2+1)%N]*f2;
   O[c][n]=x1*g1+x2*g2;
  }
  w=(w+1)%N;ph+=(1-f)/W;if(ph>=1)ph-=1;else if(ph<0)ph+=1;
 }
 this.ph=ph;this.w=w;return true;
}}
registerProcessor('ps',PS);`;

function ensureFx() {
  const aud = getAud();
  if (!aud) return Promise.resolve(false);
  if (fx) return Promise.resolve(true);
  if (!corsOK || !trackCors || !(window.AudioContext || window.webkitAudioContext) || typeof AudioWorkletNode === 'undefined') {
    return Promise.resolve(false);
  }
  if (fxBusy) return fxBusy;
  fxBusy = (async () => {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      const url = URL.createObjectURL(new Blob([PS_CODE], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ctx, 'ps');
      const src = ctx.createMediaElementSource(aud);
      const types = ['lowshelf', 'peaking', 'peaking', 'peaking', 'highshelf'];
      const freqs = [60, 230, 910, 3600, 14000];
      const filters = freqs.map((f, i) => {
        const b = ctx.createBiquadFilter();
        b.type = types[i];
        b.frequency.value = f;
        if (types[i] === 'peaking') b.Q.value = 1;
        return b;
      });
      const pre = ctx.createGain();
      src.connect(node);
      let last = node;
      filters.forEach((b) => { last.connect(b); last = b; });
      last.connect(pre);
      pre.connect(ctx.destination);
      ctx.addEventListener('statechange', () => {
        const a = getAud();
        if (ctx.state === 'suspended' && cur && !userPaused && a && !a.paused) ctx.resume().catch(() => {});
      });
      await ctx.resume().catch(() => {});
      fx = { ctx, node, filters, pre };
      applyEq();
      return true;
    } catch {
      fx = null;
      return false;
    } finally {
      fxBusy = null;
    }
  })();
  return fxBusy;
}

function fxAvail() {
  return corsOK === true && trackCors === true && !!(window.AudioContext || window.webkitAudioContext) && typeof AudioWorkletNode !== 'undefined';
}

export function applyRate() {
  const aud = getAud();
  let r, keep;
  if (fx) {
    r = tempo;
    keep = true;
    try { fx.node.parameters.get('pitch').value = Math.pow(2, semi / 12); } catch {}
  } else {
    r = semi ? Math.pow(2, semi / 12) : tempo;
    keep = semi === 0;
  }
  if (aud) {
    try {
      aud.defaultPlaybackRate = r;
      aud.playbackRate = r;
    } catch {}
    for (const k of ['preservesPitch', 'webkitPreservesPitch', 'mozPreservesPitch']) {
      if (k in aud) {
        try { aud[k] = keep; } catch {}
      }
    }
  }
  const tr = $('tempoR');
  if (!tr) return;
  const lock = !fx && semi !== 0 && !fxAvail();
  tr.value = lock ? r : tempo;
  tr.disabled = lock;
  $('tempoV').textContent = r.toFixed(2) + '×';
  $('semiR').value = semi;
  $('semiV').textContent = (semi > 0 ? '+' : '') + semi;
  $('tpn').textContent =
    fx || fxAvail()
      ? 'Tempo dan Nada diatur terpisah.'
      : semi !== 0
      ? 'Mode terbatas: Nada ikut mengubah kecepatan. Set Nada ke 0 untuk mengatur Tempo.'
      : 'Tempo mengubah kecepatan tanpa mengubah nada.';
  $('tpbadge').classList.toggle('hide', !(r !== 1 || semi !== 0));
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
  if (semi !== 0 && !fx) ensureFx().then((ok) => { if (ok) applyRate(); });
  if (fx) fx.ctx.resume().catch(() => {});
}

export function resetTp() {
  tempo = 1;
  semi = 0;
  SV('airrfyx_tempo', 1);
  SV('airrfyx_semi', 0);
  applyRate();
}

const EQ_P = {
  Flat: [0, 0, 0, 0, 0],
  'Bass Boost': [7, 5, 1, 0, 0],
  Treble: [0, 0, 0, 4, 7],
  Vokal: [-2, -1, 3, 3, 0],
  Rock: [5, 2, -2, 3, 5],
  Pop: [-1, 2, 4, 2, -1]
};
let eq = (LS('airrfyx_eq', [0, 0, 0, 0, 0]) || []).map(Number);
if (eq.length !== 5 || eq.some(isNaN)) eq = [0, 0, 0, 0, 0];

function applyEq() {
  if (fx) {
    fx.filters.forEach((b, i) => { b.gain.value = eq[i]; });
    fx.pre.gain.value = Math.pow(10, -Math.max(0, ...eq) / 20);
  }
  updEqUi();
}

function updEqUi() {
  if (!$('eqn')) return;
  const ok = fxAvail();
  const flat = eq.every((v) => v === 0);
  document.querySelectorAll('.eqr').forEach((r, i) => {
    r.value = eq[i];
    r.disabled = !ok;
    $('eqv' + i).textContent = (eq[i] > 0 ? '+' : '') + eq[i];
  });
  document.querySelectorAll('.eqp').forEach((b) => {
    b.disabled = !ok;
    b.classList.toggle('on', ok && EQ_P[b.dataset.p].join() === eq.join());
  });
  $('eqn').textContent = ok
    ? 'Equalizer 5 band. Gain otomatis diturunkan agar suara tidak pecah.'
    : 'Equalizer aktif saat mode CORS/WebAudio tersedia.';
  $('eqbadge').classList.toggle('hide', flat);
  $('mmb').classList.toggle('on', !flat || tempo !== 1 || semi !== 0 || !!sleepEnd);
}

function ensureEq() {
  if (fx) {
    applyEq();
    fx.ctx.resume().catch(() => {});
  } else {
    ensureFx().then((ok) => {
      if (ok) {
        applyEq();
        applyRate();
      }
    });
  }
}

export function setEqBand(i, v) {
  eq[i] = Math.max(-12, Math.min(12, Math.round(+v) || 0));
  SV('airrfyx_eq', eq);
  ensureEq();
  updEqUi();
}

export function setPreset(n) {
  if (!EQ_P[n]) return;
  eq = EQ_P[n].slice();
  SV('airrfyx_eq', eq);
  ensureEq();
  updEqUi();
}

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
  }
  updSleep();
  updEqUi();
}

function sleepFire() {
  clearSleep();
  updSleep();
  const aud = getAud();
  let v = 1;
  const f = setInterval(() => {
    v -= 0.1;
    if (v <= 0) {
      clearInterval(f);
      pauseAudio();
      try { if (aud) aud.volume = 1; } catch {}
    } else {
      try { if (aud) aud.volume = v; } catch {}
    }
  }, 300);
}

export function updSleep() {
  if (!$('sln')) return;
  const left = sleepEnd ? Math.max(1, Math.ceil((sleepEnd - Date.now()) / 60000)) : 0;
  const b = $('slbadge');
  b.classList.toggle('hide', !(left || sleepAtEnd));
  b.textContent = sleepAtEnd ? 'Akhir lagu' : left + ' mnt';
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

export async function dlAudio() {
  if (!cur) return;
  const base = (cur.title || 'audio').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'audio';
  try {
    showToast('Mengunduh...');
    const r = await fetch(streamUrl(cur.id));
    if (!r.ok) throw 0;
    const b = await r.blob();
    const t = b.type || '';
    const ext = t.includes('webm')
      ? 'webm'
      : t.includes('mp4') || t.includes('aac') || t.includes('m4a')
      ? 'm4a'
      : t.includes('mpeg')
      ? 'mp3'
      : t.includes('ogg')
      ? 'ogg'
      : 'audio';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = `${base}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    showToast('Unduhan dimulai');
  } catch {
    window.open(streamUrl(cur.id), '_blank', 'noopener');
    showToast('Tahan lama atau pakai menu Bagikan untuk menyimpan');
  }
}

/* ---------- MediaSession & Stream Recovery ---------- */
function getAudioErrorMsg() {
  const err = getAud()?.error;
  if (!err) return 'Gagal memuat aliran audio';
  if (err.code === 1) return 'Pemutaran audio dibatalkan (code 1)';
  if (err.code === 2) return 'Koneksi jaringan audio terganggu (code 2)';
  if (err.code === 3) return 'Format audio tidak dapat didekode (code 3)';
  if (err.code === 4) return 'Sumber audio tidak tersedia atau ditolak (code 4)';
  return `Gagal memutar audio (code ${err.code})`;
}

function syncMediaSession() {
  if (!('mediaSession' in navigator) || !cur) return;
  const u = cur.thumbnail || `https://i.ytimg.com/vi/${cur.id}/hqdefault.jpg`;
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
    navigator.mediaSession.setActionHandler('play', () => {
      if (cur) { userPaused = false; resumeAudio(); }
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      if (cur) { userPaused = true; pauseAudio(); }
    });
    navigator.mediaSession.setActionHandler('previoustrack', () => { if (cur) prev(); });
    navigator.mediaSession.setActionHandler('nexttrack', () => { if (cur) next(); });
    navigator.mediaSession.setActionHandler('seekto', (e) => {
      if (cur && typeof e.seekTime === 'number') seek(e.seekTime, true);
    });
  } catch {}
}

function clearRecoverTimer() {
  clearTimeout(recoverTimer);
  recoverTimer = 0;
}

function recoverStream() {
  const aud = getAud();
  if (!cur || userPaused || !aud) return;
  if (retryCount >= 3) {
    recovering = false;
    isPlaying = false;
    setPlay(false);
    showToast(getAudioErrorMsg());
    return;
  }
  clearRecoverTimer();
  recovering = true;
  retryCount += 1;
  const resumeAt = Number.isFinite(aud.currentTime) && aud.currentTime > 0 ? aud.currentTime : lastReal;
  recoverTimer = setTimeout(() => {
    const a = getAud();
    if (!cur || userPaused || !a) return;
    setSrc(streamUrl(cur.id), false);
    a.load();
    applyRate();
    const onCanPlay = () => {
      a.removeEventListener('canplay', onCanPlay);
      try {
        if (resumeAt > 1) a.currentTime = Math.max(0, resumeAt - 0.5);
      } catch {}
      a.play().then(() => {
        recovering = false;
        retryCount = 0;
        syncMediaSession();
      }).catch(() => {});
    };
    a.addEventListener('canplay', onCanPlay, { once: true });
    a.play().catch(() => {});
  }, 600 * retryCount);
}

export function pauseAudio() {
  const aud = getAud();
  userPaused = true;
  clearRecoverTimer();
  try { aud?.pause(); } catch {}
  isPlaying = false;
  unwake();
  setPlay(false);
  syncMediaSession();
}

export function resumeAudio() {
  const aud = getAud();
  if (!cur) return;
  userPaused = false;
  if (!aud) {
    showToast('Elemen pemutar audio tidak ditemukan');
    return;
  }
  bindAudioEvents(aud);
  if (!aud.src) setSrc(streamUrl(cur.id), false);
  showToast('Memuat audio...');
  aud.play().then(() => {
    isPlaying = true;
    retryCount = 0;
    recovering = false;
    startTick();
    setPlay(true);
    wake();
    syncMediaSession();
  }).catch((err) => {
    if (err?.name === 'NotAllowedError') {
      isPlaying = false;
      setPlay(false);
      showToast('Ketuk play lagi untuk mulai memutar');
    } else if (err?.name !== 'AbortError') {
      recoverStream();
    }
  });
}

function bindAudioEvents(aud) {
  if (!aud || listenersBound) return;
  listenersBound = true;

  aud.addEventListener('loadedmetadata', () => {
    applyRate();
    if (Number.isFinite(aud.duration) && aud.duration > 0) {
      dur = Math.round(aud.duration);
      if (cur) cur.durationSec = dur;
      ui();
    }
  });

  aud.addEventListener('timeupdate', () => {
    if (!cur) return;
    if (Number.isFinite(aud.currentTime) && aud.currentTime > 0) {
      sec = aud.currentTime;
      lastReal = aud.currentTime;
      retryCount = 0;
      recovering = false;
      ui();
    }
    if (Number.isFinite(aud.duration) && aud.duration > 0 && dur !== Math.round(aud.duration)) {
      dur = Math.round(aud.duration);
      ui();
    }
  });

  aud.addEventListener('playing', () => {
    applyRate();
    clearRecoverTimer();
    recovering = false;
    retryCount = 0;
    isPlaying = true;
    setPlay(true);
    wake();
    startTick();
    syncMediaSession();
  });

  aud.addEventListener('play', () => {
    userPaused = false;
    isPlaying = true;
    setPlay(true);
    wake();
    startTick();
    syncMediaSession();
  });

  aud.addEventListener('pause', () => {
    if (aud.ended) return;
    isPlaying = false;
    setPlay(false);
    unwake();
    syncMediaSession();
  });

  aud.addEventListener('ended', () => {
    if (!cur) return;
    clearRecoverTimer();
    const nearEnd = dur <= 0 || sec >= Math.max(0, dur - 3);
    if (!nearEnd && !userPaused) {
      recoverStream();
      return;
    }
    if (sleepAtEnd) {
      clearSleep();
      updSleep();
      updEqUi();
      pauseAudio();
      return;
    }
    if (isRep) {
      seek(0);
      aud.play().catch(() => {});
    } else {
      next();
    }
  });

  aud.addEventListener('error', () => {
    if (!cur || userPaused) return;
    if (trackCors && !fx && lastReal === 0) {
      corsOK = false;
      setSrc(streamUrl(cur.id), false);
      aud.load();
      applyRate();
      aud.play().catch(() => {});
      return;
    }
    if (retryCount >= 3) {
      isPlaying = false;
      setPlay(false);
      showToast(getAudioErrorMsg());
      return;
    }
    recoverStream();
  });
}

if (getAud()) {
  bindAudioEvents(getAud());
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

document.addEventListener('visibilitychange', () => {
  const aud = getAud();
  if (!cur) return;
  if (!document.hidden && !userPaused) {
    wake();
    if (fx) fx.ctx.resume().catch(() => {});
    if (aud && (aud.paused || recovering)) resumeAudio();
  }
});

export function ui() {
  const s = sec | 0;
  if (s !== lS) {
    lS = s;
    $('te').textContent = fmt(s);
  }
  if (dur !== lD) {
    lD = dur;
    $('td').textContent = dur > 0 ? fmt(dur) : '0:00';
  }
  lySync(sec);
}

function startTick() {
  stopTick();
  tickId = setInterval(() => {
    const aud = getAud();
    if (!isPlaying || !cur || userPaused) return;
    if (aud && !aud.paused && Number.isFinite(aud.currentTime) && aud.currentTime > 0) {
      sec = aud.currentTime;
    } else if (dur > 0 && sec >= dur) {
      isRep ? seek(0) : next();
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
  const aud = getAud();
  const maxD = dur > 0 ? dur : Number.isFinite(aud?.duration) && aud.duration > 0 ? aud.duration : 0;
  const c = maxD > 0 ? Math.max(0, Math.min(maxD, Math.round(t))) : Math.max(0, Math.round(t));
  sec = c;
  lastReal = c;
  resetLyricHighlight();
  try { if (aud) aud.currentTime = c; } catch {}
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
  const aud = getAud();
  if (!t || !t.id) return;
  clearRecoverTimer();
  userPaused = false;
  recovering = false;
  retryCount = 0;
  cur = {
    ...t,
    title: dec(t.title || 'Audio Stream'),
    channel: dec(t.channel || 'Artis'),
    _exact: t.durationSec > 0
  };
  sec = 0;
  lastReal = 0;
  dur = cur._exact ? Math.round(t.durationSec) : 0;
  ui();

  const u = t.thumbnail || `https://i.ytimg.com/vi/${cur.id}/hqdefault.jpg`;
  $('mini')?.classList.remove('hid');
  if ($('mtit')) $('mtit').textContent = cur.title;
  if ($('mch')) $('mch').textContent = cur.channel;
  if ($('mcov')) $('mcov').src = u;
  if ($('ntit')) $('ntit').textContent = cur.title;
  if ($('nch')) $('nch').textContent = cur.channel;
  if ($('src')) $('src').textContent = label;
  if ($('cov')) $('cov').src = u;
  if ($('amb')) $('amb').style.backgroundImage = `url('${u}')`;

  if (!AUDIO_SERVER) {
    isPlaying = false;
    setPlay(false);
    showToast('Server audio belum diatur');
    return;
  }

  if (!aud) {
    isPlaying = false;
    setPlay(false);
    showToast('Elemen audio tidak ditemukan');
    return;
  }

  setSrc(streamUrl(cur.id), false);
  aud.load();
  applyRate();
  showToast('Memuat audio...');
  aud.play().then(() => {
    isPlaying = true;
    startTick();
    setPlay(true);
    wake();
    syncMediaSession();
  }).catch((err) => {
    if (err?.name === 'NotAllowedError') {
      isPlaying = false;
      setPlay(false);
      showToast('Ketuk tombol play untuk mulai memutar');
    } else if (err?.name !== 'AbortError') {
      isPlaying = false;
      setPlay(false);
      showToast('Gagal memulai audio, mencoba ulang...');
      recoverStream();
    }
  });

  if (typeof updateLikeUi === 'function') updateLikeUi();
  if (typeof onTrackHistory === 'function') onTrackHistory(cur);
  fetchLyrics(cur, getCur, getSec, (d) => { dur = d; ui(); });
}

export function closeNow() {
  const aud = getAud();
  userPaused = true;
  recovering = false;
  retryCount = 0;
  clearRecoverTimer();
  isPlaying = false;
  stopTick();
  unwake();
  $('sheet')?.classList.remove('open');
  $('mini')?.classList.add('hid');
  try {
    aud?.pause();
    aud?.removeAttribute('src');
    aud?.load();
  } catch {}
  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.playbackState = 'none'; } catch {}
  }
}

export function togglePlay() {
  const aud = getAud();
  if (!cur) return;
  if ((aud && !aud.paused) || isPlaying) pauseAudio();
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
  const aud = getAud();
  if (isRep && cur && aud) {
    seek(0);
    aud.play().catch(() => {});
    return;
  }
  step(1);
}

export const prev = () => step(-1);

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
