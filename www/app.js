import * as pdfjsLib from './vendor/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

/* ---------- Utilitaires ---------- */
const $ = (s) => document.querySelector(s);
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
};
const ls = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignoré */ } };
const loaded = {};
const loadScript = (src) => (loaded[src] ||= new Promise((res, rej) => {
  const s = document.createElement('script');
  s.src = src; s.onload = res; s.onerror = () => rej(new Error('Impossible de charger ' + src));
  document.head.append(s);
}));
const fmtSize = (n) => n < 1024 ? n + ' o' : n < 1048576 ? (n / 1024).toFixed(0) + ' Ko' : (n / 1048576).toFixed(1) + ' Mo';
const fmtDate = (t) => {
  const d = new Date(t), now = new Date();
  const same = d.toDateString() === now.toDateString();
  return same ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
};
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const raf = () => new Promise((r) => requestAnimationFrame(() => r()));

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 1600);
}

function decode(buf) {
  const u8 = new Uint8Array(buf);
  let s = new TextDecoder('utf-8').decode(u8);
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
  const bad = (s.match(/\uFFFD/g) || []).length;
  if (bad > 4 && bad / Math.max(s.length, 1) > 0.002) s = new TextDecoder('windows-1252').decode(u8);
  return s;
}

function clean(root) {
  root.querySelectorAll('script,iframe,object,embed,link,meta,base,form,style').forEach((n) => n.remove());
  root.querySelectorAll('*').forEach((n) => {
    for (const a of [...n.attributes]) {
      const nm = a.name.toLowerCase();
      if (nm.startsWith('on') || (['href', 'src', 'xlink:href'].includes(nm) && /^\s*javascript:/i.test(a.value))) n.removeAttribute(a.name);
    }
  });
  return root;
}

/* ---------- Thème et réglages ---------- */
const THEMES = ['auto', 'light', 'dark', 'sepia'];
const THEME_NAMES = { auto: 'Automatique', light: 'Clair', dark: 'Sombre', sepia: 'Sépia' };
const settings = { theme: ls('theme', 'auto'), fs: parseInt(ls('fs', '18'), 10) || 18 };
function applyTheme() {
  const t = settings.theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : settings.theme;
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = t === 'dark' ? '#1a1f25' : t === 'sepia' ? '#f7f0e1' : '#ffffff';
}
function cycleTheme() {
  settings.theme = THEMES[(THEMES.indexOf(settings.theme) + 1) % THEMES.length];
  lsSet('theme', settings.theme); applyTheme(); toast('Thème : ' + THEME_NAMES[settings.theme]);
}
function applyFs() { document.documentElement.style.setProperty('--fs', settings.fs + 'px'); }
function fontTools() {
  return [
    h('button', { class: 'chip', text: 'A−', onclick: () => { settings.fs = Math.max(12, settings.fs - 2); lsSet('fs', settings.fs); applyFs(); } }),
    h('button', { class: 'chip', text: 'A+', onclick: () => { settings.fs = Math.min(40, settings.fs + 2); lsSet('fs', settings.fs); applyFs(); } }),
  ];
}
applyTheme(); applyFs();
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);

/* ---------- Base locale (documents récents) ---------- */
const dbp = new Promise((res, rej) => {
  if (!window.indexedDB) return rej(new Error('IndexedDB indisponible'));
  const r = indexedDB.open('lecteur', 1);
  r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('meta', { keyPath: 'id' }); d.createObjectStore('blobs'); };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
dbp.catch(() => {});
const tx = (stores, mode, fn) => dbp.then((db) => new Promise((res, rej) => {
  const t = db.transaction(stores, mode);
  const out = fn(t);
  t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
  t.onerror = () => rej(t.error);
  t.onabort = () => rej(t.error);
}));
const getRecents = () => tx(['meta'], 'readonly', (t) => t.objectStore('meta').getAll()).then((a) => (a || []).sort((x, y) => y.opened - x.opened)).catch(() => []);
const getBlob = (id) => tx(['blobs'], 'readonly', (t) => t.objectStore('blobs').get(id));
const saveDoc = (meta, blob) => tx(['meta', 'blobs'], 'readwrite', (t) => { t.objectStore('meta').put(meta); t.objectStore('blobs').put(blob, meta.id); });
const deleteDoc = (id) => tx(['meta', 'blobs'], 'readwrite', (t) => { t.objectStore('meta').delete(id); t.objectStore('blobs').delete(id); });
const patchMeta = (id, patch) => dbp.then((db) => new Promise((res) => {
  const t = db.transaction(['meta'], 'readwrite');
  const s = t.objectStore('meta');
  const g = s.get(id);
  g.onsuccess = () => { if (g.result) s.put({ ...g.result, ...patch }); };
  t.oncomplete = () => res(); t.onerror = () => res(); t.onabort = () => res();
})).catch(() => {});

/* ---------- Types de fichiers ---------- */
const TEXT_EXT = new Set(['txt', 'log', 'ini', 'cfg', 'conf', 'json', 'xml', 'yaml', 'yml', 'toml', 'js', 'mjs', 'ts', 'jsx', 'tsx', 'css', 'scss',
  'py', 'java', 'c', 'h', 'cpp', 'cs', 'go', 'rs', 'rb', 'php', 'sh', 'bat', 'ps1', 'sql', 'kt', 'swift', 'lua', 'r', 'srt', 'vtt', 'tex', 'bib', 'env', 'gitignore', 'csv_', 'rst', 'org']);
const IMG_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'ico']);
const SHEET_EXT = new Set(['xlsx', 'xls', 'xlsm', 'xlsb', 'csv', 'tsv', 'ods']);
const KIND = { pdf: 'PDF', docx: 'DOC', xlsx: 'XLS', pptx: 'PPT', epub: 'EPUB', odt: 'ODT', md: 'MD', html: 'HTML', rtf: 'RTF', img: 'IMG', text: 'TXT' };
const COLORS = { pdf: '#d64545', docx: '#2b6cb0', xlsx: '#2f855a', pptx: '#dd6b20', epub: '#805ad5', odt: '#2b6cb0', md: '#4a5568', html: '#c05621', rtf: '#2b6cb0', img: '#0f766e', text: '#64748b' };

