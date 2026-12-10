// Prueba automática (solo con ESCRITORIO_DIR + ESCRITORIO_SMOKE): ordena la carpeta falsa,
// pone un grupo en carrusel, despliega uno compacto y guarda capturas junto a la carpeta de prueba.
const fs = require('fs');
const path = require('path');

module.exports = async function smoke({ app, store, auto, applyPlan, desktopItems, getOverlay, openOrganizer, getOrganizer, changed, rules, openRules, rulesWins }) {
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

    // Reglas propias: palabras > extensiones > tipos; lanzadores frente a juegos; Ordenar y auto-orden coinciden.
    {
      const { shell } = require('electron');
      const exeDir = path.join(out, 'exes-falsos', 'Steam');
      fs.mkdirSync(exeDir, { recursive: true });
      const steamExe = path.join(exeDir, 'steam.exe');
      fs.writeFileSync(steamExe, 'MZ');
      const seed = {
        'escena.blend': 'blend', 'factura enero.pdf': 'pdf', 'apuntes.pdf': 'pdf', 'Juego Steam.url': '[InternetShortcut]\nURL=steam://rungameid/42\n',
      };
      for (const [n, body] of Object.entries(seed)) fs.writeFileSync(path.join(D, n), body);
      shell.writeShortcutLink(path.join(D, 'Steam.lnk'), { target: steamExe });
      shell.writeShortcutLink(path.join(D, 'Un juego de Riot.lnk'), { target: steamExe, args: '--launch-product=valorant' });
      const mine = store.createGroup('Mis cosas', { x: 700, y: 400 });
      const lan = store.createGroup('Tiendas', { x: 700, y: 480 });
      rules.setRules(mine.id, { ext: ['blend', '.BLEND'], words: ['Factura'], receives: [] });
      rules.setRules(lan.id, { ext: [], words: [], receives: ['Lanzadores'] });
      const names = ['escena.blend', 'factura enero.pdf', 'apuntes.pdf', 'Juego Steam.url', 'Steam.lnk', 'Un juego de Riot.lnk'];
      const items = desktopItems().filter((i) => names.includes(i.name));
      const got = Object.fromEntries(items.map((i) => {
        const m = rules.match(i);
        return [i.name, `${m.group ? m.group.name : '—'} (${m.why || m.category}) · sugerir=${i.suggest}`];
      }));
      log('reglas', JSON.stringify(got, null, 1));
      log('reglas: sugerir y auto-orden coinciden', items.every((i) => (rules.match(i).group || {}).name === i.suggest || !rules.match(i).group));
      log('reglas: extensiones limpias', JSON.stringify(store.group(mine.id).rules));
      openRules(mine.id);
      await wait(2000);
      const rw = rulesWins.get(mine.id);
      await shot(rw, 'reglas.png');
      rw.close();
      // Auto-orden con regla propia
      auto.snapshot();
      fs.writeFileSync(path.join(D, 'factura febrero.pdf'), 'pdf');
      fs.writeFileSync(path.join(D, 'modelo.blend'), 'blend');
      await wait(9000);
      log('reglas en auto-orden', where('factura febrero.pdf'), where('modelo.blend'));
      for (const n of [...names, 'factura febrero.pdf', 'modelo.blend']) fs.rmSync(path.join(D, n), { force: true });
      for (const g of store.cfg.groups) for (const it of store.listItems(g)) if ([...names, 'factura febrero.pdf', 'modelo.blend'].includes(it.name)) fs.rmSync(it.path, { force: true });
      store.deleteGroup(mine.id); store.deleteGroup(lan.id);
      fs.rmSync(path.join(out, 'exes-falsos'), { recursive: true, force: true });
    }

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
