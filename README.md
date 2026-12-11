# Escritorio en grupos

App de escritorio (Electron) que ordena el escritorio de Windows en grupos que flotan sobre el fondo de pantalla.

- **Compacto**: título + icono + número de elementos. Un clic lo despliega en una rejilla; clic otra vez, `Esc` o clic fuera lo pliega.
- **Carrusel**: título arriba y una fila de iconos con flechas ← → (o la rueda del ratón).

Cada grupo es una carpeta real dentro de `Escritorio\_Grupos` (oculta). Los archivos **se mueven**, nunca se borran, y cada movimiento se anota para poder deshacerlo.

## Uso

```powershell
npm install
npm start
```

La primera vez se abre **Ordenar escritorio**: asigna cada elemento a un grupo (o pulsa *Sugerir grupos*) y pulsa *Mover*. La carpeta que contiene esta app aparece bloqueada para que no se mueva a sí misma.

- Arrastra un grupo por su título para colocarlo; la posición se guarda.
- Clic derecho en un grupo: renombrar, compacto/carrusel, iconos por fila y filas del carrusel, columnas al desplegar, orden alfabético, abrir carpeta, eliminar (devuelve los archivos al escritorio).
- **Reglas propias** (clic derecho en un grupo → «Reglas propias…»): decide qué va a cada grupo con
  - **tipos**: Documentos, Imágenes, Comprimidos, Juegos, Lanzadores (Steam, Epic, Battle.net, Riot Client, CurseForge, GOG, EA, Ubisoft…), Aplicaciones, Otros;
  - **extensiones** (`.iso`, `.blend`, `psd`…);
  - **palabras** que se buscan en el nombre, en el destino y argumentos del acceso directo y en la dirección de los `.url` (sin importar mayúsculas ni tildes).

  Prioridad: palabras > extensiones > tipos. Un tipo o una extensión solo pueden ir a un grupo (al ponerlos en uno se quitan del otro); si dos grupos tienen la misma palabra, gana el primero. La ventana muestra en vivo qué hay ahora en el escritorio que iría a ese grupo y permite «Guardar y mover ya». Las mismas reglas las usan *Sugerir grupos* y el auto-orden. Un acceso a un lanzador con argumentos para abrir un juego concreto (Valorant y LoL van por el cliente de Riot) cuenta como juego; si ningún grupo recibe Lanzadores, van con los Juegos.
- Arrastra un icono dentro de su grupo para cambiarle el sitio (en el carrusel, pásalo por encima de una flecha para cambiar de página). El orden se guarda.
- Clic derecho en un icono: abrir, mostrar en el Explorador, mover a otro grupo, devolver al escritorio.
- Arrastra iconos entre grupos, o archivos desde el Explorador encima de un grupo.
- **Bloquear distribución** (`Ctrl+Alt+L`, bandeja o clic derecho en un grupo): impide arrastrar grupos, mover iconos, soltar archivos, renombrar y eliminar. Abrir, desplegar y el carrusel siguen funcionando. Si intentas mover algo, el grupo se sacude y muestra un candado.
- **Auto-ordenar lo nuevo** (bandeja, desactivado de serie): lo que llegue al escritorio después de activarlo va solo al grupo que le toca según las reglas propias (arriba). Los tipos también se cambian rápido con clic derecho en un grupo → «Recibe lo nuevo de»; por defecto, cada grupo recibe el tipo que coincide con su nombre. Espera a que el archivo deje de cambiar y no toca carpetas, descargas a medias (`.crdownload`, `.part`…), archivos vacíos ni los «Nuevo…/Nueva carpeta» que crees a mano. Cada vez avisa con una notificación de Windows; un clic en ella lo devuelve al escritorio.
- Icono de la bandeja: ordenar, nuevo grupo, mostrar/ocultar, iniciar con Windows, **deshacer todos los movimientos**, salir.

**Si se cae, se vuelve a abrir.** «Iniciar con Windows» arranca la app a través de `scripts\vigilante.cmd` (sin ventana), que la relanza a los 5 s si se cierra sola. Con «Salir» no se relanza. Las caídas quedan en `Escritorio\_Grupos\.escritorio-app\vigilante.log`; los errores, ventanas caídas y la memoria (cada 30 min) en `arranque.log`, y los volcados de fallos nativos en `%APPDATA%\escritorio-app\Crashpad`.

**Memoria.** La app no usa la tarjeta gráfica (la capa se pinta por software): gasta unos 115 MB en vez de ~225 MB y no compite con los juegos. `$env:ESCRITORIO_GPU = 1` antes de `npm start` la vuelve a activar.

Configuración y registro de movimientos: `%APPDATA%\escritorio-app\config.json` y `movimientos.json`.

## Prueba sin tocar el escritorio real

```powershell
$env:ESCRITORIO_DIR = "C:\ruta\a\un\escritorio-falso"; npm start
```

Con `ESCRITORIO_SMOKE=1` además ordena la carpeta falsa, guarda capturas (`overlay.png`, `organizer.png`) junto a ella, deshace todo y se cierra.

## Limitaciones conocidas

- Solo la pantalla principal.
- Los elementos del escritorio público (`C:\Users\Public\Desktop`, p. ej. accesos de Steam o Riot) necesitan permisos de administrador para moverse; si fallan se avisa y se quedan donde están.
- Con Win+D la capa se vuelve a subir al detectar el escritorio en primer plano; al hacer clic en el fondo con ventanas abiertas los grupos también suben por encima de ellas.
