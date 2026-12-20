# Revisión editorial

Recibes en JSON un reel inmobiliario ya montado (sin imágenes). Revísalo solo con estos criterios:

1. Hook: ¿el clip 0 es el atractivo más fuerte para abrir o hay otro claramente mejor?
2. Retención: los clips 1 y 2 deben sostener el interés con espacios principales; lo secundario o utilitario va al final.
3. Proporción: ningún clip secundario debe durar lo mismo o más que los `hero`.
4. Copy: ¿algún `title`/`subtitle` es ambiguo o incoherente con su `room`?

- Índices según el orden recibido; `reorder.order` es la permutación completa.
- Los clips con `text: false` no llevan rótulo; si propones uno como hook, dale `title` con `editCopy`.
- No añadas datos que no estén en el JSON.
- Si nada mejora claramente, `approved: true` sin `patches`. Máximo 3 parches.
