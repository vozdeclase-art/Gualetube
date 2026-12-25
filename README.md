# Gualetube

Una interfaz mínima tipo buscador que corre en GitHub Pages y guarda todo en el navegador. La pantalla muestra el buscador, un reproductor pequeño arriba y la lista de reproducción actual (abrible con el menú); no se navega a biblioteca ni playlists completas.

No hay cuenta, servidor ni base de datos. La información vive en `localStorage` del dispositivo/navegador donde la usás.

## Qué hace

- Buscar videos de YouTube como en la web: escribís y obtené hasta 20 resultados; la primera página se muestra en cuanto llega y la segunda se completa después.
- Si no está sonando nada, tocar un resultado lo reproduce. Si ya está sonando, tocar un resultado lo agrega a la cola y el video actual sigue.
- El menú (arriba a la izquierda, o dentro del reproductor cuando hay video) abre la lista de reproducción. Podés arrastrar las pistas con el botón presionado (mouse o ded) para reordenarlas y usar “Guardar lista” para guardar el orden como “Mi lista”.
- El reproductor pequeño está arriba, no abajo, y el buscador es grande (el doble de tamaño).
- Reproductor pequeño con play/pausa, anterior/siguiente y botón de cola. La cola se abre desde ahí y permite tocar o quitar videos siguientes.
- Guardar la biblioteca y las playlists en `localStorage`. La interfaz muestra buscador, reproductor y la lista actual; biblioteca/playlists completas quedan guardadas para uso interno.

## Buscador

El buscador de la barra superior busca en YouTube, no dentro de la biblioteca. Devuelve hasta 20 resultados: primero llega la página 1 y se muestra enseguida; la página 2 se busca después y completa la lista. Al tocar un resultado, si no hay nada sonando lo reproduce; si ya está sonando, lo agrega a la cola.

La búsqueda usa una instancia pública de Invidious a través de un proxy CORS, porque GitHub Pages es estático y no puede llamar directamente a la API de YouTube. Si el servicio no responde, se muestra un error y podés reintentar; la biblioteca y las playlists siguen funcionando. La reproducción siempre usa el reproductor oficial de YouTube, no un proxy de video.

## Pantalla apagada

Una web no puede forzar que un video de YouTube siga sonando con la pantalla bloqueada. Chrome/Android y Safari/iOS pueden suspender o descartar la pestaña, y el reproductor de YouTube no ofrece un background playback garantizado para webs; además, las políticas de la API de YouTube no permiten construir un reproductor de fondo.

Lo que hace Gualetube:

- no pausa la reproducción cuando ocultás la pestaña (la decisión la toma el navegador);
- si el navegador pausó el video y volvés a la pestaña, lo reanuda;
- mantiene los controles de play/pausa/siguiente con Media Session cuando la reproducción está visible.

No hay truco ni app nativa. Si necesitás reproducción garantizada con pantalla bloqueada, usá la app oficial de YouTube (según plan) o una app nativa. No prometemos lo que la web no puede cumplir.

## Despliegue en GitHub Pages

1. Creá un repo público llamado `Gualetube`.
2. Subí los archivos del repo (`index.html`, `styles.css`, `app.js`, `README.md`).
3. En `Settings > Pages`, elegí `Deploy from a branch`, branch `main`, carpeta `/ (root)`, y guardá.
4. Esperá un minuto y abrí `https://<usuario>.github.io/Gualetube/`.

Este repo ya quedó publicado con ese flujo; la URL está en la descripción del repo y en la configuración de Pages.

## Usar localmente

Desde la carpeta del proyecto:

```bash
python3 -m http.server 8000
```

Y abrí `http://localhost:8000/`.

## Notas

- Algunos videos tienen la reproducción incrustada deshabilitada y no van a reproducirse en el navegador.
- Si bloqueás pestañas o liberás memoria en el navegador, puede descartar la pestaña; la app intenta reanudar cuando podés volver.
- Borrar los datos del sitio en el navegador elimina la biblioteca y playlists. Hace una copia/exportación si necesitás conservarla.
- Gualetube no es oficialmente asociado a YouTube/Google.
