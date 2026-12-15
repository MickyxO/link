// Detección de claves, tokens y archivos sensibles en diffs de Link.
// Sin efectos secundarios al importarse.

export const CLAVES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'clave privada'],
  [/\bAIza[0-9A-Za-z_-]{35}/, 'clave de Google'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, 'clave de AWS'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}|\bgithub_pat_[A-Za-z0-9_]{40,}/, 'token de GitHub'],
  [/\bglpat-[A-Za-z0-9_-]{20,}/, 'token de GitLab'],
  [/\bsk-[A-Za-z0-9_-]{20,}/, 'clave de API'],
  [/\b[sr]k_live_[A-Za-z0-9]{16,}/, 'clave de Stripe'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'JWT'],
  [/\b[a-z][a-z0-9+]*:\/\/[^\s:/@'"`$]+:[^\s@'"`$<{]{4,}@/i, 'URL con contraseña'],
];

export const ARCHIVO_SENSIBLE = /(^|\/)(\.env(\.(?!example|sample)[^/]*)?|.*\.(pem|key|pfx|p12)|credentials\.json|id_rsa)$/i;

const CLAVE_GENERICA = /(?:password|passwd|secret|api_?key|token|contrase(?:ñ|n)a|clave)["']?\s*[:=]\s*(["'])((?:(?!\1)[^\s])+)\1/gi;

/** Indica si una cadena parece un secreto real y no texto común o marcador de plantilla. */
export function pareceSecreto(valor) {
  if (typeof valor !== 'string' || valor.length < 16 || /\s/.test(valor)) return false;
  if (/^(?:\$\{|<|\{)/.test(valor)) return false;
  const tipos = [
    /[a-z]/.test(valor),
    /[A-Z]/.test(valor),
    /\d/.test(valor),
    /[^a-zA-Z0-9\s]/.test(valor),
  ].filter(Boolean).length;
  if (tipos >= 3) return true;
  return valor.length >= 20 && (/^[0-9a-f]+$/i.test(valor) || /^[A-Za-z0-9+/]+={0,2}$/.test(valor));
}

function detectarClaveEnLinea(linea) {
  for (const [re, descripcion] of CLAVES) {
    if (re.test(linea)) return descripcion;
  }
  for (const m of linea.matchAll(CLAVE_GENERICA)) {
    if (pareceSecreto(m[2])) return 'posible clave escrita en el código';
  }
  return null;
}

/** Busca posibles claves en líneas agregadas de un diff y archivos sensibles en la lista dada. */
export function buscarClaves(diff, archivos = []) {
  const h = archivos.filter((a) => ARCHIVO_SENSIBLE.test(a)).map((a) => `${a}: archivo sensible`);
  let archivo = '';
  let n = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) { archivo = l.slice(4).replace(/^b\//, '').trim(); continue; }
    const m = /^@@ -\S+ \+(\d+)/.exec(l);
    if (m) { n = Number(m[1]); continue; }
    if (l.startsWith('+')) {
      // No se imprime el valor: este texto acaba en registros.
      const q = detectarClaveEnLinea(l);
      if (q) h.push(`${archivo}:${n}: ${q}`);
      n++;
    } else if (l.startsWith(' ')) {
      n++;
    }
  }
  return h;
}