function kindOf(ext) {
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx' || ext === 'docm' || ext === 'dotx') return 'docx';
  if (SHEET_EXT.has(ext)) return 'xlsx';
  if (ext === 'pptx' || ext === 'pptm' || ext === 'ppsx') return 'pptx';
  if (ext === 'epub') return 'epub';
  if (ext === 'odt' || ext === 'odp' || ext === 'fodt') return 'odt';
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml') return 'html';
  if (ext === 'rtf') return 'rtf';
  if (IMG_EXT.has(ext)) return 'img';
  if (TEXT_EXT.has(ext)) return 'text';
  return null;
}
const extOf = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');

async function sniffKind(file) {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const str = String.fromCharCode(...head.slice(0, 8));
  if (str.startsWith('%PDF')) return 'pdf';
  if (str.startsWith('PK')) {
    await loadScript('./vendor/jszip.min.js');
    try {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      if (zip.file('word/document.xml')) return 'docx';
      if (zip.file('xl/workbook.xml')) return 'xlsx';
      if (zip.file('ppt/presentation.xml')) return 'pptx';
      if (zip.file('META-INF/container.xml')) return 'epub';
      if (zip.file('content.xml')) return 'odt';
    } catch { /* pas un zip valide */ }
    return null;
  }
  if (str.startsWith('{\\rtf')) return 'rtf';
  if (str.startsWith('\x89PNG') || str.startsWith('\xFF\xD8\xFF') || str.startsWith('GIF8')) return 'img';
  if (!head.includes(0)) return 'text';
  return null;
}

/* ---------- Écrans ---------- */
let current = null; // { id, kind, dispose }
const showLoading = (on) => $('#loading').classList.toggle('hidden', !on);

function showError(title, msg) {
  const body = $('#vbody'); body.replaceChildren(h('div', { class: 'error' }, h('b', { text: title }), msg));
}

function openViewerScreen(name) {
  $('#home').classList.add('hidden'); $('#viewer').classList.remove('hidden');
  $('#vtitle').textContent = name; $('#vtools').replaceChildren(); $('#vbody').replaceChildren();
  $('#vbody').className = 'vbody'; $('#vbody').scrollTop = 0; $('#vbody').scrollLeft = 0;
}

function closeViewer() {
  if (current?.dispose) try { current.dispose(); } catch { /* ignoré */ }
  current = null; showLoading(false);
  $('#viewer').classList.add('hidden'); $('#home').classList.remove('hidden');
  $('#vbody').replaceChildren();
  renderRecents();
}

async function renderRecents() {
  const list = await getRecents();
  const ul = $('#recent'); ul.replaceChildren();
  $('#recentTitle').classList.toggle('hidden', list.length === 0);
  for (const m of list) {
    const k = m.kind || 'text';
    ul.append(h('li', { onclick: () => openRecent(m) },
      h('div', { class: 'badge', style: `background:${COLORS[k] || '#64748b'}`, text: KIND[k] || (m.ext || '?').toUpperCase().slice(0, 4) }),
      h('div', { class: 'rinfo' }, h('div', { class: 'rname', text: m.name }), h('div', { class: 'rmeta', text: `${fmtSize(m.size)} · ${fmtDate(m.opened)}` })),
      h('button', { class: 'rdel', 'aria-label': 'Retirer', text: '✕', onclick: async (e) => { e.stopPropagation(); await deleteDoc(m.id); renderRecents(); } })));
  }
}

