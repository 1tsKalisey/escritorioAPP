const { app, BrowserWindow, ipcMain, screen, shell, Tray, Menu, nativeImage, dialog, globalShortcut, crashReporter } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { Store, samePath, isInside, colorFor, PALETTE } = require('./store');
const native = require('./native');
const { iconFor } = require('./icons');
const { createAutoSort } = require('./autosort');
const { createRules } = require('./rules');

// Modo prueba: ESCRITORIO_DIR apunta a una carpeta falsa en lugar del escritorio real.
const TEST_DIR = process.env.ESCRITORIO_DIR ? path.resolve(process.env.ESCRITORIO_DIR) : null;
if (TEST_DIR) app.setPath('userData', path.join(path.dirname(TEST_DIR), 'escritorio-userdata'));

// Si ya hay una abierta, esta se cierra al momento (código 0: el vigilante no la relanza).
if (!app.requestSingleInstanceLock()) app.exit(0);

// Volcados de fallos nativos en %APPDATA%\escritorio-app\Crashpad (no se envían a ningún sitio).
crashReporter.start({ uploadToServer: false });

// Menos RAM y nada de GPU: la capa es casi estática y se pinta de sobra por software. Así no comparte
// la tarjeta con los juegos ni muere si el driver gráfico se reinicia. ESCRITORIO_GPU=1 la vuelve a usar.
if (!process.env.ESCRITORIO_GPU) app.disableHardwareAcceleration();
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=256');

let store, overlay, organizer, tray, auto, rules;
const rulesWins = new Map(); // id de grupo → ventana de reglas
const iconCache = new Map();
let watchers = [];
let changeTimer = null;

const preload = path.join(__dirname, 'preload.js');

// ---------- registro de arranque ----------
// Justo tras encender el PC la composición de ventanas transparentes puede no estar lista y la capa
// se ve gris. Se apunta cada paso en _Grupos\.escritorio-app\arranque.log para saber qué pasó.
const T0 = Date.now();
const BOOT = os.uptime() < 180; // la app se abrió en los 3 primeros minutos tras encender
let bootLines = [`--- ${new Date().toISOString()} · encendido hace ${Math.round(os.uptime())} s`];
function bootLog(msg) {
  const line = `+${((Date.now() - T0) / 1000).toFixed(1)} s ${msg}`;
  if (!store) { bootLines.push(line); return; }
  try {
    const f = path.join(path.dirname(store.file), 'arranque.log');
    let old = '';
    try { old = fs.readFileSync(f, 'utf8'); } catch { /* primera vez */ }
    if (old.length > 60000) old = old.slice(-30000);
    fs.writeFileSync(f, old + [...bootLines, line].join('\n') + '\n');
    bootLines = [];
  } catch { /* el registro nunca debe romper la app */ }
}
app.on('child-process-gone', (_e, d) => bootLog(`proceso ${d.type} terminado: ${d.reason} (${d.exitCode})`));
app.on('before-quit', () => bootLog('cerrando (before-quit)'));
process.on('uncaughtException', (e) => bootLog(`error no capturado: ${e && e.stack ? e.stack : e}`));
process.on('unhandledRejection', (e) => bootLog(`promesa rechazada: ${e && e.stack ? e.stack : e}`));

// Si el proceso que pinta una ventana muere (falta de memoria, fallo…), se apunta y la capa se recarga.
let overlayCrashes = [];
app.on('render-process-gone', (_e, wc, d) => {
  const isOverlay = overlay && !overlay.isDestroyed() && wc === overlay.webContents;
  bootLog(`ventana ${isOverlay ? 'de la capa' : 'secundaria'} caída: ${d.reason} (${d.exitCode})`);
  if (!isOverlay || d.reason === 'clean-exit') return;
  const now = Date.now();
  overlayCrashes = overlayCrashes.filter((t) => now - t < 60000);
  overlayCrashes.push(now);
  // Tras varias caídas seguidas, se espera un poco más para no entrar en bucle.
  setTimeout(() => { if (overlay && !overlay.isDestroyed()) overlay.webContents.reload(); }, overlayCrashes.length > 3 ? 30000 : 1000);
});

