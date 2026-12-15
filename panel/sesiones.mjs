// Lista sesiones de Claude Code asociadas a un proyecto sin leer archivos completos.
// Lee solo los primeros y últimos 256 KB de cada .jsonl y guarda en memoria lo leído por tamaño y mtime.
import fs from 'node:fs';
import path from 'node:path';
import { rutaClaude, dentro, proyecto, encargosDe } from '../scripts/datos.mjs';

const BLOQUE_BYTES = 256 * 1024;
const RECIENTE_MS = 10 * 60 * 1000;
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TITULO_VACIO = 'Sesión sin título';

// Caché en memoria: ruta completa -> { tam, mtime, datos }
const cacheArchivos = new Map();

// Convierte una ruta al formato de nombre de carpeta que usa Claude Code.
export function codificarCarpeta(ruta) {
  return String(ruta || '').replace(/[^a-zA-Z0-9]/g, '-');
}

function normalizarTitulo(texto) {
  const unaLinea = String(texto || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!unaLinea) return '';
  if (unaLinea.length <= 100) return unaLinea;
  return `${unaLinea.slice(0, 99).trimEnd()}…`;
}

function extraerTextoUsuario(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const partes = [];
  for (const item of content) {
    if (item && item.type === 'text' && typeof item.text === 'string') {
      partes.push(item.text);
    }
  }
  return partes.join('\n');
}

