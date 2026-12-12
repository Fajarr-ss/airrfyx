export const $ = (id) => document.getElementById(id);

export const LS = (k, d) => {
  try {
    const v = JSON.parse(localStorage.getItem(k));
    return v ?? d;
  } catch {
    return d;
  }
};

export const SV = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};

export const PLAY = 'M8 5v14l11-7z';
export const PAUSE = 'M6 5h4v14H6zm8 0h4v14h-4z';
export const AUDIO_SERVER = '';

const ent = document.createElement('textarea');
export const dec = (s) => {
  ent.innerHTML = String(s || '');
  return ent.value;
};

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));

export const thumb = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

export const fmt = (s) => {
  s = Math.max(0, s | 0);
  return `${(s / 60) | 0}:${String(s % 60).padStart(2, '0')}`;
};

let toastT;
export function showToast(m) {
  const e = $('toast');
  if (!e) return;
  e.textContent = m;
  e.style.opacity = 1;
  clearTimeout(toastT);
  toastT = setTimeout(() => {
    e.style.opacity = 0;
  }, 2400);
}
```[cite: 2]

Tinggal *replace* isi `utils.js` di repo Airrfyx, *push* ke GitHub supaya Vercel *deploy* ulang, lalu hapus/matikan *service* di Railway kalau sudah tidak diperlukan.

Ada bagian lain di Airrfyx yang ingin kamu rapikan setelah melepas Railway?
