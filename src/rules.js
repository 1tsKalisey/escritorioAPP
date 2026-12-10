// Clasificación de elementos del escritorio: a qué grupo va cada uno.
// La usan «Sugerir grupos» (ventana Ordenar) y el auto-orden, así que ambos deciden lo mismo.
//
// Orden de prioridad:
//   1. Palabras propias de un grupo (en el nombre, el destino o los argumentos del acceso directo, o la URL).
//      Si varias coinciden, gana el primer grupo de la lista.
//   2. Extensiones propias de un grupo (una extensión solo puede estar en un grupo).
//   3. Tipo integrado (Documentos, Imágenes, Juegos, Lanzadores…) → el grupo que lo recibe.
const fs = require('fs');
const path = require('path');

const CATEGORIES = ['Documentos', 'Imágenes', 'Comprimidos', 'Juegos', 'Lanzadores', 'Aplicaciones', 'Otros'];

const DOCS = ['.pdf', '.doc', '.docx', '.odt', '.rtf', '.txt', '.md', '.xls', '.xlsx', '.ods', '.csv', '.ppt', '.pptx', '.odp'];
const IMAGES = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.heic'];
const ARCHIVES = ['.zip', '.rar', '.7z', '.tar', '.gz'];
const GAMES = /steam|riot|valorant|league of legends|epic games|battle\.net|roblox|curseforge|minecraft|civilization|nikke|blitz|stacklands|shapez|plants vs|we were here|cornerwitch|ubisoft|gog galaxy|xbox|\bgames?\b/i;
// Ejecutables de tiendas/lanzadores. Si el acceso lleva argumentos para abrir un juego concreto
// (Valorant y LoL apuntan a RiotClientServices.exe con --launch-product), es un juego, no el lanzador.
const LAUNCHER_EXE = new Set([
  'steam.exe', 'epicgameslauncher.exe', 'battle.net launcher.exe', 'battle.net.exe', 'riotclientservices.exe',
  'curseforge.exe', 'galaxyclient.exe', 'upc.exe', 'ubisoftconnect.exe', 'eadesktop.exe', 'origin.exe',
  'itch.exe', 'playnite.desktopapp.exe', 'playnite.fullscreenapp.exe', 'heroic.exe', 'minecraftlauncher.exe',
  'amazon games ui.exe', 'xboxpcapp.exe', 'launcherpatcher.exe',
]);
const GAME_ARGS = /launch|--exec|rungameid|-applaunch/i;

// Minúsculas y sin tildes: «Imágenes» y «imagenes» coinciden.
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function cleanExt(list) {
  const out = [];
  for (const raw of list || []) {
    const e = String(raw).trim().toLowerCase().replace(/^\*?\.?/, '');
    if (e && /^[a-z0-9_\-+.]{1,20}$/.test(e) && !out.includes(`.${e}`)) out.push(`.${e}`);
  }
  return out;
}

function cleanWords(list) {
  const out = [];
  for (const raw of list || []) {
    const w = String(raw).trim().slice(0, 60);
    if (w && !out.some((o) => norm(o) === norm(w))) out.push(w);
  }
  return out;
}

