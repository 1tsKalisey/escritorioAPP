const bridge = window.api;
const $ = (id) => document.getElementById(id);
const DRAG_MIME = 'application/x-desk-paths';
const PALETTE = ['#ff6b5b', '#ffb547', '#9be15d', '#2dd4bf', '#4cc9f0', '#7c83ff', '#c77dff', '#ff6fb5'];

let items = [];
let groups = [];             // grupos que ya existen: { name, color, count }
const extra = new Map();     // grupos nuevos (se crean al mover): nombre -> color
const sel = {};              // ruta -> nombre de grupo
const picked = new Set();    // rutas seleccionadas en el tablero
const icons = new Map();
const glows = new Map();

// ---------- utilidades ----------
function colorFor(name) {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function iconFor(p) {
  if (!icons.has(p)) icons.set(p, bridge.invoke('icon', p));
  return icons.get(p);
}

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
          const sat = (mx - Math.min(d[i], d[i + 1], d[i + 2])) / 255;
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

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function iconImg(it, glowTarget) {
  const im = el('img');
  im.alt = '';
  im.draggable = false;
  if (it.isDir) { im.src = 'folder.svg'; return im; }
  iconFor(it.path).then(async (u) => {
    im.src = u || 'folder.svg';
    if (u && glowTarget) {
      const c = await glowFor(u);
      if (c) glowTarget.style.setProperty('--glow', c);
    }
  });
  return im;
}

function allGroups() {
  const list = groups.map((g) => ({ ...g, isNew: false }));
  for (const [name, color] of extra) {
    if (!list.some((g) => g.name.toLowerCase() === name.toLowerCase())) list.push({ name, color, count: 0, isNew: true });
  }
  return list;
}

// ---------- datos ----------
async function load() {
  const data = await bridge.invoke('desktop-items');
  items = data.items;
  groups = data.groups;
  for (const p of Object.keys(sel)) if (!items.some((i) => i.path === p)) delete sel[p];
  for (const p of [...picked]) if (!items.some((i) => i.path === p)) picked.delete(p);
  render();
}

// ---------- pintado ----------
function render() {
  renderPool();
  renderBuckets();
  renderStatus();
}

function renderPool() {
  const q = $('filter').value.trim().toLowerCase();
  const tiles = $('tiles');
  tiles.replaceChildren();
  const pool = items.filter((it) => !sel[it.path]);
  const visible = pool.filter((it) => !q || it.name.toLowerCase().includes(q));
  $('poolCount').textContent = pool.length;

  if (!pool.length) {
    const e = el('div', 'empty-pool');
    e.append(el('b', '', items.length ? 'Todo asignado' : 'Escritorio despejado'),
      el('span', '', items.length ? 'Pulsa «Ordenar ahora» para mover los elementos a sus grupos.' : 'No queda nada por ordenar.'));
    tiles.append(e);
  }

  visible.forEach((it, i) => {
    const t = el('div', 'tile');
    t.dataset.path = it.path;
    t.title = it.path;
    t.style.setProperty('--i', i);
    if (it.locked) t.classList.add('locked');
    if (picked.has(it.path)) t.classList.add('picked');
    t.draggable = !it.locked;

    const tags = el('div', 'tags');
    if (it.source === 'public') tags.append(el('span', 'tag', 'escritorio público'));
    if (it.locked) tags.append(el('span', 'tag', 'contiene esta app'));
    t.append(el('span', 'badge', '✓'), iconImg(it, t), el('span', 'name', it.label));
    if (tags.childElementCount) t.append(tags);

    t.addEventListener('click', () => {
      if (it.locked) return;
      picked.has(it.path) ? picked.delete(it.path) : picked.add(it.path);
      t.classList.toggle('picked', picked.has(it.path));
      renderBuckets();
      renderStatus();
    });
    t.addEventListener('dragstart', (e) => {
      const paths = picked.has(it.path) ? [...picked] : [it.path];
      e.dataTransfer.setData(DRAG_MIME, JSON.stringify(paths));
      e.dataTransfer.effectAllowed = 'move';
    });
    tiles.append(t);
  });
}

function renderBuckets() {
  const box = $('buckets');
  box.replaceChildren();
  for (const g of allGroups()) {
    const b = el('div', 'bucket');
    b.dataset.name = g.name;
    b.style.setProperty('--accent', g.color);
    if (picked.size) b.classList.add('target');

    const assigned = items.filter((it) => sel[it.path] === g.name);
    const head = el('div', 'bhead');
    const count = el('span', 'bcount');
    if (assigned.length) {
      count.append(el('b', '', `+${assigned.length}`));
      if (g.count) count.append(` · ya tiene ${g.count}`);
    } else {
      count.textContent = g.count ? `${g.count} dentro` : 'vacío';
    }
    const name = el('span', 'bname', g.name);
    head.append(el('span', 'bdot'), name);
    if (g.isNew) head.append(el('span', 'bnew', 'nuevo'));
    head.append(count);
    b.append(head);

    const chips = el('div', 'chips');
    const MAX = 14;
    assigned.slice(0, MAX).forEach((it) => {
      const c = el('span', 'chip');
      c.title = `${it.label} — clic para quitar`;
      c.append(iconImg(it));
      c.addEventListener('click', (e) => { e.stopPropagation(); delete sel[it.path]; render(); });
      chips.append(c);
    });
    if (assigned.length > MAX) chips.append(el('span', 'chip more', `+${assigned.length - MAX}`));
    b.append(chips);

    b.addEventListener('click', () => { if (picked.size) assign([...picked], g.name); });
    b.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
      e.preventDefault();
      b.classList.add('drop');
    });
    b.addEventListener('dragleave', (e) => { if (!b.contains(e.relatedTarget)) b.classList.remove('drop'); });
    b.addEventListener('drop', (e) => {
      e.preventDefault();
      b.classList.remove('drop');
      try { assign(JSON.parse(e.dataTransfer.getData(DRAG_MIME)), g.name); } catch { /* datos ajenos */ }
    });
    box.append(b);
  }
}

