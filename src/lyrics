import { $, dec, esc, showToast } from './utils.js';

let lines = [];
let ai = -1;
let hi = -1;
let stageMode = 'cover';
let lyLock = 0;

export function initLyrics(seekFn) {
  const lyrEl = $('lyr');
  if (!lyrEl) return;
  ['pointerdown', 'wheel', 'touchstart'].forEach((ev) =>
    lyrEl.addEventListener(ev, () => {
      lyLock = Date.now() + 2600;
    }, { passive: true })
  );

  lyrEl.addEventListener('click', (e) => {
    const ly = e.target.closest('.ly');
    if (ly && typeof seekFn === 'function') {
      seekFn(+ly.dataset.t, true);
    }
  });
}

export function resetLyricHighlight() {
  hi = ai = -1;
  document.querySelectorAll('.ly.cur').forEach((e) => e.classList.remove('cur'));
}

export function lyScroll(el) {
  if (!el || Date.now() < lyLock) return;
  const p = $('lyr');
  if (!p) return;
  p.scrollTo({
    top: el.offsetTop - p.clientHeight / 2 + el.offsetHeight / 2,
    behavior: 'smooth'
  });
}

export function setStage(m) {
  stageMode = m;
  const L = m === 'lyrics';
  $('cov').classList.toggle('hide', L);
  $('lyrc').classList.toggle('hide', !L);
  $('sc').classList.toggle('on', !L);
  $('sl').classList.toggle('on', L);
  if (L && ai >= 0) lyScroll($('l' + ai));
}

export function lySync(s) {
  if (!lines.length) return;
  let c = -1;
  for (let i = 0; i < lines.length; i++) {
    if (s + 0.35 >= lines[i].time) c = i;
    else break;
  }
  const n = Math.max(hi, c);
  if (n === ai) return;
  hi = n;
  if (ai >= 0) $('l' + ai)?.classList.remove('cur');
  ai = n;
  if (ai >= 0) {
    const e = $('l' + ai);
    if (e) {
      e.classList.add('cur');
      if (stageMode === 'lyrics') lyScroll(e);
    }
  }
}

function lyMeta(title = '', channel = '') {
  const base = String(title)
    .replace(/\(official.*?\)|\[official.*?\]|\(lyric.*?\)|\[lyric.*?\]|\(audio.*?\)|\[audio.*?\]|\(live.*?\)|\[live.*?\]|\(video.*?\)|\[video.*?\]|official music video|official video|official audio|video lirik|lirik lagu|lirik|mv/gi, '')
    .replace(/\|.*$/g, '')
    .trim();
  const ch = String(channel)
    .replace(/\s*-\s*topic$/i, '')
    .replace(/^aku\s+/i, '')
    .replace(/official|music|vevo|channel|records/gi, '')
    .trim();
  const strip = (s) => s.replace(/\s*(feat\.?|ft\.?|prod\.?).*$/i, '').trim();
  const sp = base.split(/\s[-–—]\s/);
  let artist = ch;
  let song = base;
  if (sp.length >= 2) {
    artist = strip(sp[0]) || ch;
    song = strip(sp.slice(1).join(' - '));
  } else {
    song = strip(base);
  }
  const q = [];
  if (artist && song) q.push(`${artist} ${song}`);
  if (song) q.push(song);
  if (artist && song !== base) q.push(`${artist} ${base}`);
  return [...new Set(q.map((x) => x.trim()).filter(Boolean))];
}

export async function fetchLyrics(t, getCur, getSec, setDurFromLyrics, toast = false) {
  const p = $('lyr');
  const lm = $('lm');
  const lb = $('lb');
  if (!t || !p) return;

  lines = [];
  ai = hi = -1;
  lb.classList.add('hide');
  lm.textContent = 'Mencari di LRCLIB...';
  const msg = (m, c = '') => {
    p.innerHTML = `<p class="sub emp ${c}" style="padding:40px 4px">${m}</p>`;
  };
  msg('Mencari lirik lagu...');

  try {
    let list = [];
    for (const q of lyMeta(t.title, t.channel)) {
      const r = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`);
      if (!r.ok) continue;
      const d = await r.json();
      if (Array.isArray(d) && d.length) {
        list = d;
        break;
      }
    }
    const cur = getCur();
    if (t !== cur && cur) return;
    if (!list.length) {
      lm.textContent = 'LRCLIB';
      msg('Lirik belum tersedia di LRCLIB untuk lagu ini.');
      return;
    }
    const b = list.find((r) => r.syncedLyrics) || list.find((r) => r.plainLyrics) || list[0];
    if (typeof b.duration === 'number' && b.duration > 10 && !cur?._exact) {
      setDurFromLyrics(Math.round(b.duration));
    }
    if (b.syncedLyrics) {
      lines = b.syncedLyrics
        .split('\n')
        .map((l) => {
          const m = l.match(/^\[(\d{2}):(\d{2}(?:\.\d{1,3})?)\]\s*(.*)$/);
          return m ? { time: +m[1] * 60 + parseFloat(m[2]), text: dec(m[3].trim()) || '♪' } : null;
        })
        .filter(Boolean);
      lb.classList.remove('hide');
      lm.textContent = 'Lirik Tersinkronisasi • Ketuk baris untuk lompat';
      p.innerHTML = lines.map((l, i) => `<p id="l${i}" class="ly" data-t="${l.time}">${esc(l.text)}</p>`).join('');
      lySync(getSec());
      if (toast) showToast('Lirik tersinkronisasi dimuat');
    } else if (b.plainLyrics) {
      lb.classList.remove('hide');
      lm.textContent = 'Lirik Teks (LRCLIB)';
      p.innerHTML = `<p class="b" style="white-space:pre-line;line-height:1.6;font-size:14px;opacity:.9">${esc(dec(b.plainLyrics))}</p>`;
      if (toast) showToast('Lirik teks dimuat');
    } else {
      lm.textContent = 'LRCLIB';
      msg('Lirik kosong untuk lagu ini.');
    }
  } catch (e) {
    lm.textContent = 'LRCLIB Offline';
    msg(`Gagal memuat lirik (${esc(e.message)}).`);
  }
}