// Memoria de todos los procesos cada 30 min: si algo crece sin parar, se verá en el registro.
function memLog() {
  const m = app.getAppMetrics();
  const mb = (k) => Math.round(k / 1024);
  const total = m.reduce((a, p) => a + (p.memory.privateBytes || 0), 0);
  bootLog(`memoria ${mb(total)} MB (${m.map((p) => `${p.type} ${mb(p.memory.privateBytes || 0)}`).join(', ')})`);
}

// La capa solo se enseña cuando ya ha pintado y, si el PC acaba de encenderse, tras un margen extra.
const gate = { painted: false, settled: false, open: false };
function tryShowOverlay() {
  if (gate.open || !gate.painted || !gate.settled || !overlay || overlay.isDestroyed()) return;
  gate.open = true;
  bootLog(`capa lista · GPU ${JSON.stringify(app.getGPUFeatureStatus().gpu_compositing)}`);
  if (store.cfg.visible) { overlay.showInactive(); bootLog('capa mostrada'); }
  if (oldOverlay && !oldOverlay.isDestroyed()) oldOverlay.destroy();
  oldOverlay = null;
}

// Si la capa se crea mientras Windows aún arranca, puede quedarse gris aunque ya haya pintado; al
// volver a crearla sale transparente. Tras encender el PC se rehace en segundo plano un par de veces:
// la nueva se enseña cuando ya está pintada y entonces se cierra la vieja, sin parpadeo.
let oldOverlay = null;
function rebuildOverlay(why) {
  if (!overlay || overlay.isDestroyed() || oldOverlay) return;
  bootLog(`rehaciendo la capa (${why})`);
  oldOverlay = overlay;
  gate.painted = false;
  gate.open = false;
  createOverlay();
  setTimeout(() => { if (!gate.painted) { gate.painted = true; tryShowOverlay(); } }, 20000);
}

function desktopSources() {
  const list = [{ dir: store.desktop, source: 'user' }];
  if (!TEST_DIR && process.env.PUBLIC) list.push({ dir: path.join(process.env.PUBLIC, 'Desktop'), source: 'public' });
  return list;
}

// ---------- notificaciones de cambios ----------
function notifyChanged() {
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    for (const w of [overlay, organizer]) if (w && !w.isDestroyed()) w.webContents.send('changed');
  }, 150);
}

function setupWatchers() {
  for (const w of watchers) w.close();
  watchers = [];
  const dirs = [...desktopSources().map((s) => s.dir), ...store.cfg.groups.map((g) => store.groupDir(g))];
  for (const d of dirs) {
    const isDesktop = samePath(d, store.desktop);
    const onChange = () => { notifyChanged(); if (isDesktop && auto) auto.schedule(); };
    try { watchers.push(fs.watch(d, onChange)); } catch { /* carpeta inexistente */ }
  }
}

function changed() {
  setupWatchers();
  notifyChanged();
  buildTrayMenu();
}

// ---------- ventanas ----------
function createOverlay() {
  const wa = screen.getPrimaryDisplay().workArea;
  overlay = new BrowserWindow({
    ...wa,
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, type: 'toolbar', show: false,
    webPreferences: { preload, spellcheck: false },
  });
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.loadFile(path.join(__dirname, 'overlay.html'));
  overlay.webContents.once('did-finish-load', () => bootLog('did-finish-load'));
  overlay.once('ready-to-show', () => bootLog('ready-to-show'));
  if (createOverlay.wired) return;
  createOverlay.wired = true;
  const fit = () => { if (overlay && !overlay.isDestroyed()) overlay.setBounds(screen.getPrimaryDisplay().workArea); };
  screen.on('display-metrics-changed', fit);
  screen.on('display-added', fit);
  screen.on('display-removed', fit);
}

