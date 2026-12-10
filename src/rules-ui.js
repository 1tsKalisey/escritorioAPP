// Ventana «Reglas propias» de un grupo: tipos, extensiones y palabras, con vista previa en vivo.
const bridge = window.api;
const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get('id');

let info = null;
const draft = { receives: [], ext: [], words: [] };

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function normExt(s) {
  const e = s.trim().toLowerCase().replace(/^\*?\.?/, '');
  return e && /^[a-z0-9_\-+.]{1,20}$/.test(e) ? `.${e}` : null;
}
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function renderTypes() {
  const box = $('types');
  box.replaceChildren();
  for (const c of info.categories) {
    const lab = el('label', 'type');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = draft.receives.includes(c);
    cb.onchange = () => {
      draft.receives = cb.checked ? [...draft.receives, c] : draft.receives.filter((x) => x !== c);
      renderTypes();
      preview();
    };
    lab.append(cb, el('span', '', c));
    const owner = info.owners[c];
    if (owner && !cb.checked) lab.append(el('small', '', `en ${owner}`));
    if (owner && cb.checked) lab.append(el('small', 'steal', `se quita de ${owner}`));
    box.append(lab);
  }
}

function renderChips(key, box) {
  box.replaceChildren();
  for (const v of draft[key]) {
    const chip = el('span', 'chip', v);
    const owner = key === 'ext' && info.owners[v];
    if (owner) {
      chip.title = `Ahora está en ${owner}; al guardar pasa a este grupo`;
      chip.classList.add('steal');
    }
    const x = el('button', 'x', '×');
    x.title = 'Quitar';
    x.onclick = () => { draft[key] = draft[key].filter((o) => o !== v); renderChips(key, box); preview(); };
    chip.append(x);
    box.append(chip);
  }
}

function addFrom(input, key) {
  // Las extensiones se separan también por espacios; las palabras solo por comas (pueden ser «league of legends»).
  const parts = input.value.split(key === 'ext' ? /[,;\s]+/ : /[,;]+/).map((s) => s.trim()).filter(Boolean);
  for (const p of parts) {
    const v = key === 'ext' ? normExt(p) : p.slice(0, 60);
    if (!v) continue;
    if (draft[key].some((o) => norm(o) === norm(v))) continue;
    draft[key].push(v);
  }
  input.value = '';
  renderChips(key, $(key === 'ext' ? 'extChips' : 'wordChips'));
  preview();
}

for (const [inputId, key] of [['extInput', 'ext'], ['wordInput', 'words']]) {
  const input = $(inputId);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || (e.key === ',' && key === 'words')) { e.preventDefault(); addFrom(input, key); }
    if (e.key === 'Backspace' && !input.value && draft[key].length) {
      draft[key].pop();
      renderChips(key, $(key === 'ext' ? 'extChips' : 'wordChips'));
      preview();
    }
  });
  input.addEventListener('blur', () => { if (input.value.trim()) addFrom(input, key); });
}

let previewTimer = null;
let lastCount = 0;
function preview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    const list = await bridge.invoke('rules-preview', id, draft);
    lastCount = list.length;
    $('count').textContent = list.length;
    const ul = $('matches');
    ul.replaceChildren();
    if (!list.length) ul.append(el('li', 'empty', 'Nada de lo que hay ahora en el escritorio iría a este grupo.'));
    for (const m of list.slice(0, 200)) {
      const li = el('li');
      li.append(el('span', 'name', m.label), el('span', 'why', m.why));
      ul.append(li);
    }
    $('saveMove').disabled = !list.length || info.locked;
    $('saveMove').textContent = list.length ? `Guardar y mover ya (${list.length})` : 'Guardar y mover ya';
    $('saveMove').title = info.locked ? 'La distribución está bloqueada' : '';
  }, 120);
}

async function save(moveNow) {
  // Lo que quede escrito sin pulsar Intro también cuenta.
  if ($('extInput').value.trim()) addFrom($('extInput'), 'ext');
  if ($('wordInput').value.trim()) addFrom($('wordInput'), 'words');
  const res = await bridge.invoke('rules-save', id, draft, moveNow && lastCount > 0);
  if (res.errors && res.errors.length) alert(`Algunos elementos no se movieron:\n${res.errors.join('\n')}`);
  bridge.send('rules-close');
}

$('save').onclick = () => save(false);
$('saveMove').onclick = () => save(true);
$('cancel').onclick = () => bridge.send('rules-close');
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') bridge.send('rules-close'); });

(async () => {
  info = await bridge.invoke('rules-get', id);
  if (!info) { document.body.textContent = 'Este grupo ya no existe.'; return; }
  document.title = `Reglas de ${info.name}`;
  $('title').textContent = `Reglas de «${info.name}»`;
  $('dot').style.background = info.color;
  document.documentElement.style.setProperty('--accent', info.color);
  draft.receives = [...info.receives];
  draft.ext = [...info.ext];
  draft.words = [...info.words];
  renderTypes();
  renderChips('ext', $('extChips'));
  renderChips('words', $('wordChips'));
  preview();
})();