async function openRecent(m) {
  try {
    const blob = await getBlob(m.id);
    if (!blob) throw new Error('absent');
    await openDocument(new File([blob], m.name, { type: blob.type }), m.id, m);
  } catch { toast('Fichier introuvable, rouvre-le depuis ton téléphone'); await deleteDoc(m.id); renderRecents(); }
}

async function openPicked(file) {
  const id = `${file.name}|${file.size}|${file.lastModified}`;
  const prev = (await getRecents()).find((r) => r.id === id);
  await openDocument(file, id, prev, true);
}

async function openDocument(file, id, prev, store) {
  if (current?.dispose) try { current.dispose(); } catch { /* ignoré */ }
  current = null;
  openViewerScreen(file.name);
  if (!history.state?.viewer) history.pushState({ viewer: true }, '');
  showLoading(true);
  await raf();
  const ext = extOf(file.name);
  let kind = kindOf(ext);
  try {
    if (!kind) kind = await sniffKind(file);
    if (!kind) {
      const old = { doc: 'Word 97-2003 (.doc)', ppt: 'PowerPoint 97-2003 (.ppt)' }[ext];
      showError('Format non pris en charge', old ? `Le format ${old} est ancien. Enregistre-le en .docx / .pptx puis rouvre-le.` : `Je ne sais pas encore lire les fichiers « .${ext || '?'} ».`);
      showLoading(false); return;
    }
    const meta = { id, name: file.name, size: file.size, ext, kind, opened: Date.now(), pos: prev?.pos || {} };
    if (store) saveDoc(meta, file).then(trimRecents).catch(() => {});
    else patchMeta(id, { opened: Date.now() });
    const ctx = {
      pos: meta.pos,
      savePos: debounce((p) => { meta.pos = { ...meta.pos, ...p }; patchMeta(id, { pos: meta.pos }); }, 500),
      tools: (arr) => $('#vtools').replaceChildren(...arr),
      body: $('#vbody'),
    };
    const v = await VIEWERS[kind](file, ctx, ext);
    current = { id, kind, dispose: v?.dispose };
  } catch (e) {
    console.error(e);
    showError('Impossible d’ouvrir ce document', (e && e.message) || String(e));
  } finally { showLoading(false); }
}

async function trimRecents() {
  const all = await getRecents();
  for (const m of all.slice(30)) await deleteDoc(m.id);
}

function trackScroll(el, ctx) {
  const save = debounce(() => {
    const max = el.scrollHeight - el.clientHeight;
    ctx.savePos({ y: max > 0 ? el.scrollTop / max : 0 });
  }, 300);
  el.addEventListener('scroll', save, { passive: true });
  const restore = async () => { await raf(); await raf(); const max = el.scrollHeight - el.clientHeight; if (ctx.pos.y && max > 0) el.scrollTop = ctx.pos.y * max; };
  return restore;
}

/* ---------- Visionneuses ---------- */
const VIEWERS = {};