function openOrganizer() {
  if (organizer && !organizer.isDestroyed()) { organizer.show(); organizer.focus(); return; }
  organizer = new BrowserWindow({
    width: 1180, height: 780, minWidth: 900, minHeight: 560,
    title: 'Ordenar escritorio', autoHideMenuBar: true,
    // Acrílico de Windows 11; si no está disponible, el fondo del propio HTML ya es oscuro.
    backgroundMaterial: 'acrylic', backgroundColor: '#00000000',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#e8e8ea', height: 44 },
    webPreferences: { preload, spellcheck: false },
  });
  organizer.loadFile(path.join(__dirname, 'organizer.html'));
}

function openRules(id) {
  const old = rulesWins.get(id);
  if (old && !old.isDestroyed()) { old.show(); old.focus(); return; }
  const w = new BrowserWindow({
    width: 560, height: 800, minWidth: 460, minHeight: 520,
    title: 'Reglas del grupo', autoHideMenuBar: true,
    backgroundMaterial: 'acrylic', backgroundColor: '#00000000',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#e8e8ea', height: 40 },
    webPreferences: { preload, spellcheck: false },
  });
  rulesWins.set(id, w);
  w.on('closed', () => rulesWins.delete(id));
  w.loadFile(path.join(__dirname, 'rules.html'), { query: { id } });
}

// Vigila si el usuario va al escritorio y, si la capa quedó tapada u oculta, la vuelve a mostrar.
let wasDesktop = false;
function startDesktopWatch() {
  setInterval(() => {
    if (!overlay || overlay.isDestroyed() || !store.cfg.visible || !gate.open) return;
    if (!overlay.isVisible() || overlay.isMinimized()) overlay.showInactive();
    const isDesk = native.foregroundIsDesktop();
    if (isDesk && !wasDesktop) native.raise(overlay);
    wasDesktop = isDesk;
  }, 400);
}

// ---------- posiciones de grupos nuevos ----------
function nextSlot() {
  const h = screen.getPrimaryDisplay().workArea.height;
  const rows = Math.max(1, Math.floor((h - 32) / 80));
  const taken = store.cfg.groups.map((g) => `${g.x},${g.y}`);
  for (let i = 0; ; i++) {
    const x = 16 + Math.floor(i / rows) * 200;
    const y = 16 + (i % rows) * 80;
    if (!taken.includes(`${x},${y}`)) return { x, y };
  }
}

// ---------- sugerencias de orden ----------
// El grupo que le tocaría según las reglas; si ninguno lo recibe, el nombre de su tipo (grupo nuevo).
function suggest(it) {
  const { group, category } = rules.match(it);
  return group ? group.name : category;
}

function desktopItems() {
  const appPath = app.getAppPath();
  const items = [];
  for (const s of desktopSources()) {
    for (const it of store.listDir(s.dir)) {
      // Nunca mover la carpeta que contiene esta app (se rompería al ejecutarse).
      const locked = samePath(it.path, appPath) || isInside(appPath, it.path);
      items.push({ ...it, source: s.source, locked, suggest: suggest(it) });
    }
  }
  return items.sort((a, b) => a.label.localeCompare(b.label, 'es', { sensitivity: 'base' }));
}

function applyPlan(plan) {
  const allowed = new Map(desktopItems().filter((i) => !i.locked).map((i) => [i.path.toLowerCase(), i]));
  let moved = 0;
  const errors = [];
  for (const { path: p, group } of plan) {
    const it = allowed.get(String(p).toLowerCase());
    if (!it || !group) continue;
    try {
      const g = store.groupByName(group) || store.createGroup(group, nextSlot());
      store.moveIntoGroup(it.path, g.id);
      moved++;
    } catch (e) {
      const perm = e.code === 'EPERM' || e.code === 'EACCES';
      errors.push(`${it.name}: ${perm ? 'sin permiso (¿escritorio público? ejecuta como administrador)' : e.message}`);
    }
  }
  changed();
  return { moved, errors };
}

