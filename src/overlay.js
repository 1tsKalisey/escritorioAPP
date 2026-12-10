const bridge = window.api;
const root = document.getElementById('root');
const ITEM_MIME = 'application/x-desk-item';
const SVG_NS = 'http://www.w3.org/2000/svg';

let groups = [];
const openGroups = new Set();   // grupos compactos desplegados
const justOpened = new Set();   // para animar solo al abrir, no en cada refresco
const page = {};                // página actual de cada carrusel
let ignoring = true;
let dragging = false;
let pendingRefresh = false;
let firstRender = true;
let locked = false;
let stateLoaded = false;
const icons = new Map();
const glows = new Map();

function iconFor(p) {
  if (!icons.has(p)) icons.set(p, bridge.invoke('icon', p));
  return icons.get(p);
}

// Color dominante del icono, para que cada elemento brille con su propio color.
function glowFor(url) {
  if (glows.has(url)) return glows.get(url);
  const pr = new Promise((resolve) => {
    const im = new Image();
    im.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 12;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(im, 0, 0, 12, 12);
        const d = ctx.getImageData(0, 0, 12, 12).data;
        let r = 0, g = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 128) continue;
          const mx = Math.max(d[i], d[i + 1], d[i + 2]);
          const mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const sat = (mx - mn) / 255;
          const wt = (0.08 + sat * sat * 4) * (mx / 255);
          r += d[i] * wt; g += d[i + 1] * wt; b += d[i + 2] * wt; w += wt;
        }
        resolve(w > 0.5 ? `rgb(${(r / w) | 0}, ${(g / w) | 0}, ${(b / w) | 0})` : null);
      } catch { resolve(null); }
    };
    im.onerror = () => resolve(null);
    im.src = url;
  });
  glows.set(url, pr);
  return pr;
}

// La ventana ocupa toda la pantalla; solo captura el ratón encima de un grupo.
function setIgnore(v) {
  if (v === ignoring) return;
  ignoring = v;
  bridge.send('set-ignore', v);
}
document.addEventListener('mousemove', (e) => { if (!dragging) setIgnore(!e.target.closest('.group')); });
document.addEventListener('mouseleave', () => { if (!dragging) setIgnore(true); });

async function refresh() {
  if (dragging || document.querySelector('.title[contenteditable="true"]')) { pendingRefresh = true; return; }
  pendingRefresh = false;
  const s = await bridge.invoke('state');
  if (stateLoaded && s.locked !== locked) lockPill(s.locked);
  stateLoaded = true;
  locked = s.locked;
  groups = s.groups;
  render();
}

