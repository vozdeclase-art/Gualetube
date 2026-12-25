# Gualetube

Una interfaz tipo YouTube que corre en GitHub Pages y guarda todo en el navegador: biblioteca, playlists y reproducción con el reproductor oficial de YouTube.

No hay cuenta, servidor ni base de datos. La información vive en `localStorage` del dispositivo/navegador donde la usás.

## Qué hace

- Agregar videos por enlace (`watch?v=`, `youtu.be/`, Shorts, embed) o pegando el ID de 11 caracteres.
- Traer título, canal y miniatura con la API oEmbed de noEmbed; si no llega, el video queda igualmente agregado con un nombre provisional.
- Crear playlists, agregar/quitar videos, reordenar con las flechas y eliminarlos.
- Buscar dentro de tu biblioteca.
- Reproducir con el iframe player de YouTube, automático, anterior/siguiente, repetir y aleatorio.
- Guardar la playlist y el video actual en `localStorage`.

## Pantalla apagada

Lo máximo que se puede hacer desde una web es:

- no pausar la reproducción cuando la pestaña se oculta;
- mantener activa la Media Session (controles de play/pausa/siguiente en el equipo);
- intentar retomar la reproducción si el navegador la pausó al ir a segundo plano;
- volver a reproducir al volver a la pestaña.

Aun así, **no hay una garantía**: Chrome/Android y Safari/iOS pueden suspender o descartar la pestaña, y el reproductor de YouTube no expone un modo de background playback garantizado para webs. En iPhone suele ser el caso más estricto. Si el video se pausa, volvé a la pestaña: el intento es reanudarlo. Si el navegador descartó la pestaña, puede hacer falta volver a entrar y tocar play.

Esto es una web, no una app nativa. Para reproducción garantizada con pantalla bloqueada hace falta una app nativa (o la app oficial de YouTube con su respectivo plan).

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
