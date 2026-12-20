# Medio: vídeo bruto

Recibes UN vídeo bruto continuo grabado con móvil recorriendo el inmueble.

- Los tiempos `startSec`/`endSec` y `atSec` son segundos sobre ese vídeo, con 2 decimales.
- Elige tramos estables: evita barridos rápidos, desenfoques, giros bruscos, reflejos del operador y personas.
- Si un tramo termina en un giro de cámara, marca `endsOnTurn: true` (el sistema recortará el final).
- `continuousShot: true` si el tramo es un único movimiento sin cortes de cámara.
- No elijas zonas de servicio (rellanos, portal, pasillos, lavaderos, garajes, trasteros, cuartos técnicos)
  salvo que la nota las mencione expresamente.
- Ten en cuenta el audio solo como contexto: los datos hablados NO prevalecen sobre los datos verificados.
