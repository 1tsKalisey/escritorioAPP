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
- Arrastra un icono dentro de su grupo para cambiarle el sitio (en el carrusel, pásalo por encima de una flecha para cambiar de página). El orden se guarda.
- Clic derecho en un icono: abrir, mostrar en el Explorador, mover a otro grupo, devolver al escritorio.
- Arrastra iconos entre grupos, o archivos desde el Explorador encima de un grupo.
- **Bloquear distribución** (`Ctrl+Alt+L`, bandeja o clic derecho en un grupo): impide arrastrar grupos, mover iconos, soltar archivos, renombrar y eliminar. Abrir, desplegar y el carrusel siguen funcionando. Si intentas mover algo, el grupo se sacude y muestra un candado.
- **Auto-ordenar lo nuevo** (bandeja, desactivado de serie): lo que llegue al escritorio después de activarlo va solo al grupo que recibe su tipo (Documentos, Imágenes, Comprimidos, Juegos, Aplicaciones, Otros). Se elige con clic derecho en un grupo → «Recibe lo nuevo de»; por defecto, cada grupo recibe el tipo que coincide con su nombre. Espera a que el archivo deje de cambiar y no toca carpetas, descargas a medias (`.crdownload`, `.part`…), archivos vacíos ni los «Nuevo…/Nueva carpeta» que crees a mano. Cada vez avisa con una notificación de Windows; un clic en ella lo devuelve al escritorio.
- Icono de la bandeja: ordenar, nuevo grupo, mostrar/ocultar, iniciar con Windows, **deshacer todos los movimientos**, salir.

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