function renderStatus() {
  const n = Object.keys(sel).length;
  const m = new Set(Object.values(sel)).size;
  const st = $('status');
  st.className = 'status';
  st.replaceChildren();
  if (n) {
    st.append(el('b', '', String(n)), ` elemento${n === 1 ? '' : 's'} listo${n === 1 ? '' : 's'} para `, el('b', '', String(m)), ` grupo${m === 1 ? '' : 's'}`);
  } else {
    st.textContent = 'Selecciona elementos y pulsa un grupo, o arrástralos encima.';
  }
  $('apply').disabled = n === 0;
  const hint = $('hint');
  hint.textContent = picked.size ? `${picked.size} seleccionado${picked.size === 1 ? '' : 's'} · pulsa un grupo` : '';
  hint.classList.toggle('active', picked.size > 0);
}

// ---------- asignar con vuelo ----------
function assign(paths, groupName, stagger = 18) {
  const valid = paths.filter((p) => items.some((it) => it.path === p && !it.locked));
  if (!valid.length) return;
  const flyers = [];
  for (const p of valid.slice(0, 60)) {
    const img = document.querySelector(`.tile[data-path="${CSS.escape(p)}"] img`);
    if (!img || !img.src) continue;
    const r = img.getBoundingClientRect();
    const f = el('img', 'flyer');
    f.src = img.src;
    f.style.left = r.left + 'px';
    f.style.top = r.top + 'px';
    document.body.append(f);
    flyers.push({ f, r });
  }
  for (const p of valid) { sel[p] = groupName; picked.delete(p); }
  render();

  const bucket = document.querySelector(`.bucket[data-name="${CSS.escape(groupName)}"]`);
  if (!bucket) { flyers.forEach(({ f }) => f.remove()); return; }
  bucket.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const br = bucket.getBoundingClientRect();
  const tx = br.left + 26, ty = br.top + br.height / 2 - 20;
  flyers.forEach(({ f, r }, i) => {
    const dx = tx - r.left, dy = ty - r.top;
    const lift = Math.min(-60, dy * 0.3 - 80);
    f.animate([
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 + lift}px) scale(1.15) rotate(${i % 2 ? 10 : -10}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.35)`, opacity: 0.2 },
    ], { duration: 650, delay: i * stagger, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' })
      .finished.then(() => {
        f.remove();
        const b = document.querySelector(`.bucket[data-name="${CSS.escape(groupName)}"]`);
        if (b) { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
      });
  });
}

// ---------- diálogo ----------
function ask(title, text, okLabel) {
  return new Promise((resolve) => {
    $('modalTitle').textContent = title;
    $('modalText').textContent = text;
    $('modalOk').firstElementChild.textContent = okLabel;
    $('modal').hidden = false;
    $('modalOk').focus();
    const done = (v) => {
      $('modal').hidden = true;
      $('modalOk').onclick = $('modalCancel').onclick = null;
      document.removeEventListener('keydown', onKey);
      resolve(v);
    };
    const onKey = (e) => { if (e.key === 'Escape') done(false); };
    document.addEventListener('keydown', onKey);
    $('modalOk').onclick = () => done(true);
    $('modalCancel').onclick = () => done(false);
  });
}

function toast(text) {
  const t = $('toast');
  t.replaceChildren(el('span', 'check', '✓'), el('span', '', text));
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3200);
}

// ---------- acciones ----------
$('filter').oninput = renderPool;

$('suggest').onclick = () => {
  const byGroup = new Map();
  for (const it of items) {
    if (it.locked || sel[it.path]) continue;
    if (!byGroup.has(it.suggest)) byGroup.set(it.suggest, []);
    byGroup.get(it.suggest).push(it.path);
  }
  let delay = 0;
  for (const [name, paths] of byGroup) {
    if (!groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) extra.set(name, colorFor(name));
    setTimeout(() => assign(paths, name, 30), delay);
    delay += 140;
  }
  if (!byGroup.size) renderBuckets();
};

$('selAll').onclick = () => {
  const q = $('filter').value.trim().toLowerCase();
  for (const it of items) if (!it.locked && !sel[it.path] && (!q || it.name.toLowerCase().includes(q))) picked.add(it.path);
  render();
};

$('clear').onclick = () => {
  for (const k of Object.keys(sel)) delete sel[k];
  picked.clear();
  render();
};

$('newForm').onsubmit = (e) => {
  e.preventDefault();
  const name = $('newName').value.trim();
  if (!name) return;
  if (!allGroups().some((g) => g.name.toLowerCase() === name.toLowerCase())) extra.set(name, colorFor(name));
  $('newName').value = '';
  if (picked.size) assign([...picked], name);
  else renderBuckets();
};

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('modal').hidden && picked.size) { picked.clear(); render(); }
});

$('apply').onclick = async () => {
  const plan = Object.entries(sel).map(([path, group]) => ({ path, group }));
  const nGroups = new Set(plan.map((p) => p.group)).size;
  const ok = await ask(
    `¿Mover ${plan.length} elemento${plan.length === 1 ? '' : 's'}?`,
    `Irán a ${nGroups} grupo${nGroups === 1 ? '' : 's'} en tu escritorio.\nNo se borra nada: puedes deshacerlo desde el icono de la bandeja.`,
    'Ordenar',
  );
  if (!ok) return;
  $('apply').disabled = true;
  const res = await bridge.invoke('apply-plan', plan);
  for (const k of Object.keys(sel)) delete sel[k];
  extra.clear();
  await load();
  if (res.moved) toast(`${res.moved} elemento${res.moved === 1 ? '' : 's'} ordenado${res.moved === 1 ? '' : 's'}`);
  if (res.errors.length) {
    const st = $('status');
    st.className = 'status err';
    st.textContent = `No se pudieron mover:\n${res.errors.join('\n')}`;
  }
};

bridge.on('changed', load);
document.body.classList.add('intro');
load().then(() => setTimeout(() => document.body.classList.remove('intro'), 1500));