function createRules({ store, shell }) {
  function receivesOf(g) {
    if (Array.isArray(g.receives)) return g.receives;
    const match = CATEGORIES.find((c) => norm(c) === norm(g.name));
    return match ? [match] : [];
  }

  function rulesOf(g) {
    const r = g.rules || {};
    return { ext: cleanExt(r.ext), words: cleanWords(r.words) };
  }

  // Lee una vez lo que hace falta del elemento: extensión, texto donde buscar palabras y tipo integrado.
  function inspect(it) {
    const ext = it.isDir ? '' : path.extname(it.name).toLowerCase();
    let target = '';
    let args = '';
    let url = '';
    try {
      if (ext === '.lnk') ({ target = '', args = '' } = shell.readShortcutLink(it.path));
      if (ext === '.url') url = (fs.readFileSync(it.path, 'utf8').match(/^URL=(.*)$/m) || [])[1] || '';
    } catch { /* acceso roto */ }
    const text = norm(`${it.name} ${target} ${args} ${url}`);

    let category = 'Otros';
    if (it.isDir) category = 'Carpetas';
    else if (DOCS.includes(ext)) category = 'Documentos';
    else if (IMAGES.includes(ext)) category = 'Imágenes';
    else if (ARCHIVES.includes(ext)) category = 'Comprimidos';
    else if (['.lnk', '.url', '.exe'].includes(ext)) {
      const exe = path.basename(ext === '.exe' ? it.name : target).toLowerCase();
      if (LAUNCHER_EXE.has(exe) && !GAME_ARGS.test(args)) category = 'Lanzadores';
      else category = GAMES.test(`${it.name} ${target} ${url}`) ? 'Juegos' : 'Aplicaciones';
    }
    return { ext, text, category };
  }

  // draft: { id, ext, words, receives } para previsualizar cambios sin guardarlos.
  function view(draft) {
    return store.cfg.groups.map((g) => {
      if (draft && g.id === draft.id) return { g, ext: cleanExt(draft.ext), words: cleanWords(draft.words), receives: draft.receives };
      const r = rulesOf(g);
      let receives = receivesOf(g);
      // Un tipo o una extensión solo van a un grupo: el borrador se los quita a los demás.
      if (draft) receives = receives.filter((c) => !draft.receives.includes(c));
      const ext = draft ? r.ext.filter((e) => !cleanExt(draft.ext).includes(e)) : r.ext;
      return { g, ext, words: r.words, receives };
    });
  }

  function match(it, draft) {
    const info = inspect(it);
    const groups = view(draft);
    let hit = groups.find((v) => v.words.some((w) => info.text.includes(norm(w))));
    let why = hit && `palabra «${hit.words.find((w) => info.text.includes(norm(w)))}»`;
    if (!hit && info.ext) { hit = groups.find((v) => v.ext.includes(info.ext)); why = hit && `extensión ${info.ext}`; }
    if (!hit) {
      hit = groups.find((v) => v.receives.includes(info.category));
      // Configuraciones anteriores a «Lanzadores»: si nadie los recibe, siguen yendo con los juegos.
      if (!hit && info.category === 'Lanzadores') hit = groups.find((v) => v.receives.includes('Juegos'));
      why = hit && `tipo ${info.category}`;
    }
    return { group: hit ? hit.g : null, category: info.category, why };
  }

  function setReceives(groupId, category, on) {
    for (const g of store.cfg.groups) {
      const list = receivesOf(g).filter((c) => c !== category);
      if (g.id === groupId && on) list.push(category);
      g.receives = list;
    }
    store.save();
  }

  function setRules(groupId, { ext, words, receives }) {
    const mine = cleanExt(ext);
    const types = CATEGORIES.filter((c) => (receives || []).includes(c));
    for (const g of store.cfg.groups) {
      if (g.id === groupId) {
        g.rules = { ext: mine, words: cleanWords(words) };
        g.receives = types;
      } else {
        const r = rulesOf(g);
        g.rules = { ext: r.ext.filter((e) => !mine.includes(e)), words: r.words };
        g.receives = receivesOf(g).filter((c) => !types.includes(c));
      }
    }
    store.save();
  }

  // Resumen para el aviso al activar el auto-orden.
  function summary() {
    const lines = [];
    const missing = [];
    for (const g of store.cfg.groups) {
      const r = rulesOf(g);
      const parts = [...receivesOf(g), ...r.ext, ...r.words.map((w) => `«${w}»`)];
      if (parts.length) lines.push(`${g.name} ← ${parts.join(', ')}`);
    }
    const all = store.cfg.groups.flatMap(receivesOf);
    for (const c of CATEGORIES) {
      if (all.includes(c) || (c === 'Lanzadores' && all.includes('Juegos'))) continue;
      missing.push(c);
    }
    return { lines, missing };
  }

  return { CATEGORIES, inspect, match, receivesOf, rulesOf, setReceives, setRules, summary };
}

module.exports = { createRules, CATEGORIES, cleanExt, cleanWords };