// ---------- IPC ----------
function registerIpc() {
  ipcMain.handle('state', () => ({
    locked: !!store.cfg.locked,
    groups: store.cfg.groups.map((g) => ({ ...g, color: g.color || colorFor(g.name), dir: store.groupDir(g), items: store.listItems(g) })),
  }));

  ipcMain.handle('icon', async (_e, p) => {
    if (iconCache.has(p)) return iconCache.get(p);
    const url = await iconFor(p);
    if (url) iconCache.set(p, url);
    return url;
  });

  ipcMain.handle('open', (_e, p) => shell.openPath(p));
  ipcMain.on('set-ignore', (_e, v) => overlay && overlay.setIgnoreMouseEvents(!!v, { forward: true }));

  ipcMain.handle('update-group', (_e, id, patch) => {
    if (store.cfg.locked) for (const k of ['x', 'y', 'name']) delete patch[k];
    store.updateGroup(id, patch);
    if ('name' in patch || 'style' in patch || 'perPage' in patch || 'rows' in patch || 'cols' in patch || 'color' in patch) changed();
  });

  // before: ruta del elemento delante del que se suelta (null = al final).
  ipcMain.handle('move-item', (_e, p, id, before) => {
    if (store.cfg.locked || !store.isInGroup(p)) return;
    let dest = p;
    try { dest = store.moveIntoGroup(p, id); } catch (e) { dialog.showErrorBox('No se pudo mover', e.message); return changed(); }
    if (before !== undefined) store.reorder(id, path.basename(dest), before ? path.basename(before) : null);
    changed();
  });

  ipcMain.handle('drop-files', (_e, paths, id) => {
    if (store.cfg.locked) return;
    const errors = [];
    for (const p of paths) {
      try { store.moveIntoGroup(p, id); } catch (e) { errors.push(`${path.basename(p)}: ${e.message}`); }
    }
    if (errors.length) dialog.showErrorBox('Algunos elementos no se movieron', errors.join('\n'));
    changed();
  });

  ipcMain.on('painted', (e) => {
    if (gate.painted || !overlay || e.sender !== overlay.webContents) return;
    gate.painted = true;
    bootLog('capa pintada');
    tryShowOverlay();
  });
  ipcMain.on('group-menu', (_e, id) => groupMenu(id));
  ipcMain.on('item-menu', (_e, p, id) => itemMenu(p, id));

  ipcMain.handle('desktop-items', () => ({
    items: desktopItems(),
    groups: store.cfg.groups.map((g) => ({ name: g.name, color: g.color || colorFor(g.name), count: store.listItems(g).length })),
  }));
  ipcMain.handle('apply-plan', (_e, plan) => applyPlan(plan));

  // ---- ventana de reglas propias ----
  const draftOf = (id, d) => ({
    id,
    ext: Array.isArray(d && d.ext) ? d.ext : [],
    words: Array.isArray(d && d.words) ? d.words : [],
    receives: Array.isArray(d && d.receives) ? d.receives.filter((c) => rules.CATEGORIES.includes(c)) : [],
  });
  ipcMain.handle('rules-get', (_e, id) => {
    const g = store.group(id);
    if (!g) return null;
    const owners = {};
    for (const o of store.cfg.groups) {
      if (o.id === id) continue;
      for (const c of rules.receivesOf(o)) owners[c] = o.name;
      for (const e of rules.rulesOf(o).ext) owners[e] = o.name;
    }
    return {
      name: g.name, color: g.color || colorFor(g.name), locked: !!store.cfg.locked,
      categories: rules.CATEGORIES, receives: rules.receivesOf(g), ...rules.rulesOf(g), owners,
    };
  });
  // Qué elementos del escritorio irían a este grupo con el borrador (sin guardar nada).
  ipcMain.handle('rules-preview', (_e, id, d) => {
    const draft = draftOf(id, d);
    return desktopItems()
      .filter((it) => !it.locked)
      .map((it) => ({ it, m: rules.match(it, draft) }))
      .filter(({ m }) => m.group && m.group.id === id)
      .map(({ it, m }) => ({ path: it.path, label: it.label, why: m.why }));
  });
  ipcMain.handle('rules-save', (_e, id, d, moveNow) => {
    const g = store.group(id);
    if (!g) return { moved: 0, errors: ['El grupo ya no existe'] };
    rules.setRules(id, draftOf(id, d));
    let res = { moved: 0, errors: [] };
    if (moveNow && !store.cfg.locked) {
      const plan = desktopItems().filter((it) => !it.locked && (rules.match(it).group || {}).id === id);
      res = applyPlan(plan.map((it) => ({ path: it.path, group: g.name })));
      auto.snapshot();
    }
    changed();
    return res;
  });
  ipcMain.on('rules-close', (e) => BrowserWindow.fromWebContents(e.sender)?.close());
}