/* PDF */
VIEWERS.pdf = async (file, ctx) => {
  const buf = await file.arrayBuffer();
  const task = pdfjsLib.getDocument({
    data: new Uint8Array(buf),
    cMapUrl: new URL('./vendor/cmaps/', import.meta.url).href, cMapPacked: true,
    standardFontDataUrl: new URL('./vendor/standard_fonts/', import.meta.url).href,
  });
  task.onPassword = (update, reason) => {
    const p = window.prompt(reason === 2 ? 'Mot de passe incorrect, réessaie :' : 'Ce PDF est protégé. Mot de passe :');
    if (p === null) task.destroy(); else update(p);
  };
  const pdf = await task.promise;
  const body = ctx.body;
  body.classList.add('pdf-touch');
  const wrap = h('div', { class: 'pdfwrap' });
  body.append(wrap);
  const first = await pdf.getPage(1);
  const vp1 = first.getViewport({ scale: 1 });
  const state = { zoom: ctx.pos.zoom || 1, page: ctx.pos.page || 1, night: ls('pdfNight', '1') === '1' };
  let holders = [];
  let io = null;

  const baseScale = () => Math.max(0.2, (body.clientWidth - 16) / vp1.width);
  const scale = () => baseScale() * state.zoom;

  async function renderHolder(hd) {
    if (hd._busy || hd._done) return;
    hd._busy = true;
    const gen = hd._gen;
    try {
      const page = await pdf.getPage(hd._n);
      if (gen !== hd._gen) return;
      const vp = page.getViewport({ scale: scale() });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width * dpr); canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = Math.floor(vp.width) + 'px'; canvas.style.height = Math.floor(vp.height) + 'px';
      hd.style.width = canvas.style.width; hd.style.height = canvas.style.height;
      const rt = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null });
      hd._task = rt;
      await rt.promise;
      if (gen !== hd._gen) return;
      hd.replaceChildren(canvas); hd._done = true;
    } catch (e) { /* rendu annulé */ } finally { hd._busy = false; hd._task = null; }
  }
  function releaseHolder(hd) {
    hd._gen++;
    if (hd._task) try { hd._task.cancel(); } catch { /* ignoré */ }
    if (hd._done) { const c = hd.firstChild; if (c) { c.width = 0; c.height = 0; } hd.replaceChildren(); hd._done = false; }
  }

  function build(keepPage) {
    io?.disconnect();
    holders.forEach((x) => { x._gen++; if (x._task) try { x._task.cancel(); } catch { /* ignoré */ } });
    wrap.replaceChildren(); holders = [];
    const s = scale();
    const w = Math.floor(vp1.width * s), hgt = Math.floor(vp1.height * s);
    for (let i = 1; i <= pdf.numPages; i++) {
      const hd = h('div', { class: 'pdfpage', 'data-n': i, style: `width:${w}px;height:${hgt}px` });
      hd._n = i; hd._gen = 0; hd._done = false; hd._busy = false;
      holders.push(hd); wrap.append(hd);
    }
    io = new IntersectionObserver((entries) => {
      for (const en of entries) { if (en.isIntersecting) renderHolder(en.target); else releaseHolder(en.target); }
    }, { root: body, rootMargin: '1200px 0px' });
    holders.forEach((x) => io.observe(x));
    if (keepPage) body.scrollTop = holders[keepPage - 1].offsetTop - 6;
  }

  const pageInput = h('input', { type: 'number', min: 1, max: pdf.numPages, value: state.page, inputmode: 'numeric' });
  const goto = (n) => {
    n = Math.min(pdf.numPages, Math.max(1, n | 0));
    body.scrollTop = holders[n - 1].offsetTop - 6; state.page = n; pageInput.value = n;
  };
  pageInput.addEventListener('change', () => goto(parseInt(pageInput.value, 10) || 1));
  pageInput.addEventListener('focus', () => pageInput.select());

  const setNight = () => { body.classList.toggle('nightpdf', state.night); };
  const setZoom = (z) => {
    z = Math.min(4, Math.max(0.5, z));
    if (Math.abs(z - state.zoom) < 0.01) return;
    state.zoom = z; ctx.savePos({ zoom: z }); build(state.page);
  };
  const nightBtn = h('button', { class: 'chip' + (state.night ? ' on' : ''), text: '☾', 'aria-label': 'Mode nuit du PDF',
    onclick: () => { state.night = !state.night; lsSet('pdfNight', state.night ? '1' : '0'); nightBtn.classList.toggle('on', state.night); setNight(); toast(state.night ? 'Mode nuit : activé (thème sombre)' : 'Mode nuit : désactivé'); } });
  setNight();

  ctx.tools([
    h('div', { class: 'pagebox' }, pageInput, h('span', { text: '/ ' + pdf.numPages })),
    h('button', { class: 'chip', text: '−', onclick: () => setZoom(state.zoom - 0.25) }),
    h('button', { class: 'chip', text: '+', onclick: () => setZoom(state.zoom + 0.25) }),
    nightBtn,
  ]);

  build(state.page > 1 ? state.page : 0);

  const onScroll = debounce(() => {
    const mid = body.scrollTop + body.clientHeight * 0.35;
    let lo = 0, hi = holders.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (holders[m].offsetTop <= mid) lo = m; else hi = m - 1; }
    const n = lo + 1;
    if (n !== state.page) { state.page = n; pageInput.value = n; }
    ctx.savePos({ page: n });
  }, 120);
  body.addEventListener('scroll', onScroll, { passive: true });

  // Pincement à deux doigts pour zoomer
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const ts = (e) => { if (e.touches.length === 2) { pinch = { d: dist(e.touches), f: 1 }; } };
  const tm = (e) => {
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      pinch.f = Math.min(Math.max(dist(e.touches) / pinch.d, 0.4), 3);
      wrap.style.transform = `scale(${pinch.f})`;
    }
  };
  const te = () => { if (pinch) { const f = pinch.f; pinch = null; wrap.style.transform = ''; setZoom(state.zoom * f); } };
  body.addEventListener('touchstart', ts, { passive: true });
  body.addEventListener('touchmove', tm, { passive: false });
  body.addEventListener('touchend', te);

  return { dispose() { io?.disconnect(); pdf.destroy(); body.classList.remove('pdf-touch', 'nightpdf'); } };
};

/* Word (.docx) */
VIEWERS.docx = async (file, ctx) => {
  await loadScript('./vendor/mammoth.browser.min.js');
  const res = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  const box = h('article', { class: 'doc' });
  box.innerHTML = res.value || '<p><em>Document vide.</em></p>';
  clean(box);
  ctx.body.append(box);
  ctx.tools(fontTools());
  const restore = trackScroll(ctx.body, ctx);
  await restore();
};