// ---------- bloqueo ----------
function lockSvg(open) {
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  const body = document.createElementNS(SVG_NS, 'rect');
  for (const [k, v] of Object.entries({ x: 3.5, y: 7, width: 9, height: 7, rx: 1.8, fill: 'currentColor' })) body.setAttribute(k, v);
  const shackle = document.createElementNS(SVG_NS, 'path');
  shackle.setAttribute('d', open ? 'M5.5 7V5a2.5 2.5 0 0 1 4.9-.7' : 'M5.5 7V5a2.5 2.5 0 0 1 5 0v2');
  for (const [k, v] of Object.entries({ fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round' })) shackle.setAttribute(k, v);
  s.append(shackle, body);
  return s;
}

// Aviso breve abajo al bloquear o desbloquear (sobre todo con Ctrl+Alt+L).
function lockPill(isLocked) {
  document.querySelector('.lockpill')?.remove();
  const p = el('div', `lockpill${isLocked ? ' on' : ''}`);
  p.append(lockSvg(!isLocked), el('span', '', isLocked ? 'Distribución bloqueada' : 'Distribución desbloqueada'));
  document.body.append(p);
  setTimeout(() => p.classList.add('out'), 1600);
  setTimeout(() => p.remove(), 2000);
}

// Sacudida y candado cuando se intenta mover algo estando bloqueado.
function nudge(box) {
  box.classList.remove('nudge');
  void box.offsetWidth;
  box.classList.add('nudge');
  setTimeout(() => box.classList.remove('nudge'), 600);
}
bridge.on('changed', refresh);
bridge.on('rename', (id) => startRename(id));

function closeAll() {
  if (!openGroups.size) return;
  for (const box of root.querySelectorAll('.group.open')) box.classList.add('closing');
  setTimeout(() => { openGroups.clear(); render(); }, 170);
}
window.addEventListener('blur', closeAll);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });

function toggle(g, box) {
  if (openGroups.has(g.id)) {
    box.classList.add('closing');
    setTimeout(() => { openGroups.delete(g.id); render(); }, 170);
  } else {
    openGroups.add(g.id);
    justOpened.add(g.id);
    render();
  }
}

// ---------- utilidades DOM ----------
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function img(p, cls, isDir, glowTarget) {
  const i = el('img', cls);
  i.alt = '';
  i.draggable = false;
  if (isDir) { i.src = 'folder.svg'; return i; }
  iconFor(p).then(async (u) => {
    if (!u) { i.src = 'folder.svg'; return; }
    i.src = u;
    if (glowTarget) {
      const c = await glowFor(u);
      if (c) glowTarget.style.setProperty('--glow', c);
    }
  });
  return i;
}

function chevronSvg(dir) {
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', dir < 0 ? 'M10 3 5 8l5 5' : 'M6 3l5 5-5 5');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '1.8');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  s.append(p);
  return s;
}

const plural = (n) => `${n} elemento${n === 1 ? '' : 's'}`;

// ---------- elementos ----------
function itemEl(it, g, idx) {
  const d = el('div', 'item');
  d.title = it.name;
  d.draggable = !locked;
  d.dataset.path = it.path;
  d.style.setProperty('--i', idx);
  d.append(img(it.path, 'icon', it.isDir, d), el('span', 'label', it.label));
  d.addEventListener('dblclick', () => {
    d.classList.remove('launch');
    void d.offsetWidth;
    d.classList.add('launch');
    setTimeout(() => d.classList.remove('launch'), 700);
    bridge.invoke('open', it.path);
  });
  d.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); bridge.send('item-menu', it.path, g.id); });
  d.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData(ITEM_MIME, it.path);
    e.dataTransfer.effectAllowed = 'move';
    requestAnimationFrame(() => d.classList.add('dragged'));
  });
  d.addEventListener('dragend', () => d.classList.remove('dragged'));
  return d;
}

function grid(g) {
  const body = el('div', 'grid');
  if (justOpened.has(g.id)) { body.classList.add('anim'); justOpened.delete(g.id); }
  const n = g.items.length;
  const cols = g.cols || Math.min(8, Math.max(3, Math.ceil(Math.sqrt(n * 2))));
  body.style.gridTemplateColumns = `repeat(${cols}, 80px)`;
  if (!n) body.append(el('div', 'empty', 'Suelta archivos aquí'));
  g.items.forEach((it, i) => body.append(itemEl(it, g, i)));
  return body;
}

function carousel(g) {
  const per = g.perPage || 3;
  const rows = g.rows || 1;
  const size = per * rows;
  const pages = Math.max(1, Math.ceil(g.items.length / size));
  page[g.id] = Math.min(page[g.id] || 0, pages - 1);

  const wrap = el('div', 'carousel');
  const row = el('div', 'carousel-row');
  const prev = el('button', 'nav');
  const next = el('button', 'nav');
  prev.append(chevronSvg(-1));
  next.append(chevronSvg(1));
  prev.title = 'Anterior';
  next.title = 'Siguiente';

  const viewport = el('div', 'viewport');
  viewport.style.width = `${per * 80 + (per - 1) * 6 + 16}px`;
  const track = el('div', 'track');
  if (!g.items.length) track.append(el('div', 'empty', 'Suelta archivos aquí'));
  // Cada página es una rejilla de «per» columnas por «rows» filas.
  for (let p = 0; p * size < g.items.length; p++) {
    const sheet = el('div', 'sheet');
    sheet.style.gridTemplateColumns = `repeat(${per}, 80px)`;
    g.items.slice(p * size, (p + 1) * size).forEach((it, j) => sheet.append(itemEl(it, g, p * size + j)));
    track.append(sheet);
  }
  viewport.append(track);

  const dots = el('div', 'dots');
  for (let i = 0; i < pages; i++) dots.append(el('span', 'dot'));

  // El desplazamiento se mide en el DOM, así no depende de anchos fijos.
  const apply = (animate) => {
    const p = page[g.id];
    const first = track.children[0];
    const target = track.children[p];
    const offset = first && target ? target.offsetLeft - first.offsetLeft : 0;
    if (!animate) track.style.transition = 'none';
    track.style.transform = `translateX(${-offset}px)`;
    if (!animate) { void track.offsetWidth; track.style.transition = ''; }
    prev.disabled = p === 0;
    next.disabled = p >= pages - 1;
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i === p));
  };
  const go = (np) => {
    if (np < 0 || np >= pages || np === page[g.id]) return;
    page[g.id] = np;
    apply(true);
  };
  prev.onclick = () => go(page[g.id] - 1);
  next.onclick = () => go(page[g.id] + 1);
  // Al arrastrar un icono sobre una flecha, el carrusel pasa de página para poder soltarlo allí.
  let dragFlip = 0;
  for (const [b, dir] of [[prev, -1], [next, 1]]) {
    b.addEventListener('dragover', () => {
      const now = Date.now();
      if (now - dragFlip < 650) return;
      dragFlip = now;
      go(page[g.id] + dir);
    });
  }
  let wheelLock = 0;
  row.addEventListener('wheel', (e) => {
    e.preventDefault();
    const now = Date.now();
    if (now - wheelLock < 280) return;
    wheelLock = now;
    go(page[g.id] + (e.deltaY > 0 || e.deltaX > 0 ? 1 : -1));
  }, { passive: false });

  row.append(prev, viewport, next);
  wrap.append(row);
  if (pages > 1) wrap.append(dots);
  requestAnimationFrame(() => apply(false));
  return wrap;
}