// ---------- menús ----------
function newGroup() {
  const g = store.createGroup('Nuevo grupo', nextSlot());
  changed();
  overlay.show();
  overlay.focus();
  setTimeout(() => overlay.webContents.send('rename', g.id), 300);
}

async function deleteGroupAsk(id) {
  const g = store.group(id);
  const n = store.listItems(g).length;
  const { response } = await dialog.showMessageBox({
    type: 'question', buttons: ['Eliminar grupo', 'Cancelar'], defaultId: 1, cancelId: 1,
    message: `¿Eliminar el grupo "${g.name}"?`,
    detail: n ? `Sus ${n} elementos vuelven al escritorio. No se borra ningún archivo.` : 'El grupo está vacío.',
  });
  if (response !== 0) return;
  const { errors } = store.deleteGroup(id);
  auto.snapshot(); // lo devuelto al escritorio no es «nuevo»
  if (errors.length) dialog.showErrorBox('Algunos elementos no se pudieron devolver', errors.join('\n'));
  changed();
}

const COLOR_NAMES = ['Coral', 'Ámbar', 'Lima', 'Turquesa', 'Cielo', 'Índigo', 'Violeta', 'Rosa'];

function groupMenu(id) {
  const g = store.group(id);
  if (!g) return;
  const set = (patch) => { store.updateGroup(id, patch); changed(); };
  Menu.buildFromTemplate([
    lockItem(),
    { type: 'separator' },
    { label: 'Renombrar', enabled: !store.cfg.locked, click: () => overlay.webContents.send('rename', id) },
    { label: 'Compacto (se despliega al hacer clic)', type: 'radio', checked: g.style === 'compact', click: () => set({ style: 'compact' }) },
    { label: 'Carrusel (fila con flechas)', type: 'radio', checked: g.style === 'carousel', click: () => set({ style: 'carousel' }) },
    {
      label: 'Iconos por fila', enabled: g.style === 'carousel',
      submenu: [3, 4, 5, 6, 8].map((n) => ({ label: String(n), type: 'radio', checked: g.perPage === n, click: () => set({ perPage: n }) })),
    },
    {
      label: 'Filas del carrusel', enabled: g.style === 'carousel',
      submenu: [1, 2, 3, 4].map((n) => ({ label: String(n), type: 'radio', checked: (g.rows || 1) === n, click: () => set({ rows: n }) })),
    },
    {
      label: 'Orden alfabético', enabled: !store.cfg.locked && !!(g.order && g.order.length),
      click: () => { store.resetOrder(id); changed(); },
    },
    {
      label: 'Columnas al desplegar', enabled: g.style !== 'carousel',
      submenu: [0, 3, 4, 5, 6, 8].map((n) => ({
        label: n ? String(n) : 'Automático', type: 'radio', checked: (g.cols || 0) === n, click: () => set({ cols: n }),
      })),
    },
    {
      label: 'Color',
      submenu: PALETTE.map((hex, i) => ({
        label: COLOR_NAMES[i], type: 'radio', checked: (g.color || colorFor(g.name)) === hex, click: () => set({ color: hex }),
      })),
    },
    {
      label: 'Recibe lo nuevo de',
      submenu: [
        ...rules.CATEGORIES.map((c) => ({
          label: c, type: 'checkbox', checked: rules.receivesOf(g).includes(c),
          click: (mi) => { rules.setReceives(id, c, mi.checked); changed(); },
        })),
        { type: 'separator' },
        { label: 'Reglas propias (extensiones, palabras)…', click: () => openRules(id) },
      ],
    },
    { label: 'Reglas propias…', click: () => openRules(id) },
    { label: 'Abrir carpeta del grupo', click: () => shell.openPath(store.groupDir(g)) },
    { type: 'separator' },
    { label: 'Nuevo grupo', click: newGroup },
    { label: 'Ordenar escritorio…', click: openOrganizer },
    { type: 'separator' },
    { label: 'Eliminar grupo…', enabled: !store.cfg.locked, click: () => deleteGroupAsk(id) },
  ]).popup({ window: overlay });
}

