// Auto-orden: lo que aparece nuevo en el escritorio va solo al grupo que recibe su tipo.
// Solo actúa sobre elementos nuevos (no sobre lo que ya estaba al arrancar o al activarlo),
// espera a que el archivo deje de cambiar y no toca carpetas ni archivos recién creados a mano.
const fs = require('fs');
const path = require('path');
const { Notification } = require('electron');
const { samePath, isInside } = require('./store');

const CATEGORIES = ['Documentos', 'Imágenes', 'Comprimidos', 'Juegos', 'Aplicaciones', 'Otros'];
const TEMP_EXT = ['.crdownload', '.part', '.partial', '.tmp', '.download', '.opdownload'];
// «Nueva carpeta», «Nuevo documento de texto.txt», «New folder»…: el usuario los está creando a mano.
const TEMPLATE_NAME = /^(nuev[oa]|new)\b/i;
const STABLE_MS = 4000;
const TICK_MS = 1500;

function createAutoSort({ store, suggest, appPath, changed }) {
  let known = new Set();
  const pending = new Map();
  const notes = [];
  let timer = null;

  const key = (p) => path.resolve(p).toLowerCase();

  function snapshot() {
    known = new Set(store.listDir(store.desktop).map((i) => key(i.path)));
    pending.clear();
  }

  function remember(p) { known.add(key(p)); }

  function receivesOf(g) {
    if (Array.isArray(g.receives)) return g.receives;
    const match = CATEGORIES.find((c) => c.toLowerCase() === g.name.toLowerCase());
    return match ? [match] : [];
  }

  function groupFor(category) {
    return store.cfg.groups.find((g) => receivesOf(g).includes(category));
  }

  // Un tipo solo puede ir a un grupo: al marcarlo en uno se quita de los demás.
  function setReceives(groupId, category, on) {
    for (const g of store.cfg.groups) {
      const list = receivesOf(g).filter((c) => c !== category);
      if (g.id === groupId && on) list.push(category);
      g.receives = list;
    }
    store.save();
  }

  function schedule() {
    if (store.cfg.autoSort && !timer) timer = setTimeout(tick, TICK_MS);
  }

  function tick() {
    timer = null;
    if (!store.cfg.autoSort) { pending.clear(); return; }
    const now = Date.now();
    const ready = [];
    const present = new Set();

    for (const it of store.listDir(store.desktop)) {
      const k = key(it.path);
      present.add(k);
      if (known.has(k)) continue;
      const ext = path.extname(it.name).toLowerCase();
      const ownApp = samePath(it.path, appPath) || isInside(appPath, it.path);
      if (it.isDir || TEMP_EXT.includes(ext) || TEMPLATE_NAME.test(it.name) || ownApp) { known.add(k); continue; }

      let st;
      try { st = fs.statSync(it.path); } catch { continue; }
      const prev = pending.get(k);
      if (!prev || prev.size !== st.size || prev.mtime !== st.mtimeMs) {
        pending.set(k, { size: st.size, mtime: st.mtimeMs, since: now });
        continue;
      }
      if (now - prev.since < STABLE_MS) continue;
      pending.delete(k);
      known.add(k);
      if (st.size > 0) ready.push(it); // vacío y quieto: lo creó el usuario a mano
    }
    for (const k of pending.keys()) if (!present.has(k)) pending.delete(k);

    const moved = [];
    for (const it of ready) {
      const category = suggest(it);
      const g = groupFor(category);
      if (!g) continue;
      try {
        const dest = store.moveIntoGroup(it.path, g.id);
        moved.push({ label: it.label, group: g.name, dest });
      } catch (e) {
        // Abierto o en uso: se reintenta en la siguiente vuelta.
        known.delete(key(it.path));
        pending.set(key(it.path), { size: -1, mtime: 0, since: now });
      }
    }
    if (moved.length) { changed(); notify(moved); }
    if (pending.size) timer = setTimeout(tick, TICK_MS);
  }

  function undo(moved) {
    for (const m of moved) {
      try { remember(store.moveTo(m.dest, store.desktop)); } catch { /* ya no está */ }
    }
    changed();
  }

  function notify(moved) {
    if (process.env.ESCRITORIO_SMOKE) { console.log('[smoke] aviso:', moved.map((m) => `${m.label} → ${m.group}`).join(', ')); return; }
    if (!Notification.isSupported()) return;
    const one = moved.length === 1;
    const n = new Notification({
      title: one ? `${moved[0].label} → ${moved[0].group}` : `${moved.length} elementos ordenados`,
      body: (one ? '' : moved.slice(0, 4).map((m) => `${m.label} → ${m.group}`).join('\n') + '\n')
        + `Haz clic aquí para devolver${one ? 'lo' : 'los'} al escritorio.`,
      silent: true,
    });
    n.on('click', () => undo(moved));
    n.show();
    notes.push(n);                 // referencia viva para que el clic siga funcionando
    if (notes.length > 10) notes.shift();
  }

  // Resumen al activar: qué tipo va a qué grupo y qué tipos se quedan en el escritorio.
  function summary() {
    const lines = [];
    const missing = [];
    for (const c of CATEGORIES) {
      const g = groupFor(c);
      if (g) lines.push(`${c} → ${g.name}`); else missing.push(c);
    }
    return { lines, missing };
  }

  return { snapshot, remember, schedule, tick, receivesOf, setReceives, summary, CATEGORIES };
}

module.exports = { createAutoSort, CATEGORIES };
