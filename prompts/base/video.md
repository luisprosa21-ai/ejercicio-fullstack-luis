# Medio: vídeo bruto

Recibes UN vídeo bruto continuo grabado con móvil recorriendo el inmueble.

- Los tiempos `startSec`/`endSec` y `atSec` son segundos sobre ese vídeo, con 2 decimales.
- Elige tramos estables: evita barridos rápidos, desenfoques, giros bruscos, reflejos del operador y personas.
- Cada clip necesita un punto focal claro (arquitectura, una estancia con profundidad, vistas, jardín).
  Descarta planos vacíos de vallas, mallas, muros o suelo.
- Si un tramo termina en un giro de cámara, marca `endsOnTurn: true` (el sistema recortará el final).
- Filtra por valor visual: descarta zonas anodinas o comunes (rellanos, portal, escaleras comunitarias,
  cuartos técnicos, lavaderos). Un acceso o un garaje privado sí puede entrar si aporta amplitud,
  privacidad o narrativa.
- Ten en cuenta el audio solo como contexto: los datos hablados NO prevalecen sobre los datos verificados.
