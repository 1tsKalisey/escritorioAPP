// Icono real de un elemento: para accesos .lnk/.url se usa el icono que declaran o el de su destino,
// porque app.getFileIcon sobre el propio acceso suele devolver el icono genérico.
const { app, nativeImage, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const expand = (p) => (p || '').replace(/%([^%]+)%/g, (m, v) => process.env[v] ?? m).replace(/^"|"$/g, '').trim();
const exists = (p) => { try { return !!p && fs.existsSync(p); } catch { return false; } };

async function fromFile(p) {
  if (!exists(p)) return null;
  const ext = path.extname(p).toLowerCase();
  if (['.ico', '.png', '.jpg', '.jpeg', '.bmp'].includes(ext)) {
    const img = nativeImage.createFromPath(p);
    if (!img.isEmpty()) return img.resize({ width: 64, height: 64, quality: 'best' });
  }
  try {
    const img = await app.getFileIcon(p, { size: 'large' });
    return img.isEmpty() ? null : img;
  } catch { return null; }
}

function candidates(p) {
  const ext = path.extname(p).toLowerCase();
  const list = [];
  if (ext === '.url') {
    let text = '';
    try { text = fs.readFileSync(p, 'utf8'); } catch { /* ilegible */ }
    const icon = /^IconFile=(.+)$/mi.exec(text);
    if (icon) list.push(expand(icon[1]));
  } else if (ext === '.lnk') {
    try {
      const s = shell.readShortcutLink(p);
      if (s.icon) list.push(expand(s.icon));
      if (s.target) list.push(expand(s.target));
    } catch { /* acceso roto */ }
  }
  list.push(p);
  return list;
}

async function iconFor(p) {
  for (const c of candidates(p)) {
    const img = await fromFile(c);
    if (img) return img.toDataURL();
  }
  return null;
}

module.exports = { iconFor, candidates };