/* Excel, CSV, ODS */
VIEWERS.xlsx = async (file, ctx, ext) => {
  await loadScript('./vendor/xlsx.full.min.js');
  const buf = await file.arrayBuffer();
  const wb = (ext === 'csv' || ext === 'tsv') ? XLSX.read(decode(buf), { type: 'string' }) : XLSX.read(buf, { type: 'array', cellDates: true });
  const names = wb.SheetNames;
  if (!names.length) throw new Error('Ce classeur ne contient aucune feuille.');
  const wrap = h('div', { class: 'sheetwrap' });
  const tabs = h('div', { class: 'tabs' });
  const scroller = h('div', { class: 'sheetscroll' });
  wrap.append(tabs, scroller);
  if (names.length < 2) tabs.classList.add('hidden');
  ctx.body.append(wrap);
  const colName = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const CHUNK = 400;
  function show(idx) {
    ctx.savePos({ sheet: idx });
    [...tabs.children].forEach((c, i) => c.classList.toggle('on', i === idx));
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[names[idx]], { header: 1, raw: false, defval: '' });
    const cols = aoa.reduce((m, r) => Math.max(m, r.length), 0);
    scroller.replaceChildren();
    if (!aoa.length) { scroller.append(h('div', { class: 'error', text: 'Feuille vide.' })); return; }
    const thead = h('thead', {}, h('tr', {}, h('th', { text: '' }), Array.from({ length: cols }, (_, i) => h('th', { text: colName(i) }))));
    const tbody = h('tbody');
    const table = h('table', { class: 'sheet' }, thead, tbody);
    let n = 0;
    const more = h('button', { class: 'more', onclick: add });
    function add() {
      const end = Math.min(aoa.length, n + CHUNK);
      const frag = document.createDocumentFragment();
      for (; n < end; n++) {
        const r = aoa[n];
        frag.append(h('tr', {}, h('th', { text: n + 1 }), Array.from({ length: cols }, (_, i) => h('td', { text: r[i] ?? '' }))));
      }
      tbody.append(frag);
      more.textContent = `Afficher la suite (${aoa.length - n} lignes restantes)`;
      more.classList.toggle('hidden', n >= aoa.length);
    }
    add();
    scroller.append(table, more);
  }
  names.forEach((nm, i) => tabs.append(h('button', { class: 'chip', text: nm, onclick: () => show(i) })));
  show(Math.min(ctx.pos.sheet || 0, names.length - 1));
};