function itemMenu(p, id) {
  const others = store.cfg.groups.filter((g) => g.id !== id);
  const run = (fn) => () => {
    try { fn(); } catch (e) { dialog.showErrorBox('No se pudo mover', e.message); }
    changed();
  };
  Menu.buildFromTemplate([
    { label: 'Abrir', click: () => shell.openPath(p) },
    { label: 'Mostrar en el Explorador', click: () => shell.showItemInFolder(p) },
    { type: 'separator' },
    {
      label: 'Mover a', enabled: others.length > 0 && !store.cfg.locked,
      submenu: others.map((g) => ({ label: g.name, click: run(() => store.moveIntoGroup(p, g.id)) })),
    },
    { label: 'Devolver al escritorio', enabled: !store.cfg.locked, click: run(() => auto.remember(store.moveTo(p, store.desktop))) },
  ]).popup({ window: overlay });
}

function trayImage() {
  // Icono de 16×16 dibujado a mano: cuatro cuadrados.
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const inside = (v) => (v >= 1 && v <= 6) || (v >= 9 && v <= 14);
    if (inside(x) && inside(y)) buf.fill(255, (y * size + x) * 4, (y * size + x) * 4 + 4);
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

// Inicio con Windows: acceso directo en la carpeta Inicio del usuario (sirve en desarrollo y empaquetada).
function startupLink() {
  return path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Escritorio en grupos.lnk');
}

function setStartup(on) {
  const lnk = startupLink();
  if (!on) { fs.rmSync(lnk, { force: true }); return; }
  if (app.isPackaged) {
    shell.writeShortcutLink(lnk, 'create', { target: process.execPath, cwd: path.dirname(process.execPath), description: 'Escritorio en grupos' });
    return;
  }
  // En desarrollo arranca a través del vigilante (sin ventana), que la vuelve a abrir si se cae.
  shell.writeShortcutLink(lnk, 'create', {
    target: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'conhost.exe'),
    args: `--headless cmd.exe /c "${path.join(app.getAppPath(), 'scripts', 'vigilante.cmd')}"`,
    cwd: app.getAppPath(),
    icon: process.execPath, iconIndex: 0,
    description: 'Escritorio en grupos',
  });
}

function buildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Ordenar escritorio…', click: openOrganizer },
    { label: 'Nuevo grupo', click: newGroup },
    lockItem(),
    { label: 'Auto-ordenar lo nuevo', type: 'checkbox', checked: !!store.cfg.autoSort, click: (mi) => setAutoSort(mi.checked) },
    {
      label: 'Mostrar grupos', type: 'checkbox', checked: store.cfg.visible,
      click: (mi) => { store.cfg.visible = mi.checked; store.save(); if (!mi.checked) overlay.hide(); else if (gate.open) overlay.showInactive(); },
    },
    {
      label: 'Iniciar con Windows', type: 'checkbox', checked: fs.existsSync(startupLink()),
      click: (mi) => { setStartup(mi.checked); buildTrayMenu(); },
    },
    { type: 'separator' },
    { label: 'Abrir carpeta de grupos', click: () => { store.ensureRoot(); shell.openPath(store.cfg.root); } },
    { label: `Deshacer todos los movimientos (${store.journal.length})…`, enabled: store.journal.length > 0, click: undoAllAsk },
    { type: 'separator' },
    { label: 'Salir', click: () => app.quit() },
  ]));
}

// Bloqueo: impide arrastrar, mover, renombrar o eliminar grupos y elementos por accidente.
// «Ordenar escritorio» y «Deshacer» siguen disponibles porque piden confirmación.
function setLocked(v) {
  store.cfg.locked = !!v;
  store.save();
  changed();
}