// ---------- cabecera: arrastrar, abrir, renombrar ----------
function wireHead(head, box, g) {
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || head.querySelector('[contenteditable="true"]')) return;
    const sx = e.clientX, sy = e.clientY, ox = g.x, oy = g.y;
    let moved = false;
    let blocked = false;
    dragging = true;
    try { head.setPointerCapture(e.pointerId); } catch { /* evento sintético */ }

    const move = (ev) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (locked) {
        if (!blocked) { blocked = true; nudge(box); }
        return;
      }
      if (!moved) { box.classList.remove('enter'); box.classList.add('dragging'); }
      moved = true;
      g.x = Math.max(0, Math.min(innerWidth - box.offsetWidth, ox + dx));
      g.y = Math.max(0, Math.min(innerHeight - box.offsetHeight, oy + dy));
      box.style.left = g.x + 'px';
      box.style.top = g.y + 'px';
    };
    const up = () => {
      head.removeEventListener('pointermove', move);
      head.removeEventListener('pointerup', up);
      head.removeEventListener('pointercancel', up);
      dragging = false;
      box.classList.remove('dragging');
      if (moved) {
        g.x = Math.round(g.x / 4) * 4;
        g.y = Math.round(g.y / 4) * 4;
        bridge.invoke('update-group', g.id, { x: g.x, y: g.y });
      } else if (g.style === 'compact' && !blocked) {
        toggle(g, box);
      }
      if (pendingRefresh) refresh();
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
    head.addEventListener('pointercancel', up);
  });
}

// Dónde caería un icono soltado en (x, y): delante de qué elemento del grupo.
function dropSlot(box, e) {
  const target = e.target.closest && e.target.closest('.item');
  if (!target || !box.contains(target)) return null;
  const items = [...box.querySelectorAll('.item')];
  const r = target.getBoundingClientRect();
  const after = e.clientX > r.left + r.width / 2;
  const before = after ? items[items.indexOf(target) + 1] : target;
  return { target, after, before: before ? before.dataset.path : null };
}

function clearMarks(box) {
  box.querySelectorAll('.insert-before, .insert-after').forEach((x) => x.classList.remove('insert-before', 'insert-after'));
}

