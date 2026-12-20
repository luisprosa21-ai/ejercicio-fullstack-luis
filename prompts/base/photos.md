# Medio: lote de fotos

Recibes un lote de fotos fijas del inmueble, numeradas desde 0 en el orden en que se adjuntan
(cada imagen va precedida de su etiqueta "Foto N").

- Cada clip usa una foto (`photoIndex`) una sola vez y dura `durationSec` segundos dentro del rango del estilo.
- Elige el movimiento Ken Burns (`kenBurns`) según la composición:
  `zoom_in` para detalles o centros de interés, `zoom_out` para revelar amplitud,
  `pan_left`/`pan_right` para estancias anchas, `pan_up` para alturas o fachadas.
- No repitas el mismo `kenBurns` en dos clips seguidos.
- Descarta fotos borrosas, repetidas, oscuras o de zonas de servicio, salvo que la nota las mencione.
- `valueInventory[].photoIndex` indica la foto donde se ve cada atractivo.