// Limpia etiquetas inyectadas por el IDE o Claude (<ide_opened_file>, <pasted_content ...>, <system-reminder>, etc.).
export function limpiarMensajeUsuario(crudo) {
  const texto = String(crudo || '');
  const mCmd = /<command-name>([\s\S]*?)<\/command-name>/i.exec(texto);
  if (mCmd) {
    const cmd = normalizarTitulo(mCmd[1]);
    if (cmd) return cmd;
  }
  let limpio = texto;
  let previo;
  do {
    previo = limpio;
    limpio = limpio.replace(/<([a-z][a-z0-9]*(?:[-_][a-z0-9]+)+)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi, ' ');
  } while (limpio !== previo);
  limpio = limpio.replace(/<\/?[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+(?:\s[^>]*)?\/?>/gi, ' ');
  return normalizarTitulo(limpio);
}

function leerFragmento(fd, largo, posicion) {
  const buf = Buffer.allocUnsafe(largo);
  let total = 0;
  while (total < largo) {
    const n = fs.readSync(fd, buf, total, largo - total, posicion + total);
    if (n <= 0) break;
    total += n;
  }
  return buf.subarray(0, total).toString('utf8');
}

function procesarLineas(texto, estado) {
  for (const linea of texto.split(/\r?\n/)) {
    if (!linea) continue;
    let j;
    try { j = JSON.parse(linea); } catch { continue; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) continue;

    if (typeof j.cwd === 'string' && j.cwd.trim() && !estado.cwdsVistos.has(j.cwd)) {
      estado.cwdsVistos.add(j.cwd);
      estado.cwds.push(j.cwd);
    }
    if (typeof j.relocatedCwd === 'string' && j.relocatedCwd.trim() && !estado.cwdsVistos.has(j.relocatedCwd)) {
      estado.cwdsVistos.add(j.relocatedCwd);
      estado.cwds.push(j.relocatedCwd);
    }

    if (j.type === 'custom-title' && typeof j.customTitle === 'string') {
      const t = normalizarTitulo(j.customTitle);
      if (t) estado.customTitle = t;
      continue;
    }

    if (j.type === 'ai-title' && typeof j.aiTitle === 'string') {
      const t = normalizarTitulo(j.aiTitle);
      if (t) estado.aiTitle = t;
      continue;
    }

    if (!estado.primerMensaje && j.type === 'user' && !j.isMeta && !j.isSidechain) {
      const msg = j.message;
      if (msg && (!msg.role || msg.role === 'user')) {
        const t = limpiarMensajeUsuario(extraerTextoUsuario(msg.content));
        if (t) estado.primerMensaje = t;
      }
    }
  }
}

function leerMetadatosArchivo(rutaArchivo, nombreCarpeta, st) {
  const mtime = Math.trunc(st.mtimeMs);
  const previo = cacheArchivos.get(rutaArchivo);
  if (previo && previo.tam === st.size && previo.mtime === mtime) {
    return previo.datos;
  }

  const estado = {
    cwds: [],
    cwdsVistos: new Set(),
    customTitle: '',
    aiTitle: '',
    primerMensaje: '',
  };

  const fd = fs.openSync(rutaArchivo, 'r');
  try {
    if (st.size <= BLOQUE_BYTES * 2) {
      if (st.size > 0) {
        procesarLineas(leerFragmento(fd, st.size, 0), estado);
      }
    } else {
      // Solo se leen los primeros y los últimos 256 KB; nunca el archivo completo.
      procesarLineas(leerFragmento(fd, BLOQUE_BYTES, 0), estado);
      procesarLineas(leerFragmento(fd, BLOQUE_BYTES, st.size - BLOQUE_BYTES), estado);
    }
  } finally {
    fs.closeSync(fd);
  }

  const carpetaNorm = nombreCarpeta.toLowerCase();
  const cwdCoincide = estado.cwds.find((c) => codificarCarpeta(c).toLowerCase() === carpetaNorm);
  const carpeta = cwdCoincide || estado.cwds[0] || null;
  const titulo = estado.customTitle || estado.aiTitle || estado.primerMensaje || TITULO_VACIO;
  const datos = { carpeta, titulo };

  cacheArchivos.set(rutaArchivo, { tam: st.size, mtime, datos });
  return datos;
}

function encargosDelProyectoPorSesion(idProyecto) {
  const porSesion = new Map();
  const lista = encargosDe(idProyecto);
  const ordenados = [...lista].sort((a, b) => {
    const fa = Date.parse(a?.creado || '') || 0;
    const fb = Date.parse(b?.creado || '') || 0;
    return fa - fb || String(a?.id || '').localeCompare(String(b?.id || ''));
  });
  for (const e of ordenados) {
    const sid = e?.sesion?.id;
    if (!sid || !e?.id) continue;
    const clave = String(sid).toLowerCase();
    if (!porSesion.has(clave)) porSesion.set(clave, []);
    porSesion.get(clave).push(e.id);
  }
  return porSesion;
}

export function sesionesDeProyecto(idProyecto, { ahoraMs = Date.now() } = {}) {
  const p = proyecto(idProyecto);
  const raiz = rutaClaude();
  if (!fs.existsSync(raiz)) return [];

  let carpetas;
  try {
    carpetas = fs.readdirSync(raiz, { withFileTypes: true });
  } catch {
    return [];
  }

  const porSesion = encargosDelProyectoPorSesion(p.id);
  const encontradas = new Map();
  const vistas = new Set();

  for (const entrada of carpetas) {
    if (!entrada.isDirectory()) continue;
    const nombreCarpeta = entrada.name;
    const dirCarpeta = path.join(raiz, nombreCarpeta);

    let archivos;
    try {
      archivos = fs.readdirSync(dirCarpeta, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const item of archivos) {
      if (!item.isFile() || !item.name.endsWith('.jsonl')) continue;
      const id = item.name.slice(0, -6);
      if (!RE_UUID.test(id)) continue;

      const rutaArchivo = path.join(dirCarpeta, item.name);
      vistas.add(rutaArchivo);

      let st;
      let meta;
      try {
        st = fs.statSync(rutaArchivo);
        if (!st.isFile()) continue;
        meta = leerMetadatosArchivo(rutaArchivo, nombreCarpeta, st);
      } catch {
        // Un archivo ilegible o borrado mientras se escanea no tumba la lista.
        continue;
      }

      const encargos = porSesion.get(id.toLowerCase()) || [];
      const enProyecto = Boolean(meta.carpeta && p.ruta && dentro(meta.carpeta, p.ruta));
      if (!enProyecto && encargos.length === 0) continue;

      const mtimeMs = st.mtimeMs;
      const previa = encontradas.get(id.toLowerCase());
      if (previa && previa.mtimeMs >= mtimeMs) continue;

      encontradas.set(id.toLowerCase(), {
        id,
        titulo: meta.titulo,
        ultimo: new Date(mtimeMs).toISOString(),
        reciente: (ahoraMs - mtimeMs) < RECIENTE_MS,
        carpeta: meta.carpeta,
        encargos,
        mtimeMs,
      });
    }
  }

  // Limpia de la caché las entradas de archivos que ya no existen en la carpeta actual.
  for (const ruta of cacheArchivos.keys()) {
    if (!vistas.has(ruta) && dentro(ruta, raiz)) {
      cacheArchivos.delete(ruta);
    }
  }

  return [...encontradas.values()]
    .sort((a, b) => b.mtimeMs - a.mtimeMs || a.id.localeCompare(b.id))
    .map(({ mtimeMs: _, ...sesion }) => sesion);
}
