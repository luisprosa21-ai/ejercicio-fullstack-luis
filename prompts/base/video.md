# Medio: vídeo bruto

Recibes UN vídeo bruto continuo grabado con móvil recorriendo el inmueble.

- Los tiempos `startSec`/`endSec` y `atSec` son segundos sobre ese vídeo, con 2 decimales.
- Elige tramos estables: evita barridos rápidos, desenfoques, giros bruscos, reflejos del operador y personas.
- Cada clip necesita un punto focal inequívoco y una composición limpia.
  Descarta planos muertos: suelo, muros lisos, vallas o mallas perimetrales.
- Evita partir un mismo movimiento continuo de cámara en dos clips seguidos con un pequeño salto temporal
  (jump cut); cada cambio de clip debe aportar un cambio claro de encuadre, escala o espacio.
- Si un tramo termina en un giro de cámara, marca `endsOnTurn: true` (el sistema recortará el final).
- Descarta zonas puramente técnicas o comunes sin valor (rellanos, escaleras comunitarias, cuartos de contadores).
  Cualquier espacio secundario o de tránsito solo entra si su calidad visual o su valor narrativo compite al
  mismo nivel que el resto del montaje.
- Ten en cuenta el audio solo como contexto: los datos hablados NO prevalecen sobre los datos verificados.
