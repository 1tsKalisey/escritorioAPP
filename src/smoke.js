// Prueba automática (solo con ESCRITORIO_DIR + ESCRITORIO_SMOKE): ordena la carpeta falsa,
// pone un grupo en carrusel, despliega uno compacto y guarda capturas junto a la carpeta de prueba.
const fs = require('fs');
const path = require('path');

module.exports = async function smoke({ app, store, auto, applyPlan, desktopItems, getOverlay, openOrganizer, getOrganizer, changed }) {
  const out = path.dirname(store.desktop);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (...a) => console.log('[smoke]', ...a);
  const shot = async (w, name) => {
    try { fs.writeFileSync(path.join(out, name), (await w.webContents.capturePage()).toPNG()); log('captura', name); }
    catch (e) { log('captura fallida', name, e.message); }
  };
  try {
    const ov = getOverlay();
    ov.webContents.on('console-message', (e) => log('consola capa', e.message || e));
    openOrganizer();
    const org = getOrganizer();
    org.webContents.on('console-message', (e) => log('consola ordenar', e.message || e));
    await wait(2500);
    await shot(org, 'organizer-1.png');
    await org.webContents.executeJavaScript(`document.getElementById('suggest').click(); true`);
    await wait(2500);
    await shot(org, 'organizer-2.png');

    const items = desktopItems();
    log('elementos', items.length, 'bloqueados', items.filter((i) => i.locked).length);
    const res = applyPlan(items.map((i) => ({ path: i.path, group: i.suggest })));
    log('movidos', res.moved, 'errores', res.errors);

    const juegos = store.groupByName('Juegos');
    if (juegos) { store.updateGroup(juegos.id, { style: 'carousel', perPage: 4, rows: 2, x: 1300, y: 40 }); changed(); }
    await wait(1500);
    if (juegos) log('carrusel 4x2: hojas', await ov.webContents.executeJavaScript(`[...document.querySelectorAll('.group[data-id="${juegos.id}"] .sheet')].map((s) => s.children.length).join(',')`));
    if (juegos) {
      // Orden manual: el último pasa delante del primero; luego uno de Documentos entra en 2.º lugar.
      const names = () => store.listItems(store.group(juegos.id)).map((i) => i.name);
      const before = names();
      const list = store.listItems(store.group(juegos.id));
      await ov.webContents.executeJavaScript(`bridge.invoke('move-item', ${JSON.stringify(list[list.length - 1].path)}, '${juegos.id}', ${JSON.stringify(list[0].path)})`);
      const after = names();
      log('orden: último pasa a primero', after[0] === before[before.length - 1] && after[1] === before[0]);
      const doc = store.listItems(store.groupByName('Documentos'))[0];
      await ov.webContents.executeJavaScript(`bridge.invoke('move-item', ${JSON.stringify(doc.path)}, '${juegos.id}', ${JSON.stringify(store.listItems(store.group(juegos.id))[1].path)})`);
      log('orden: entra de otro grupo en 2.º lugar', names()[1] === doc.name);
      await ov.webContents.executeJavaScript(`bridge.invoke('move-item', ${JSON.stringify(path.join(store.groupDir(store.group(juegos.id)), doc.name))}, '${store.groupByName('Documentos').id}', null)`);
      await wait(800);
      log('orden en pantalla', await ov.webContents.executeJavaScript(`[...document.querySelectorAll('.group[data-id="${juegos.id}"] .item .label')].slice(0, 3).map((l) => l.textContent).join(' | ')`));
    }
    log('grupos en pantalla', await ov.webContents.executeJavaScript('document.querySelectorAll(".group").length'));
    // Fondo oscuro solo para la captura: la ventana real es transparente.
    await ov.webContents.executeJavaScript(`document.body.style.background = 'radial-gradient(circle at 30% 30%, #1d2a3a, #07090d 70%)'; true`);
    const docs = store.groupByName('Documentos');
    if (docs) await ov.webContents.executeJavaScript(`openGroups.add('${docs.id}'); justOpened.add('${docs.id}'); render(); true`).catch((e) => log('desplegar', e.message));
    await wait(1500);
    await shot(ov, 'overlay.png');
    // Bloqueo: mover grupo o elemento desde la capa no debe tener efecto.
    store.cfg.locked = true; store.save(); changed();
    await wait(800);
    const g0 = store.cfg.groups[0];
    const x0 = g0.x;
    const item = store.listItems(docs)[0];
    await ov.webContents.executeJavaScript(`bridge.invoke('update-group', '${g0.id}', { x: 999 }).then(() => bridge.invoke('move-item', ${JSON.stringify(item.path)}, '${g0.id}'))`);
    log('bloqueo: x sin cambiar', store.group(g0.id).x === x0, '· elemento sigue en su grupo', fs.existsSync(item.path));
    await ov.webContents.executeJavaScript(`nudge(document.querySelector('.group[data-id="${juegos.id}"]')); true`);
    await wait(150);
    await shot(ov, 'overlay-bloqueado.png');
    store.cfg.locked = false; store.save();

    // Auto-orden: solo lo nuevo, estable y no creado a mano.
    const D = store.desktop;
    fs.writeFileSync(path.join(D, 'viejo.pdf'), 'ya estaba');
    store.cfg.autoSort = true; store.save(); auto.snapshot();
    const nuevos = {
      'informe-nuevo.pdf': 'pdf', 'otro-juego.url': '[InternetShortcut]\nURL=steam://rungameid/9\n',
      'Nuevo documento de texto.txt': '', 'descarga.zip.crdownload': 'zip a medias',
    };
    for (const [n, body] of Object.entries(nuevos)) fs.writeFileSync(path.join(D, n), body);
    fs.mkdirSync(path.join(D, 'Nueva carpeta'));
    await wait(9000);
    const where = (n) => (fs.existsSync(path.join(D, n)) ? 'escritorio'
      : store.cfg.groups.find((g) => fs.existsSync(path.join(store.groupDir(g), n)))?.name || '¿?');
    log('auto-orden', JSON.stringify(Object.fromEntries([...Object.keys(nuevos), 'Nueva carpeta'].map((n) => [n, where(n)]))));
    log('lo que ya estaba sigue en', where('viejo.pdf'));
    log('grupos', JSON.stringify(store.cfg.groups.map((g) => [g.name, g.style, g.color, store.listItems(g).length])));

    const undo = store.undoAll();
    log('deshecho', undo.moved, 'errores', undo.errors, 'en escritorio', desktopItems().length);
    for (const n of ['viejo.pdf', 'informe-nuevo.pdf', 'otro-juego.url', 'Nuevo documento de texto.txt', 'descarga.zip.crdownload', 'Nueva carpeta']) {
      fs.rmSync(path.join(store.desktop, n), { recursive: true, force: true });
    }
  } catch (e) {
    log('ERROR', e.stack);
  }
  app.exit(0);
};