// Al activarlo, lo que ya hay en el escritorio se respeta: solo se ordena lo que llegue después.
async function setAutoSort(v) {
  store.cfg.autoSort = !!v;
  store.save();
  buildTrayMenu();
  if (!v) return;
  auto.snapshot();
  const { lines, missing } = rules.summary();
  await dialog.showMessageBox({
    type: 'info',
    message: 'Auto-orden activado',
    detail: 'A partir de ahora, lo nuevo que llegue al escritorio irá solo a su grupo. Lo que ya está no se toca.\n\n'
      + (lines.length ? lines.join('\n') : 'Ningún grupo recibe nada todavía.')
      + (missing.length ? `\n\nSe quedan en el escritorio: ${missing.join(', ')}.` : '')
      + '\n\nCámbialo con clic derecho en un grupo → «Reglas propias…». No se mueven carpetas ni archivos vacíos que crees a mano.',
  });
}

function lockItem() {
  return {
    label: 'Bloquear distribución', type: 'checkbox', checked: !!store.cfg.locked,
    accelerator: 'Ctrl+Alt+L', click: (mi) => setLocked(mi.checked),
  };
}

async function undoAllAsk() {
  const { response } = await dialog.showMessageBox({
    type: 'question', buttons: ['Deshacer', 'Cancelar'], defaultId: 1, cancelId: 1,
    message: `¿Devolver ${store.journal.length} movimientos a su sitio original?`,
    detail: 'Los grupos se quedan, pero vacíos.',
  });
  if (response !== 0) return;
  const { moved, errors } = store.undoAll();
  auto.snapshot();
  changed();
  dialog.showMessageBox({
    message: `${moved} elementos devueltos.`,
    detail: errors.length ? `No se pudieron devolver:\n${errors.join('\n')}` : '',
  });
}

// ---------- arranque ----------
app.on('second-instance', openOrganizer);
app.on('window-all-closed', () => { /* sigue en la bandeja */ });
app.on('will-quit', () => globalShortcut.unregisterAll());

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'), TEST_DIR || app.getPath('desktop'));
  bootLog(`whenReady${BOOT ? ' · recién encendido: espera 10 s' : ''} · GPU ${app.isHardwareAccelerationEnabled() ? 'sí' : 'no'}`);
  setTimeout(memLog, 60000);
  setInterval(memLog, 30 * 60000);
  setTimeout(() => { gate.settled = true; tryShowOverlay(); }, BOOT && !TEST_DIR ? 10000 : 0);
  if (BOOT && !TEST_DIR) for (const s of [45, 150]) setTimeout(() => rebuildOverlay(`${s} s tras abrir`), s * 1000);
  if (TEST_DIR && process.env.ESCRITORIO_REBUILD) setTimeout(() => rebuildOverlay('prueba'), 3000);
  // Por si la capa nunca avisa de que ha pintado.
  setTimeout(() => { if (!gate.painted) { bootLog('sin aviso de pintado: se muestra igual'); gate.painted = true; tryShowOverlay(); } }, 20000);
  if (!app.isPackaged) app.setAppUserModelId(process.execPath); // necesario para los avisos de Windows en desarrollo
  rules = createRules({ store, shell });
  auto = createAutoSort({ store, rules, appPath: app.getAppPath(), changed });
  auto.snapshot();
  registerIpc();
  createOverlay();
  tray = new Tray(trayImage());
  tray.setToolTip('Escritorio en grupos');
  tray.on('click', openOrganizer);
  buildTrayMenu();
  setupWatchers();
  startDesktopWatch();
  if (!globalShortcut.register('Control+Alt+L', () => setLocked(!store.cfg.locked))) {
    console.warn('El atajo Ctrl+Alt+L lo usa otra aplicación');
  }
  if (process.env.ESCRITORIO_SMOKE) require('./smoke')({ app, store, auto, applyPlan, desktopItems, getOverlay: () => overlay, openOrganizer, getOrganizer: () => organizer, changed, rules, openRules, rulesWins });
  else if (!store.cfg.groups.length) openOrganizer();
});