/* PowerPoint (.pptx) : texte, notes et images */
VIEWERS.pptx = async (file, ctx) => {
  await loadScript('./vendor/jszip.min.js');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const num = (p, re) => parseInt(p.match(re)[1], 10);
  const slidePaths = Object.keys(zip.files).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p)).sort((a, b) => num(a, /slide(\d+)\.xml/) - num(b, /slide(\d+)\.xml/));
  if (!slidePaths.length) throw new Error('Aucune diapositive trouvée.');
  const parse = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const paras = (xml) => [...xml.getElementsByTagName('a:p')].map((p) => [...p.getElementsByTagName('a:t')].map((t) => t.textContent).join('')).filter((t) => t.trim());
  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
  const urls = [];
  const wrap = h('div', { class: 'slides' });
  ctx.body.append(wrap);
  for (let i = 0; i < slidePaths.length; i++) {
    const sp = slidePaths[i];
    const n = num(sp, /slide(\d+)\.xml/);
    const xml = parse(await zip.file(sp).async('string'));
    const card = h('section', { class: 'slide' }, h('div', { class: 'num', text: `Diapositive ${i + 1}` }));
    paras(xml).forEach((t, k) => card.append(h('p', { class: k === 0 ? 't' : '', text: t })));
    const relPath = `ppt/slides/_rels/slide${n}.xml.rels`;
    if (zip.file(relPath)) {
      const rels = parse(await zip.file(relPath).async('string'));
      for (const r of rels.getElementsByTagName('Relationship')) {
        const type = r.getAttribute('Type') || '', target = r.getAttribute('Target') || '';
        if (type.endsWith('/image')) {
          const path = 'ppt/' + target.replace(/^\.\.\//, '');
          const e = extOf(path), f = zip.file(path);
          if (f && MIME[e]) { const url = URL.createObjectURL(new Blob([await f.async('uint8array')], { type: MIME[e] })); urls.push(url); card.append(h('img', { src: url, alt: '' })); }
        } else if (type.endsWith('/notesSlide')) {
          const np = 'ppt/' + target.replace(/^\.\.\//, '');
          if (zip.file(np)) {
            const nt = paras(parse(await zip.file(np).async('string'))).filter((t) => !/^\d+$/.test(t.trim()));
            if (nt.length) card.append(h('div', { class: 'notes' }, h('b', { text: 'Notes : ' }), nt.join(' ')));
          }
        }
      }
    }
    wrap.append(card);
  }
  const restore = trackScroll(ctx.body, ctx); await restore();
  return { dispose() { urls.forEach((u) => URL.revokeObjectURL(u)); } };
};

/* OpenDocument (.odt, .odp) */
VIEWERS.odt = async (file, ctx) => {
  await loadScript('./vendor/jszip.min.js');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const f = zip.file('content.xml');
  if (!f) throw new Error('Fichier OpenDocument invalide.');
  const xml = new DOMParser().parseFromString(await f.async('string'), 'application/xml');
  const box = h('article', { class: 'doc' });
  for (const el of xml.getElementsByTagName('*')) {
    if (el.tagName === 'text:h') box.append(h('h2', { text: el.textContent }));
    else if (el.tagName === 'text:p' && el.textContent.trim()) box.append(h('p', { text: el.textContent }));
  }
  if (!box.children.length) box.append(h('p', { text: 'Document vide.' }));
  ctx.body.append(box); ctx.tools(fontTools());
  const restore = trackScroll(ctx.body, ctx); await restore();
};

/* EPUB */
VIEWERS.epub = async (file, ctx) => {
  await loadScript('./vendor/jszip.min.js');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const read = async (p) => { const f = zip.file(decodeURIComponent(p)) || zip.file(p); if (!f) throw new Error('Fichier manquant : ' + p); return f.async('string'); };
  const dirOf = (p) => p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
  const resolve = (base, rel) => {
    const parts = (dirOf(base) + rel.split('#')[0]).split('/'); const out = [];
    for (const s of parts) { if (s === '..') out.pop(); else if (s !== '.' && s !== '') out.push(s); }
    return out.join('/');
  };
  const xml = (s, t = 'application/xml') => new DOMParser().parseFromString(s, t);
  const container = xml(await read('META-INF/container.xml'));
  const opfPath = container.getElementsByTagName('rootfile')[0].getAttribute('full-path');
  const opf = xml(await read(opfPath));
  const manifest = {};
  for (const it of opf.getElementsByTagName('item')) manifest[it.getAttribute('id')] = { href: it.getAttribute('href'), type: it.getAttribute('media-type') };
  const spine = [...opf.getElementsByTagName('itemref')].map((r) => manifest[r.getAttribute('idref')]).filter((m) => m && /x?html/.test(m.type));
  if (!spine.length) throw new Error('Cet EPUB ne contient aucun chapitre lisible.');
  const chapters = spine.map((m, i) => ({ path: resolve(opfPath, m.href), title: `Chapitre ${i + 1}` }));
  const idxByPath = new Map(chapters.map((c, i) => [c.path, i]));
  const urls = [];
  const imgUrl = async (path) => {
    const f = zip.file(decodeURIComponent(path)) || zip.file(path); if (!f) return null;
    const e = extOf(path); const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp' }[e] || 'application/octet-stream';
    const u = URL.createObjectURL(new Blob([await f.async('uint8array')], { type })); urls.push(u); return u;
  };
  const view = h('article', { class: 'epubview' });
  const sel = h('select', { 'aria-label': 'Chapitres' });
  chapters.forEach((c, i) => sel.append(h('option', { value: i, text: c.title })));
  const prevBtn = h('button', { class: 'chip', text: '‹ Précédent' }), nextBtn = h('button', { class: 'chip', text: 'Suivant ›' });
  const nav = () => h('div', { class: 'epubnav' }, prevBtn.cloneNode(true), nextBtn.cloneNode(true));
  let cur = -1;
  async function showChapter(i, top = true) {
    i = Math.min(chapters.length - 1, Math.max(0, i));
    cur = i; sel.value = i; ctx.savePos({ chapter: i });
    const ch = chapters[i];
    const doc = xml(await read(ch.path), 'text/html');
    const bodyEl = doc.body || doc.documentElement;
    clean(bodyEl);
    for (const img of bodyEl.querySelectorAll('img,image')) {
      const attr = img.hasAttribute('src') ? 'src' : (img.hasAttribute('xlink:href') ? 'xlink:href' : 'href');
      const src = img.getAttribute(attr); if (!src || /^(data:|https?:)/.test(src)) continue;
      const u = await imgUrl(resolve(ch.path, src)); if (u) img.setAttribute(attr, u);
    }
    const t = (bodyEl.querySelector('h1,h2,h3') || {}).textContent;
    if (t && t.trim() && sel.options[i]) sel.options[i].textContent = `${i + 1}. ${t.trim().slice(0, 60)}`;
    view.innerHTML = bodyEl.innerHTML;
    for (const a of view.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href');
      if (/^https?:/.test(href)) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); }
      else { const k = idxByPath.get(resolve(ch.path, href)); a.addEventListener('click', (e) => { e.preventDefault(); if (k !== undefined) showChapter(k); }); }
    }
    const n = nav(); n.children[0].onclick = () => showChapter(cur - 1); n.children[1].onclick = () => showChapter(cur + 1);
    view.append(n);
    if (top) ctx.body.scrollTop = 0;
  }
  sel.addEventListener('change', () => showChapter(parseInt(sel.value, 10)));
  ctx.body.append(view);
  ctx.tools([...fontTools()]);
  const bar = h('div', { class: 'epubnav' }, sel);
  ctx.body.prepend(bar);
  await showChapter(ctx.pos.chapter || 0, false);
  const restore = trackScroll(ctx.body, ctx); await restore();
  return { dispose() { urls.forEach((u) => URL.revokeObjectURL(u)); } };
};

