/** Parseo de cifras en notación española: "350.000" → 350000, "1.250,50" → 1250.5. */
export function parseSpanishNumber(token: string): number | null {
  const t = token.trim().replace(/\s/g, '');
  if (!/^\d[\d.,]*$/.test(t)) return null;
  let normalized: string;
  if (t.includes(',')) {
    normalized = t.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    normalized = t.replace(/\./g, '');
  } else {
    normalized = t;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

const WORD_NUMBERS: Record<string, number> = {
  un: 1,
  una: 1,
  uno: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
};

export function parseCount(token: string): number | null {
  const lower = token.toLowerCase();
  if (lower in WORD_NUMBERS) return WORD_NUMBERS[lower] ?? null;
  const n = parseSpanishNumber(lower);
  return n !== null && Number.isInteger(n) ? n : null;
}

export function formatNumberEs(n: number): string {
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2, useGrouping: 'always' }).format(
    n,
  );
}
