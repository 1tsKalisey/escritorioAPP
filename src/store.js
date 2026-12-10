// Grupos, carpetas y registro de movimientos (para poder deshacer).
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const HIDDEN = new Set(['desktop.ini', 'thumbs.db']);
const isHiddenName = (n) => n.startsWith('.') || n.startsWith('~$') || HIDDEN.has(n.toLowerCase());
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const isInside = (child, parent) =>
  path.resolve(child).toLowerCase().startsWith(path.resolve(parent).toLowerCase() + path.sep);

function uniquePath(dir, name) {
  let p = path.join(dir, name);
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  for (let i = 2; ; i++) {
    p = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(p)) return p;
  }
}

function safeFolder(name) {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim() || 'Grupo';
}

function moveFs(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(src, dest, { recursive: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

// Paleta de acentos; cada grupo nuevo toma uno según su nombre.
const PALETTE = ['#ff6b5b', '#ffb547', '#9be15d', '#2dd4bf', '#4cc9f0', '#7c83ff', '#c77dff', '#ff6fb5'];
function colorFor(name) {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function labelOf(name) {
  return name.replace(/\.(lnk|url)$/i, '');
}

class Store {
  constructor(userDataDir, desktopDir) {
    // La configuración vive junto a los grupos (Escritorio\_Grupos\.escritorio-app) y no en AppData:
    // así viaja con las carpetas y la ve igual cualquier proceso que arranque la app.
    this.desktop = desktopDir;
    const dataDir = path.join(desktopDir, '_Grupos', '.escritorio-app');
    this.file = path.join(dataDir, 'config.json');
    this.journalFile = path.join(dataDir, 'movimientos.json');
    const oldFile = path.join(userDataDir, 'config.json');
    const oldJournal = path.join(userDataDir, 'movimientos.json');
    if (!fs.existsSync(this.file) && fs.existsSync(oldFile)) {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.copyFileSync(oldFile, this.file);
      if (fs.existsSync(oldJournal)) fs.copyFileSync(oldJournal, this.journalFile);
    }
    try { this.cfg = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.cfg = null; }
    if (!this.cfg) this.cfg = { root: path.join(desktopDir, '_Grupos'), groups: [], visible: true };
    try { this.journal = JSON.parse(fs.readFileSync(this.journalFile, 'utf8')); } catch { this.journal = []; }
  }

  save() {
    this.ensureRoot();
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.cfg, null, 2));
    fs.writeFileSync(this.journalFile, JSON.stringify(this.journal, null, 2));
  }

  ensureRoot() {
    if (fs.existsSync(this.cfg.root)) return;
    fs.mkdirSync(this.cfg.root, { recursive: true });
    // Oculta la carpeta raíz para que no aparezca como icono en el escritorio.
    execFile('attrib', ['+h', this.cfg.root], () => {});
  }

  group(id) { return this.cfg.groups.find((g) => g.id === id); }
  groupByName(name) { return this.cfg.groups.find((g) => g.name.toLowerCase() === name.toLowerCase()); }
  groupDir(g) { return path.join(this.cfg.root, g.folder); }

  createGroup(name, pos = {}) {
    this.ensureRoot();
    const taken = new Set(this.cfg.groups.map((g) => g.folder.toLowerCase()));
    let folder = safeFolder(name);
    for (let i = 2; taken.has(folder.toLowerCase()); i++) folder = `${safeFolder(name)} (${i})`;
    fs.mkdirSync(path.join(this.cfg.root, folder), { recursive: true });
    const g = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name, folder,
      style: pos.style || 'compact',
      perPage: 3,
      rows: 1,
      color: colorFor(name),
      x: pos.x ?? 16, y: pos.y ?? 16,
    };
    this.cfg.groups.push(g);
    this.save();
    return g;
  }

  updateGroup(id, patch) {
    const g = this.group(id);
    if (!g) return;
    for (const k of ['name', 'style', 'perPage', 'rows', 'cols', 'x', 'y', 'color']) if (k in patch) g[k] = patch[k];
    if (g.style !== 'compact' && g.style !== 'carousel') g.style = 'compact';
    this.save();
  }

  // Primero lo que tiene orden manual (g.order, por nombre); lo demás detrás, por orden alfabético.
  listItems(g) {
    let entries = [];
    try { entries = fs.readdirSync(this.groupDir(g), { withFileTypes: true }); } catch { return []; }
    const rank = new Map((g.order || []).map((n, i) => [n.toLowerCase(), i]));
    const at = (it) => (rank.has(it.name.toLowerCase()) ? rank.get(it.name.toLowerCase()) : Infinity);
    return entries
      .filter((d) => !isHiddenName(d.name))
      .map((d) => ({ name: d.name, label: labelOf(d.name), path: path.join(this.groupDir(g), d.name), isDir: d.isDirectory() }))
      .sort((a, b) => at(a) - at(b) || a.label.localeCompare(b.label, 'es', { sensitivity: 'base' }));
  }

  // Coloca el elemento «name» justo antes de «before» (o al final si no hay before).
  reorder(id, name, before) {
    const g = this.group(id);
    if (!g || name === before) return;
    const names = this.listItems(g).map((it) => it.name).filter((n) => n !== name);
    const i = before ? names.indexOf(before) : -1;
    names.splice(i < 0 ? names.length : i, 0, name);
    g.order = names;
    this.save();
  }

  resetOrder(id) {
    const g = this.group(id);
    if (g) { delete g.order; this.save(); }
  }

  listDir(dir) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
    return entries
      .filter((d) => !isHiddenName(d.name))
      .map((d) => ({ name: d.name, label: labelOf(d.name), path: path.join(dir, d.name), isDir: d.isDirectory() }))
      .filter((it) => !samePath(it.path, this.cfg.root));
  }

  // Mueve src a la carpeta destDir y lo anota en el registro.
  moveTo(src, destDir) {
    if (samePath(path.dirname(src), destDir)) return src;
    if (samePath(src, destDir) || isInside(destDir, src)) throw new Error('No se puede mover una carpeta dentro de sí misma');
    const dest = uniquePath(destDir, path.basename(src));
    moveFs(src, dest);
    this.journal.push({ from: src, to: dest, at: new Date().toISOString() });
    this.save();
    return dest;
  }

  moveIntoGroup(src, id) {
    const g = this.group(id);
    if (!g) throw new Error('Grupo inexistente');
    fs.mkdirSync(this.groupDir(g), { recursive: true });
    return this.moveTo(src, this.groupDir(g));
  }

  isInGroup(p) {
    return this.cfg.groups.some((g) => samePath(path.dirname(p), this.groupDir(g)));
  }

  deleteGroup(id) {
    const g = this.group(id);
    if (!g) return { errors: [] };
    const errors = [];
    for (const it of this.listItems(g)) {
      try { this.moveTo(it.path, this.desktop); } catch (e) { errors.push(`${it.name}: ${e.message}`); }
    }
    if (!errors.length) {
      try { fs.rmdirSync(this.groupDir(g)); } catch { /* quedan ocultos u otros: se deja la carpeta */ }
      this.cfg.groups = this.cfg.groups.filter((x) => x.id !== id);
    }
    this.save();
    return { errors };
  }

  // Devuelve cada elemento a su sitio original, del último movimiento al primero.
  undoAll() {
    let moved = 0;
    const errors = [];
    const pending = [];
    for (const m of [...this.journal].reverse()) {
      if (!fs.existsSync(m.to)) continue;
      try {
        fs.mkdirSync(path.dirname(m.from), { recursive: true });
        const dest = fs.existsSync(m.from) ? uniquePath(path.dirname(m.from), path.basename(m.from)) : m.from;
        moveFs(m.to, dest);
        moved++;
      } catch (e) {
        errors.push(`${path.basename(m.to)}: ${e.message}`);
        pending.unshift(m);
      }
    }
    this.journal = pending;
    this.save();
    return { moved, errors };
  }
}

module.exports = { Store, samePath, isInside, colorFor, PALETTE };