/* Texte brut, code, JSON, journaux */
function chunkedText(text, parent) {
  const LIMIT = 1500000;
  const pre = h('pre', { class: 'raw' });
  let pos = 0;
  const more = h('button', { class: 'more', text: 'Afficher la suite', onclick: add });
  function add() {
    let end = Math.min(text.length, pos + LIMIT);
    if (end < text.length) { const nl = text.indexOf('\n', end); if (nl !== -1 && nl - end < 2000) end = nl; }
    pre.append(document.createTextNode(text.slice(pos, end))); pos = end;
    more.classList.toggle('hidden', pos >= text.length);
  }
  add(); parent.append(pre, more);
}
VIEWERS.text = async (file, ctx, ext) => {
  let text = decode(await file.arrayBuffer());
  if (ext === 'json' && text.length < 2000000) { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* texte brut */ } }
  const box = h('div', { class: 'textview' });
  chunkedText(text, box);
  ctx.body.append(box); ctx.tools(fontTools());
  const restore = trackScroll(ctx.body, ctx); await restore();
};

/* Markdown */
function mdToHtml(src) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<em>[image : $1]</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out = []; let para = []; let list = null; let fence = null;
  const flushP = () => { if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; } };
  const flushL = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const line of src.split(/\r?\n/)) {
    if (fence !== null) { if (/^```/.test(line)) { out.push('<pre><code>' + esc(fence.join('\n')) + '</code></pre>'); fence = null; } else fence.push(line); continue; }
    if (/^```/.test(line)) { flushP(); flushL(); fence = []; continue; }
    let m;
    if ((m = line.match(/^(#{1,6})\s+(.*)$/))) { flushP(); flushL(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); }
    else if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) { flushP(); flushL(); out.push('<hr>'); }
    else if ((m = line.match(/^>\s?(.*)$/))) { flushP(); flushL(); out.push('<blockquote>' + inline(m[1]) + '</blockquote>'); }
    else if ((m = line.match(/^\s*[-*+]\s+(.*)$/))) { flushP(); if (list !== 'ul') { flushL(); out.push('<ul>'); list = 'ul'; } out.push('<li>' + inline(m[1]) + '</li>'); }
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { flushP(); if (list !== 'ol') { flushL(); out.push('<ol>'); list = 'ol'; } out.push('<li>' + inline(m[1]) + '</li>'); }
    else if (!line.trim()) { flushP(); flushL(); }
    else { flushL(); para.push(line.trim()); }
  }
  if (fence) out.push('<pre><code>' + esc(fence.join('\n')) + '</code></pre>');
  flushP(); flushL();
  return out.join('\n');
}
VIEWERS.md = async (file, ctx) => {
  const text = decode(await file.arrayBuffer());
  const box = h('article', { class: 'textview' });
  const render = (raw) => { box.replaceChildren(); if (raw) chunkedText(text, box); else box.innerHTML = mdToHtml(text); };
  let raw = false; render(false);
  const toggle = h('button', { class: 'chip', text: '</>', 'aria-label': 'Voir le texte source', onclick: () => { raw = !raw; toggle.classList.toggle('on', raw); render(raw); } });
  ctx.body.append(box); ctx.tools([toggle, ...fontTools()]);
  const restore = trackScroll(ctx.body, ctx); await restore();
};

/* HTML : aperçu isolé (sans scripts) */
VIEWERS.html = async (file, ctx) => {
  const text = decode(await file.arrayBuffer());
  const frame = h('iframe', { class: 'frame', sandbox: '' });
  frame.srcdoc = text;
  const src = h('div', { class: 'textview hidden' }); chunkedText(text, src);
  let code = false;
  const toggle = h('button', { class: 'chip', text: '</>', 'aria-label': 'Voir le code source', onclick: () => { code = !code; toggle.classList.toggle('on', code); frame.classList.toggle('hidden', code); src.classList.toggle('hidden', !code); } });
  ctx.body.append(frame, src); ctx.tools([toggle]);
};

/* RTF (texte seulement) */
function rtfToText(s) {
  let out = '', depth = 0, skipDepth = -1, i = 0;
  const SKIP = /^(fonttbl|colortbl|stylesheet|info|pict|header|footer|generator|listtable|listoverridetable|revtbl|\*)/;
  while (i < s.length) {
    const c = s[i];
    if (c === '{') { depth++; i++; if (skipDepth < 0) { const m = s.slice(i, i + 20).match(/^\\([a-z*]+)/i); if (m && SKIP.test(m[1])) skipDepth = depth; } }
    else if (c === '}') { if (depth === skipDepth) skipDepth = -1; depth--; i++; }
    else if (c === '\\') {
      const m = s.slice(i).match(/^\\([a-z]+)(-?\d+)? ?|^\\'([0-9a-f]{2})|^\\(.)/i);
      if (!m) { i++; continue; }
      i += m[0].length;
      if (skipDepth >= 0) continue;
      if (m[3]) out += String.fromCharCode(parseInt(m[3], 16));
      else if (m[4]) { if ('\\{}'.includes(m[4])) out += m[4]; }
      else if (m[1] === 'par' || m[1] === 'line') out += '\n';
      else if (m[1] === 'tab') out += '\t';
      else if (m[1] === 'u' && m[2]) { const n = parseInt(m[2], 10); out += String.fromCharCode(n < 0 ? n + 65536 : n); if (s[i] === '?') i++; }
    } else { if (skipDepth < 0 && c !== '\r' && c !== '\n') out += c; i++; }
  }
  return out.replace(/\n{3,}/g, '\n\n').trim();
}
VIEWERS.rtf = async (file, ctx) => {
  const box = h('div', { class: 'textview' });
  chunkedText(rtfToText(decode(await file.arrayBuffer())), box);
  ctx.body.append(box); ctx.tools(fontTools());
};

/* Images */
VIEWERS.img = async (file, ctx, ext) => {
  const type = file.type || (ext === 'svg' ? 'image/svg+xml' : 'image/' + (ext === 'jpg' ? 'jpeg' : ext));
  const url = URL.createObjectURL(new Blob([file], { type }));
  const img = h('img', { src: url, alt: file.name });
  let zoom = 1, natural = 0;
  const wrap = h('div', { class: 'imgview' }, img);
  const apply = () => { img.style.width = Math.round(Math.min(natural, ctx.body.clientWidth - 20) * zoom) + 'px'; };
  img.onload = () => { natural = img.naturalWidth || ctx.body.clientWidth; apply(); };
  const setZ = (z) => { zoom = Math.min(8, Math.max(0.25, z)); apply(); };
  ctx.body.append(wrap);
  ctx.tools([h('button', { class: 'chip', text: '−', onclick: () => setZ(zoom / 1.3) }), h('button', { class: 'chip', text: '+', onclick: () => setZ(zoom * 1.3) })]);
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  ctx.body.style.touchAction = 'pan-x pan-y';
  ctx.body.addEventListener('touchstart', (e) => { if (e.touches.length === 2) pinch = { d: dist(e.touches), z: zoom }; }, { passive: true });
  ctx.body.addEventListener('touchmove', (e) => { if (pinch && e.touches.length === 2) { e.preventDefault(); setZ(pinch.z * dist(e.touches) / pinch.d); } }, { passive: false });
  ctx.body.addEventListener('touchend', () => { pinch = null; });
  return { dispose() { URL.revokeObjectURL(url); ctx.body.style.touchAction = ''; } };
};

/* ---------- Démarrage ---------- */
$('#file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openPicked(f); });
$('#backBtn').addEventListener('click', () => { if (history.state?.viewer) history.back(); else closeViewer(); });
$('#themeHome').addEventListener('click', cycleTheme);
$('#themeView').addEventListener('click', cycleTheme);
window.addEventListener('popstate', () => { if (!$('#viewer').classList.contains('hidden')) closeViewer(); });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) openPicked(f); });
$('#vbody').addEventListener('click', (e) => { const a = e.target.closest('a'); if (a && !/^https?:/.test(a.getAttribute('href') || '')) e.preventDefault(); });
/* Fichiers reçus d'Android (Ouvrir avec / Partager) */
const Incoming = window.Capacitor?.Plugins?.Incoming;
async function checkIncoming() {
  try {
    const r = await Incoming.getPending();
    if (!r) return;
    if (r.error) { toast('Impossible de lire ce fichier'); return; }
    if (!r.path) return;
    const res = await fetch(window.Capacitor.convertFileSrc('file://' + r.path));
    if (!res.ok) throw new Error('lecture impossible');
    const blob = await res.blob();
    await openPicked(new File([blob], r.name, { type: blob.type, lastModified: r.id ? Math.floor(r.id / 1e6) % 1e12 : Date.now() }));
  } catch (e) { toast('Impossible d’ouvrir ce fichier'); }
}
if (Incoming) { Incoming.addListener('incoming', checkIncoming); checkIncoming(); }

history.replaceState(null, '');
renderRecents();
