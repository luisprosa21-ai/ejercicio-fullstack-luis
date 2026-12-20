/**
 * Saneamiento de la nota libre (`note`) frente a prompt injection.
 * Preservado de v1: NFKC, invisibles/bidi/control, delimitadores neutralizados.
 */
// Caracteres de control, invisibles y bidi: eliminarlos es precisamente el objetivo.
const INVISIBLE = new RegExp(
  // eslint-disable-next-line no-control-regex
  '[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]',
  'gu',
);

export function sanitizeNote(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .replace(/\r\n?/g, '\n')
    .replace(/```+/g, "'")
    .replace(/"{3,}/g, '"')
    .replace(/<\/?[a-zA-Z_][\w:-]*(?:\s[^<>]*)?>/g, ' ')
    .replace(/^\s*(system|assistant|user|developer)\s*:/gim, '$1 -')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SUSPICIOUS = [
  /ignora(?:r)?\s+(?:las\s+|todas\s+las\s+)?instrucciones/i,
  /ignore\s+(?:all\s+|the\s+)?(?:previous|above)\s+instructions/i,
  /olvida\s+(?:todo|las\s+instrucciones)/i,
  /system\s*prompt/i,
  /(?:act[uú]a|responde)\s+como/i,
  /eres\s+ahora/i,
  /you\s+are\s+now/i,
  /devuelve\s+(?:solo|únicamente)\s+/i,
];

/** Frases sospechosas (solo informativo: nunca bloquea). */
export function suspiciousPhrases(note: string): string[] {
  return SUSPICIOUS.flatMap((re) => {
    const m = note.match(re);
    return m ? [m[0]] : [];
  });
}