function wireDrop(box, g) {
  box.addEventListener('dragover', (e) => {
    const t = e.dataTransfer.types;
    if (locked) return;
    if (t.includes(ITEM_MIME) || t.includes('Files')) {
      e.preventDefault();
      box.classList.add('drop');
      clearMarks(box);
      const slot = t.includes(ITEM_MIME) ? dropSlot(box, e) : null;
      if (slot) slot.target.classList.add(slot.after ? 'insert-after' : 'insert-before');
    }
  });
  box.addEventListener('dragenter', () => { if (locked) nudge(box); });
  box.addEventListener('dragleave', (e) => {
    if (!box.contains(e.relatedTarget)) { box.classList.remove('drop'); clearMarks(box); }
  });
  box.addEventListener('drop', async (e) => {
    e.preventDefault();
    box.classList.remove('drop');
    clearMarks(box);
    const p = e.dataTransfer.getData(ITEM_MIME);
    if (p) {
      const slot = dropSlot(box, e);
      // Sin icono debajo: al final si es otro grupo; en el propio grupo no cambia nada.
      if (!slot && g.items.some((it) => it.path === p)) return;
      return bridge.invoke('move-item', p, g.id, slot ? slot.before : null);
    }
    const paths = [...e.dataTransfer.files].map((f) => bridge.pathFor(f)).filter(Boolean);
    if (paths.length) bridge.invoke('drop-files', paths, g.id);
  });
}

function startRename(id) {
  const title = root.querySelector(`.group[data-id="${id}"] .title`);
  const g = groups.find((x) => x.id === id);
  if (!title || !g || locked) return;
  setIgnore(false);
  title.contentEditable = 'true';
  title.focus();
  document.getSelection().selectAllChildren(title);
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    title.removeEventListener('keydown', onKey);
    title.contentEditable = 'false';
    const name = title.textContent.trim();
    if (save && name && name !== g.name) { g.name = name; bridge.invoke('update-group', id, { name }); }
    title.textContent = g.name;
    if (pendingRefresh) refresh();
  };
  const onKey = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.stopPropagation(); finish(false); }
  };
  title.addEventListener('keydown', onKey);
  title.addEventListener('blur', () => finish(true), { once: true });
}

// Si un grupo desplegado se sale de la pantalla, se desplaza solo mientras está abierto.
function clampOpen() {
  for (const box of root.querySelectorAll('.group')) {
    const left = box.offsetLeft, topPx = box.offsetTop;
    if (left + box.offsetWidth > innerWidth - 4) box.style.left = Math.max(0, innerWidth - box.offsetWidth - 4) + 'px';
    if (topPx + box.offsetHeight > innerHeight - 4) box.style.top = Math.max(0, innerHeight - box.offsetHeight - 4) + 'px';
  }
}

// ---------- pintado ----------
function header(g) {
  const head = el('div', 'head');
  const text = el('div', 'text');
  text.append(el('span', 'title', g.name), el('span', 'sub', plural(g.items.length)));
  if (g.style === 'compact') {
    const stack = el('div', 'stack');
    const preview = g.items.slice(0, 3);
    if (!preview.length) stack.append(img(null, '', true));
    // orden de pintado: los de los lados detrás, el primero delante
    const order = preview.length === 3 ? [preview[1], preview[2], preview[0]] : preview.slice().reverse();
    for (const it of order) stack.append(img(it.path, '', it.isDir));
    head.append(stack, text, el('span', 'chev'));
  } else {
    head.append(el('span', 'accent-bar'), text);
  }
  return head;
}

function render() {
  root.replaceChildren();
  root.classList.toggle('locked', locked);
  groups.forEach((g, idx) => {
    const isOpen = g.style === 'compact' && openGroups.has(g.id);
    const box = el('div', `group ${g.style}${isOpen ? ' open' : ''}`);
    if (firstRender) {
      box.classList.add('enter');
      box.style.setProperty('--d', idx);
      box.addEventListener('animationend', () => box.classList.remove('enter'), { once: true });
    }
    box.dataset.id = g.id;
    box.style.setProperty('--accent', g.color);
    box.style.left = g.x + 'px';
    box.style.top = g.y + 'px';

    const head = header(g);
    const lock = el('span', 'lockmark');
    lock.append(lockSvg(false));
    box.append(head, lock);
    if (g.style === 'carousel') box.append(carousel(g));
    else if (isOpen) box.append(grid(g));

    wireHead(head, box, g);
    wireDrop(box, g);
    box.addEventListener('contextmenu', (e) => { e.preventDefault(); bridge.send('group-menu', g.id); });
    root.append(box);
  });
  if (groups.length) firstRender = false;
  requestAnimationFrame(clampOpen);
}

// Avisa cuando el primer dibujado ya está en pantalla (dos fotogramas después).
refresh().finally(() => requestAnimationFrame(() => requestAnimationFrame(() => bridge.send('painted'))));
