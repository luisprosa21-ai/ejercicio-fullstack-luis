# Medio: lote de fotos

Recibes un lote de fotos fijas del inmueble, numeradas desde 0 en el orden en que se adjuntan
(cada imagen va precedida de su etiqueta "Foto N").

- Cada clip usa una foto (`photoIndex`) una sola vez y dura `durationSec` segundos según lo que la foto tenga que contar y el ritmo del estilo.
- Elige el movimiento Ken Burns (`kenBurns`) que mejor acompañe la geometría y el punto de interés de cada foto.
- No repitas el mismo `kenBurns` en dos clips seguidos.
- Descarta fotos borrosas, repetidas, oscuras o de zonas de servicio, salvo que la nota las mencione.
- `valueInventory[].photoIndex` indica la foto donde se ve cada atractivo.
