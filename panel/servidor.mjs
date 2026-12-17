#!/usr/bin/env node
// Servidor HTTP local del panel de Link. Lee datos y abre Claude en una terminal para continuar o iniciar sesiones.
// Solo usa módulos incluidos en Node. Escucha únicamente en 127.0.0.1.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  Aviso,
  rutaCasa,
  rutaAgy,
  leerJson,
  guardarJson,
  dirProyecto,
  idsProyectos,
  proyecto,
  encargosDe,
  consumoPorDia,
} from '../scripts/datos.mjs';
import { rendimientoModelos } from '../scripts/aprendizaje.mjs';
import {
  planContinuar,
  planRetomar,
  planNueva,
  prepararPlanParaExe,
  ubicarClaude,
  comandoVisible,
  lanzarTerminal,
} from './continuar.mjs';
import { sesionesDeProyecto } from './sesiones.mjs';
import { consultarLimitesClaude } from './limites.mjs';
import { datosVentanita, datosDeSesion, escribirEnConsola as escribirEnConsolaVentanita } from './ventanita.mjs';
import { crearGestorAvisos } from './avisos.mjs';
import { crearMapaVentanas } from './ventanas.mjs';
import { leerSesionesVivas, buscarSesionViva } from './sesiones-vivas.mjs';

const DIR_PANEL = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(DIR_PANEL, 'web');
const LINK_SCRIPT = path.resolve(DIR_PANEL, '..', 'scripts', 'link.mjs');

const MAX_DIFF = 400 * 1024;
const MAX_CUERPO = 32 * 1024;
const MAX_CUERPO_AVISO = 1024 * 1024;
const MAX_MENSAJE = 2000;
const ESPERA_CONFIRMACION_MENSAJE_MS = 4000;
const MAX_TAREA = 4000;
const RE_ENCARGO_ID = /^([a-z0-9-]+)-(\d{3,})$/;
const RE_PROYECTO_ID = /^[a-z0-9-]+$/;
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RE_ID_VISIBLE = /^[A-Za-z0-9-]{1,64}$/;
const MAX_VISIBLES = 20;

const CABECERAS_SEGURIDAD = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'",
};

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

export function procesoVivo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function parsearCuota(texto) {
  const limites = [];
  for (const linea of String(texto || '').split(/\r?\n/)) {
    if (!linea.trim()) continue;
    const partes = linea.split('\t');
    if (partes.length < 3) continue;
    const grupo = partes[0].trim();
    const nombre = partes[1].trim();
    const restante = Number.parseFloat(partes[2].trim().replace('%', ''));
    if (!grupo || !nombre || Number.isNaN(restante)) continue;
    const reiniciaRaw = (partes[3] || '').trim();
    const reinicia = reiniciaRaw && !Number.isNaN(Date.parse(reiniciaRaw)) ? reiniciaRaw : null;
    limites.push({ grupo, nombre, restante, reinicia });
  }
  return limites;
}

const cacheAvance = new Map();

function archivoRelativoDeCopia(rutaCruda, copia) {
  const limpio = limpiarObjetivo(rutaCruda, copia);
  if (!limpio) return null;
  const norm = limpio.replaceAll('\\', '/').replace(/^\.\//, '');
  if (!norm || norm === '.' || norm === '.link' || norm.startsWith('.link/')) return null;
  return norm;
}

function procesarLineaAvance(entry, linea, copia) {
  if (!linea.trim()) return;
  let j;
  try { j = JSON.parse(linea); } catch { return; }

  if (j.event === 'init') {
    if (j.init?.model) entry.modeloInit = j.init.model;
    return;
  }
  if (j.event === 'result') {
    // El usage de result es el acumulado de la conversación: no se suma aquí.
    entry.activos.clear();
    return;
  }
  if (j.event !== 'step_update') return;
  const s = j.step_update;
  if (!s || typeof s !== 'object') return;

  if (s.usage && typeof s.usage === 'object' && s.state !== 'ACTIVE') {
    entry.uso.input_tokens += Number(s.usage.input_tokens) || 0;
    entry.uso.output_tokens += Number(s.usage.output_tokens) || 0;
    entry.uso.thinking_tokens += Number(s.usage.thinking_tokens) || 0;
    entry.uso.cache_read_tokens += Number(s.usage.cache_read_tokens) || 0;
  }

  if (!s.tool_name) return;
  const q = s.tool_info?.parameters || {};
  const objetivo = limpiarObjetivo(q.CommandLine || q.Path || '', copia);

  if (s.step_index !== undefined && s.step_index !== null) {
    if (s.state === 'ACTIVE') {
      entry.activos.delete(s.step_index);
      entry.activos.set(s.step_index, { herramienta: s.tool_name, objetivo });
    } else if (s.state === 'DONE' || s.state === 'ERROR') {
      entry.activos.delete(s.step_index);
    }
  }

  if (s.state === 'DONE' || s.state === 'ERROR') {
    entry.acciones += 1;
  }
  if (s.state === 'DONE' && (s.tool_name === 'edit_file' || s.tool_name === 'write_file')) {
    const rutaRel = archivoRelativoDeCopia(q.Path || q.path || '', copia);
    if (rutaRel && !entry.archivos.has(rutaRel)) {
      entry.archivos.set(rutaRel, s.tool_name === 'write_file' ? 'nuevo' : 'modificado');
    }
  }
}

export function avanceEnVivo(d, e, ahoraMs = Date.now()) {
  const clave = d ? path.resolve(String(d)) : '';
  const vivo = Boolean(e && e.estado === 'trabajando' && procesoVivo(e.pid));
  if (!vivo) {
    if (clave) cacheAvance.delete(clave);
    return null;
  }

  const ejecuciones = Array.isArray(e.ejecuciones) ? e.ejecuciones : [];
  const n = Number.isInteger(e.enCurso?.n) && e.enCurso.n > 0 ? e.enCurso.n : ejecuciones.length + 1;
  // Evita contar dos veces si el intento ya se guardó en ejecuciones.
  if (ejecuciones.some((r) => r?.n === n)) {
    if (clave) cacheAvance.delete(clave);
    return null;
  }

  const rutaLog = d ? path.join(d, `agy-${n}.jsonl`) : null;
  let st = null;
  if (rutaLog) {
    try { st = fs.statSync(rutaLog); } catch { st = null; }
  }

  let entry = clave ? cacheAvance.get(clave) : null;
  const reiniciar = !entry
    || entry.n !== n
    || entry.archivo !== rutaLog
    || !st
    || st.size < entry.offset;

  if (reiniciar) {
    entry = {
      n,
      archivo: rutaLog,
      offset: 0,
      restoBytes: Buffer.alloc(0),
      modeloInit: null,
      uso: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0 },
      acciones: 0,
      archivos: new Map(),
      activos: new Map(),
    };
    if (clave) cacheAvance.set(clave, entry);
  }

  if (st && rutaLog && st.size > entry.offset) {
    const porLeer = st.size - entry.offset;
    const buf = Buffer.alloc(porLeer);
    let totalLeido = 0;
    const fd = fs.openSync(rutaLog, 'r');
    try {
      while (totalLeido < porLeer) {
        const leido = fs.readSync(fd, buf, totalLeido, porLeer - totalLeido, entry.offset + totalLeido);
        if (leido <= 0) break;
        totalLeido += leido;
      }
    } finally {
      fs.closeSync(fd);
    }
    entry.offset += totalLeido;
    if (totalLeido > 0) {
      const bloque = entry.restoBytes.length
        ? Buffer.concat([entry.restoBytes, buf.subarray(0, totalLeido)])
        : buf.subarray(0, totalLeido);
      // En UTF-8 el byte 0x0A (\n) nunca forma parte de un carácter multibyte:
      // cortar en el último \n protege tanto líneas incompletas como UTF-8 partido.
      const ultimoNl = bloque.lastIndexOf(0x0a);
      if (ultimoNl === -1) {
        entry.restoBytes = Buffer.from(bloque);
      } else {
        const completo = bloque.subarray(0, ultimoNl).toString('utf8');
        entry.restoBytes = Buffer.from(bloque.subarray(ultimoNl + 1));
        for (const linea of completo.split(/\r?\n/)) {
          procesarLineaAvance(entry, linea, e.copia);
        }
      }
    }
  }

  let inicio = null;
  if (msDeFecha(e.enCurso?.inicio) !== null) {
    inicio = e.enCurso.inicio;
  } else if (st) {
    const ms = st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;
    inicio = new Date(ms).toISOString();
  } else if (msDeFecha(e.creado) !== null) {
    inicio = e.creado;
  }

  const inicioMs = msDeFecha(inicio);
  const segundos = inicioMs !== null ? Math.max(0, Math.floor((ahoraMs - inicioMs) / 1000)) : 0;
  const modelo = e.enCurso?.modelo || entry.modeloInit || ejecuciones.at(-1)?.modelo || e.modeloInicial || null;
  const clase = e.enCurso?.clase || ((Number(e.correcciones) || 0) > 0 ? `correccion-${e.correcciones}` : 'encargo');
  const actual = entry.activos.size > 0 ? { ...[...entry.activos.values()].at(-1) } : null;

  return {
    n,
    modelo,
    clase,
    inicio,
    segundos,
    uso: { ...entry.uso },
    acciones: entry.acciones,
    archivos: [...entry.archivos.entries()].map(([archivo, cambio]) => ({ archivo, cambio })),
    actual,
  };
}

export function resumirEncargo(e, { dir = null, ahoraMs = Date.now() } = {}) {
  const ejecuciones = Array.isArray(e.ejecuciones) ? e.ejecuciones : [];
  const vivo = e.estado === 'trabajando' && procesoVivo(e.pid);
  const d = dir || (e?.proyecto && e?.id ? path.join(dirProyecto(e.proyecto), 'encargos', e.id) : null);
  const avance = d ? avanceEnVivo(d, e, ahoraMs) : null;
  let espera = null;
  if (e.estado === 'aprobado') espera = 'integrar';
  else if (e.estado === 'por-revisar' || e.estado === 'revisado') espera = 'revisar';
  else if (e.estado === 'interrumpido' || (e.estado === 'trabajando' && !vivo)) espera = 'continuar';
  else if (e.estado === 'claude') espera = 'claude';

  // Suma cada ejecución terminada y, si hay intento en curso, su avance en vivo; nunca usa usoAcumulado.
  const uso = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0 };
  let segundos = 0;
  for (const r of ejecuciones) {
    segundos += r?.segundos || 0;
    if (!r?.uso) continue;
    uso.input_tokens += r.uso.input_tokens || 0;
    uso.output_tokens += r.uso.output_tokens || 0;
    uso.thinking_tokens += r.uso.thinking_tokens || 0;
    uso.cache_read_tokens += r.uso.cache_read_tokens || 0;
  }
  if (avance) {
    segundos += avance.segundos || 0;
    if (avance.uso) {
      uso.input_tokens += avance.uso.input_tokens || 0;
      uso.output_tokens += avance.uso.output_tokens || 0;
      uso.thinking_tokens += avance.uso.thinking_tokens || 0;
      uso.cache_read_tokens += avance.uso.cache_read_tokens || 0;
    }
  }

  return {
    id: e.id,
    proyecto: e.proyecto,
    titulo: e.titulo,
    tipo: e.tipo,
    modeloInicial: e.modeloInicial,
    modeloActual: avance?.modelo || ejecuciones.at(-1)?.modelo || e.modeloInicial,
    creado: e.creado || null,
    cerrado: e.cerrado || null,
    integrado: e.integrado || null,
    estado: e.estado,
    vivo,
    correcciones: e.correcciones || 0,
    correccionesUsuario: e.correccionesUsuario || [],
    correccionesClaude: e.correccionesClaude || [],
    resueltoPor: e.resueltoPor || null,
    segundos,
    uso,
    espera,
    avance,
    sesion: e.sesion && typeof e.sesion.id === 'string' ? { id: e.sesion.id } : null,
  };
}

function leerTexto(f) {
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
}

function recortarUtf8(buf) {
  let i = buf.length - 1;
  while (i >= 0 && (buf[i] & 0xc0) === 0x80) i--;
  if (i < 0) return '';
  const b = buf[i];
  const esperado = b < 0x80 ? 1 : (b & 0xe0) === 0xc0 ? 2 : (b & 0xf0) === 0xe0 ? 3 : 4;
  const fin = buf.length - i < esperado ? i : buf.length;
  return buf.subarray(0, fin).toString('utf8');
}

function leerDiff(archivo) {
  if (!fs.existsSync(archivo)) return { diff: '', diffRecortado: false };
  const st = fs.statSync(archivo);
  if (st.size <= MAX_DIFF) {
    return { diff: fs.readFileSync(archivo, 'utf8'), diffRecortado: false };
  }
  const fd = fs.openSync(archivo, 'r');
  try {
    const buf = Buffer.alloc(MAX_DIFF);
    const n = fs.readSync(fd, buf, 0, MAX_DIFF, 0);
    return { diff: recortarUtf8(buf.subarray(0, n)), diffRecortado: true };
  } finally {
    fs.closeSync(fd);
  }
}

function limpiarObjetivo(val, copia) {
  if (val === undefined || val === null || val === '') return null;
  let s = String(val);
  if (copia) {
    const variantes = [...new Set([copia, copia.replaceAll('\\', '/'), copia.replaceAll('/', '\\')])];
    for (const v of variantes) {
      if (!v) continue;
      if (process.platform === 'win32') {
        const esc = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        s = s.replace(new RegExp(esc, 'gi'), '.');
      } else {
        s = s.replaceAll(v, '.');
      }
    }
  }
  return s;
}

function limpiarError(msg, copia) {
  if (!msg) return null;
  const primera = String(msg).split(/\r?\n/)[0];
  const limpia = limpiarObjetivo(primera, copia);
  return limpia ? limpia.slice(0, 200) : null;
}

export function leerRegistroEncargo(d, e, desde = 0) {
  const archivos = fs.existsSync(d)
    ? fs.readdirSync(d)
      .map((nombre) => {
        const m = /^agy-(\d+)\.jsonl$/.exec(nombre);
        return m ? { nombre, n: Number(m[1]) } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.n - b.n)
    : [];

  const ejecuciones = Array.isArray(e.ejecuciones) ? e.ejecuciones : [];
  const vivo = e.estado === 'trabajando' && procesoVivo(e.pid);
  const todos = [];
  const activos = new Map();

  for (let idx = 0; idx < archivos.length; idx++) {
    const { nombre, n } = archivos[idx];
    const esUltima = idx === archivos.length - 1;
    const ejMeta = ejecuciones.find((x) => x?.n === n) || ejecuciones[n - 1] || null;
    const texto = fs.readFileSync(path.join(d, nombre), 'utf8');
    let inicioEmitido = false;

    for (const linea of texto.split(/\r?\n/)) {
      if (!linea.trim()) continue;
      let j;
      try { j = JSON.parse(linea); } catch { continue; }

      if (!inicioEmitido && j.event === 'init') {
        inicioEmitido = true;
        todos.push({
          i: todos.length,
          ejecucion: n,
          clase: 'inicio',
          herramienta: null,
          objetivo: j.init?.model || ejMeta?.modelo || e.modeloInicial || null,
          segundos: null,
          error: null,
        });
        continue;
      }

      if (j.event === 'step_update') {
        const s = j.step_update;
        if (!s?.tool_name) continue;
        const q = s.tool_info?.parameters || {};
        const objetivo = limpiarObjetivo(q.CommandLine || q.Path || '', e.copia);

        if (esUltima && vivo && s.step_index !== undefined && s.step_index !== null) {
          if (s.state === 'ACTIVE') {
            activos.delete(s.step_index);
            activos.set(s.step_index, { herramienta: s.tool_name, objetivo });
          } else if (s.state === 'DONE' || s.state === 'ERROR') {
            activos.delete(s.step_index);
          }
        }

        if (s.state === 'DONE' || s.state === 'ERROR') {
          // Nunca se incluye output ni el contenido leído/escrito por la herramienta.
          todos.push({
            i: todos.length,
            ejecucion: n,
            clase: 'herramienta',
            herramienta: s.tool_name,
            objetivo,
            segundos: typeof s.duration_seconds === 'number' ? Math.round(s.duration_seconds * 10) / 10 : null,
            error: s.state === 'ERROR'
              ? (limpiarError(s.tool_info?.error?.message, e.copia) || s.tool_info?.error?.type || 'ERROR')
              : null,
          });
        }
        continue;
      }

      if (j.event === 'result') {
        if (esUltima) activos.clear();
        const r = j.result || {};
        todos.push({
          i: todos.length,
          ejecucion: n,
          clase: 'fin',
          herramienta: null,
          objetivo: r.status || null,
          // En result, duration_seconds es acumulado de la conversación: usar los segundos guardados en encargo.json.
          segundos: typeof ejMeta?.segundos === 'number' ? ejMeta.segundos : null,
          error: r.error ? limpiarError(r.error, e.copia) : (r.status && r.status !== 'SUCCESS' ? String(r.status) : null),
        });
      }
    }
  }

  const inicio = Number.isFinite(desde) && desde > 0 ? Math.floor(desde) : 0;
  const actual = vivo && activos.size > 0 ? [...activos.values()].at(-1) : null;
  return { siguiente: todos.length, eventos: todos.slice(inicio), actual };
}

function responder(req, res, codigo, tipo, cuerpo, extras = {}) {
  const buf = Buffer.isBuffer(cuerpo) ? cuerpo : Buffer.from(cuerpo, 'utf8');
  res.writeHead(codigo, {
    ...CABECERAS_SEGURIDAD,
    'Content-Type': tipo,
    'Content-Length': buf.length,
    ...extras,
  });
  if (req.method === 'HEAD') res.end();
  else res.end(buf);
}

function responderJson(req, res, codigo, datos, extras = {}) {
  responder(req, res, codigo, 'application/json; charset=utf-8', JSON.stringify(datos), extras);
}

function leerUsuario() {
  try {
    const datos = leerJson(path.join(rutaCasa(), 'usuario.json'), null);
    if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return { nombre: null };
    if (typeof datos.nombre !== 'string') return { nombre: null };
    const limpio = datos.nombre.replace(/[\r\n]+/g, ' ').trim().slice(0, 30).trim();
    return { nombre: limpio || null };
  } catch {
    return { nombre: null };
  }
}

function construirEstadoInterno(estadoFondo, { sesiones = null } = {}) {
  const ahoraMs = Date.now();
  const proyectos = [];
  const encargos = [];
  const encargosCrudos = [];
  const vivosDirs = new Set();

  for (const id of idsProyectos()) {
    let p;
    try { p = proyecto(id); } catch { continue; }
    const es = encargosDe(id);
    let abiertos = 0;
    let aprobados = 0;
    let descartados = 0;
    let ultimo = null;

    for (const e of es) {
      if (!['integrado', 'descartado', 'fallo-preparacion'].includes(e.estado)) abiertos++;
      if (['aprobado', 'integrado'].includes(e.estado)) aprobados++;
      if (e.estado === 'descartado') descartados++;
      const marca = e.integrado || e.cerrado || e.creado || null;
      if (marca && (!ultimo || marca > ultimo)) ultimo = marca;
      const dEnc = path.join(dirProyecto(id), 'encargos', e.id);
      const resumen = resumirEncargo(e, { dir: dEnc, ahoraMs });
      if (resumen.vivo) vivosDirs.add(path.resolve(dEnc));
      encargos.push(resumen);
      encargosCrudos.push({ crudo: e, vivo: resumen.vivo });
    }

    proyectos.push({
      id: p.id,
      nombre: p.nombre,
      ruta: p.ruta,
      verificaciones: (p.verificaciones || []).map((v) => v.nombre),
      encargos: { total: es.length, abiertos, aprobados, descartados },
      ultimo,
    });
  }

  // Olvida jobs que ya no están vivos o dejaron de existir.
  for (const clave of cacheAvance.keys()) {
    if (!vivosDirs.has(clave)) cacheAvance.delete(clave);
  }

  encargos.sort((a, b) => (b.creado || '').localeCompare(a.creado || '') || b.id.localeCompare(a.id));
  const bitacora = leerJson(path.join(rutaCasa(), 'saludo.json'), null);
  const usuario = leerUsuario();

  return {
    estado: {
      ahora: new Date(ahoraMs).toISOString(),
      usuario,
      bitacora,
      mensaje: mensajeDeLink(encargosCrudos, proyectos, bitacora, ahoraMs, { sesiones }),
      avisos: avisosAutomaticos(encargos, proyectos),
      midiendo: estadoFondo.midiendo,
      medidoEn: estadoFondo.medidoEn,
      cuota: estadoFondo.cuota,
      proyectos,
      encargos,
      rendimiento: rendimientoModelos(encargosCrudos.map((x) => x.crudo)),
      consumo: consumoPorDia(),
    },
    encargosCrudos,
    ahoraMs,
  };
}

function construirEstado(estadoFondo) {
  return construirEstadoInterno(estadoFondo, { sesiones: leerSesionesVivas() }).estado;
}

const TREINTA_MIN_MS = 30 * 60 * 1000;
const TRES_MIN_MS = 3 * 60 * 1000;
const DOS_HORAS_MS = 2 * 60 * 60 * 1000;
const PREFIJO_DORMIDO = 'Ando descansando. Lo último que hicimos: ';

const ETIQUETAS_BITACORA = Object.freeze({
  reposo: 'Todo bien por aquí',
  esperando: '¿Qué dices?',
  revisando: 'Le estoy echando un ojo',
  preparando: 'Preparando todo',
  trabajando: 'Estoy en eso',
  pensando: 'Claude está analizando',
  afinando: 'Afinando detalles',
  festejando: '¡Listo, ya quedó!',
  mareado: 'Algo se atoró',
  cansado: 'Ya nos queda poco límite',
  dormido: 'Aquí ando si me necesitas',
});

function msDeFecha(fecha) {
  if (typeof fecha !== 'string' || !fecha.trim()) return null;
  const ms = Date.parse(fecha);
  return Number.isNaN(ms) ? null : ms;
}

function fechaEnMarcha(e) {
  const candidatas = [e.creado, e.enCurso?.inicio];
  if (Array.isArray(e.ejecuciones)) {
    for (const r of e.ejecuciones) candidatas.push(r?.fecha);
  }
  if (Array.isArray(e.revisiones)) {
    for (const r of e.revisiones) candidatas.push(r?.fecha);
  }
  let mejor = null;
  for (const f of candidatas) {
    const ms = msDeFecha(f);
    if (ms !== null && (!mejor || ms > mejor.ms)) mejor = { fecha: f, ms };
  }
  return mejor;
}

function fechaUltimoHecho(e) {
  const ejecuciones = Array.isArray(e.ejecuciones) ? e.ejecuciones : [];
  const revisiones = Array.isArray(e.revisiones) ? e.revisiones : [];
  let principal = null;
  if (e.estado === 'por-revisar' || e.estado === 'interrumpido' || e.estado === 'trabajando') {
    principal = ejecuciones.at(-1)?.fecha;
  } else if (e.estado === 'revisado' || e.estado === 'claude') {
    principal = revisiones.at(-1)?.fecha;
  } else if (e.estado === 'aprobado' || e.estado === 'descartado') {
    principal = e.cerrado;
  } else if (e.estado === 'integrado') {
    principal = e.integrado;
  } else if (e.estado === 'fallo-preparacion' || e.estado === 'preparando') {
    principal = e.creado;
  }
  for (const f of [principal, e.cerrado, e.creado]) {
    const ms = msDeFecha(f);
    if (ms !== null) return { fecha: f, ms };
  }
  return null;
}

function textoDeEncargo(e, vivo, proyectos) {
  const titulo = e.titulo;
  const proyectoNombre = proyectos.find((p) => p?.id === e.proyecto)?.nombre || e.proyecto;
  const ejecuciones = Array.isArray(e.ejecuciones) ? e.ejecuciones : [];
  const modelo = e.enCurso?.modelo || ejecuciones.at(-1)?.modelo || e.modeloInicial;
  const correcciones = Number(e.correcciones) || 0;

  if (vivo) {
    return correcciones > 0
      ? `Le encontré unos detalles a «${titulo}» de ${proyectoNombre} y Gemini ya los está arreglando (corrección ${correcciones}).`
      : `Gemini ya está con «${titulo}» de ${proyectoNombre}, usando ${modelo}. Cuando acabe, lo reviso.`;
  }

  switch (e.estado) {
    case 'preparando':
      return `Estoy preparando una copia aparte de ${proyectoNombre} para «${titulo}». Tu proyecto no se toca.`;
    case 'por-revisar':
      return `Gemini ya acabó «${titulo}» de ${proyectoNombre}. Ahora me toca revisarlo.`;
    case 'revisado':
      return `«${titulo}» de ${proyectoNombre} ya pasó las pruebas. Estoy leyendo los cambios con calma antes de aprobarlo.`;
    case 'interrumpido':
    case 'trabajando':
      return `«${titulo}» de ${proyectoNombre} se quedó a la mitad. Si quieres, lo retomamos donde iba.`;
    case 'claude':
      return `A Gemini no le salió «${titulo}» de ${proyectoNombre}, así que lo estoy terminando yo.`;
    case 'aprobado':
      return `Ya revisé «${titulo}» de ${proyectoNombre} y quedó bien. ¿Lo paso a tu proyecto?`;
    case 'integrado': {
      const cierre = e.resueltoPor === 'claude'
        ? 'Lo terminé yo.'
        : correcciones === 0
          ? 'Salió a la primera.'
          : correcciones === 1
            ? 'Le hicimos 1 corrección.'
            : `Le hicimos ${correcciones} correcciones.`;
      return `Listo, «${titulo}» ya está en ${proyectoNombre}. ${cierre}`;
    }
    case 'descartado':
      return `Dejamos «${titulo}» fuera de ${proyectoNombre}. Tu proyecto quedó igual.`;
    case 'fallo-preparacion':
      return `No pude preparar la copia de ${proyectoNombre} para «${titulo}». Tu proyecto quedó igual; si quieres, lo intentamos otra vez.`;
    default:
      return null;
  }
}

function animacionDeEncargo(e, vivo, hechoMs, ahoraMs) {
  const correcciones = Number(e.correcciones) || 0;
  if (vivo) {
    return correcciones > 0
      ? { animacion: 'afinando', etiqueta: 'Gemini está afinando detalles' }
      : { animacion: 'trabajando', etiqueta: 'Gemini está chambeando' };
  }
  switch (e.estado) {
    case 'preparando':
      return { animacion: 'preparando', etiqueta: 'Preparando todo' };
    case 'por-revisar':
    case 'revisado':
      return { animacion: 'revisando', etiqueta: 'Le estoy echando un ojo' };
    case 'interrumpido':
    case 'trabajando':
      return { animacion: 'mareado', etiqueta: 'Algo se atoró, ¿lo vemos?' };
    case 'fallo-preparacion':
      return { animacion: 'mareado', etiqueta: 'No pude prepararlo' };
    case 'claude':
      return { animacion: 'preparando', etiqueta: 'Lo estoy terminando yo' };
    case 'aprobado':
      return { animacion: 'esperando', etiqueta: 'Ya quedó, ¿lo integro?' };
    case 'integrado':
      return (ahoraMs - hechoMs) < TRES_MIN_MS
        ? { animacion: 'festejando', etiqueta: '¡Listo, ya quedó!' }
        : { animacion: 'reposo', etiqueta: 'Todo bien por aquí' };
    case 'descartado':
      return { animacion: 'reposo', etiqueta: 'Todo bien por aquí' };
    default:
      return { animacion: 'reposo', etiqueta: 'Todo bien por aquí' };
  }
}

function aplicarDescanso(res, fechaMs, ahoraMs) {
  if (res.animacion === 'reposo' && fechaMs !== null && (ahoraMs - fechaMs) > DOS_HORAS_MS) {
    return {
      ...res,
      mensaje: `${PREFIJO_DORMIDO}${res.mensaje}`,
      animacion: 'dormido',
      etiqueta: 'Aquí ando si me necesitas',
    };
  }
  return res;
}

// Mensaje principal del inicio: se calcula al vuelo desde los encargos o la bitácora, sin escribir archivos.
export function mensajeDeLink(encargos, proyectos, bitacora, ahoraMs = Date.now(), { sesiones = null, sesionOcupada = false } = {}) {
  const listaEncargos = Array.isArray(encargos) ? encargos : [];
  const listaProyectos = Array.isArray(proyectos) ? proyectos : [];
  const nombreProyecto = (id) => listaProyectos.find((p) => p?.id === id)?.nombre || id;
  const haySesionOcupada = Boolean(
    sesionOcupada || (Array.isArray(sesiones) && sesiones.some((s) => s?.status === 'busy')),
  );

  let mejorEnMarcha = null;
  let totalEnMarcha = 0;
  let mejorFestejo = null;
  let mejorReciente = null;

  for (const item of listaEncargos) {
    const crudo = item?.crudo;
    if (!crudo) continue;
    const vivo = Boolean(item.vivo);
    const creadoMs = msDeFecha(crudo.creado);
    const enMarcha = vivo || (crudo.estado === 'preparando' && creadoMs !== null && (ahoraMs - creadoMs) < TREINTA_MIN_MS);

    const texto = textoDeEncargo(crudo, vivo, listaProyectos);
    if (!texto) continue;

    if (enMarcha) {
      const hecho = fechaEnMarcha(crudo);
      if (hecho) {
        totalEnMarcha += 1;
        if (!mejorEnMarcha || hecho.ms > mejorEnMarcha.ms) {
          mejorEnMarcha = { crudo, vivo, texto, fecha: hecho.fecha, ms: hecho.ms };
        }
      }
    } else {
      const hecho = fechaUltimoHecho(crudo);
      if (!hecho) continue;
      if (crudo.estado === 'integrado' && (ahoraMs - hecho.ms) < TRES_MIN_MS) {
        if (!mejorFestejo || hecho.ms > mejorFestejo.ms) {
          mejorFestejo = { crudo, vivo, texto, fecha: hecho.fecha, ms: hecho.ms };
        }
      }
      if (!mejorReciente || hecho.ms > mejorReciente.ms) {
        mejorReciente = { crudo, vivo, texto, fecha: hecho.fecha, ms: hecho.ms };
      }
    }
  }

  const otrosEnMarcha = mejorEnMarcha ? Math.max(0, totalEnMarcha - 1) : 0;

  const aplicarOcupado = (res) => {
    if (!haySesionOcupada) return res;
    const reemplazable = res.animacion === 'reposo'
      || res.animacion === 'dormido'
      || (res.automatico === false && res.animacion === 'trabajando');
    return reemplazable
      ? { ...res, animacion: 'pensando', etiqueta: 'Claude está analizando' }
      : res;
  };

  const armarAutomatico = (cand, esEnMarcha = false) => {
    const { animacion, etiqueta } = animacionDeEncargo(cand.crudo, cand.vivo, cand.ms, ahoraMs);
    const base = {
      ...(cand.crudo.id ? { encargo: cand.crudo.id } : {}),
      mensaje: cand.texto,
      enfoque: `${nombreProyecto(cand.crudo.proyecto)} · ${cand.crudo.titulo}`,
      fecha: cand.fecha,
      automatico: true,
      animacion,
      etiqueta,
      otrosEnMarcha,
    };
    return aplicarDescanso(esEnMarcha ? base : aplicarOcupado(base), cand.ms, ahoraMs);
  };

  if (mejorEnMarcha) return armarAutomatico(mejorEnMarcha, true);

  const hayBitacora = Boolean(bitacora?.mensaje);
  const bitacoraMs = hayBitacora ? msDeFecha(bitacora.fecha) : null;

  if (mejorReciente && (!hayBitacora || bitacoraMs === null || mejorReciente.ms > bitacoraMs)) {
    return armarAutomatico(mejorReciente);
  }
  if (mejorFestejo) return armarAutomatico(mejorFestejo);

  if (hayBitacora) {
    let animacion = Object.hasOwn(ETIQUETAS_BITACORA, bitacora.animacion) ? bitacora.animacion : 'reposo';
    if (animacion === 'festejando' && (bitacoraMs === null || (ahoraMs - bitacoraMs) >= TRES_MIN_MS)) {
      animacion = 'reposo';
    }
    const base = {
      mensaje: bitacora.mensaje,
      enfoque: bitacora.enfoque || null,
      fecha: bitacora.fecha || null,
      automatico: false,
      animacion,
      etiqueta: ETIQUETAS_BITACORA[animacion],
      otrosEnMarcha: 0,
    };
    return aplicarDescanso(aplicarOcupado(base), bitacoraMs, ahoraMs);
  }

  if (haySesionOcupada) {
    return {
      mensaje: null,
      enfoque: null,
      fecha: null,
      automatico: true,
      animacion: 'pensando',
      etiqueta: 'Claude está analizando',
      otrosEnMarcha: 0,
    };
  }

  return null;
}

// Lo que Link detecta solo, sin depender de que Claude haya escrito la bitácora.
export function avisosAutomaticos(encargos, proyectos) {
  const avisos = [];
  const nombre = (id) => proyectos.find((p) => p.id === id)?.nombre || id;
  for (const e of encargos) {
    const base = { encargo: e.id, proyecto: nombre(e.proyecto), titulo: e.titulo };
    if (e.vivo) avisos.push({ ...base, tipo: 'trabajando', texto: `Gemini ya está con «${e.titulo}».` });
    else if (e.espera === 'revisar') avisos.push({ ...base, tipo: 'revisar', texto: `Me toca revisar «${e.titulo}».` });
    else if (e.espera === 'integrar') avisos.push({ ...base, tipo: 'integrar', texto: `«${e.titulo}» ya quedó, ¿lo integro?` });
    else if (e.espera === 'continuar') avisos.push({ ...base, tipo: 'continuar', texto: `«${e.titulo}» se quedó a la mitad. ¿Lo retomamos?` });
    else if (e.espera === 'claude') avisos.push({ ...base, tipo: 'claude', texto: `A Gemini no le salió «${e.titulo}»; lo termino yo.` });
  }
  return avisos.slice(0, 8);
}

function datosContinuar(e) {
  let ruta = null;
  try { ruta = proyecto(e.proyecto).ruta; } catch { /* proyecto borrado */ }
  const plan = planContinuar(e, ruta);
  if (!plan.cwd || !fs.existsSync(plan.cwd)) return { plan: null, info: { disponible: false, descripcion: 'No se encontró la carpeta del proyecto.' } };
  const exe = ubicarClaude();
  return {
    plan,
    exe,
    info: { disponible: Boolean(exe), modo: plan.modo, descripcion: exe ? plan.descripcion : 'No se encontró Claude Code en esta computadora.', comando: comandoVisible(exe, plan) },
  };
}

function peticionDelPanel(req, puertoReal) {
  // Solo desde el propio panel: mismo origen y una cabecera que un sitio ajeno no puede mandar sin permiso.
  const origen = req.headers.origin;
  const origenOk = !origen || origen === `http://127.0.0.1:${puertoReal}` || origen === `http://localhost:${puertoReal}`;
  return origenOk && req.headers['x-link'] === '1';
}

function buscarProyecto(id) {
  if (!RE_PROYECTO_ID.test(String(id || ''))) return null;
  try {
    return proyecto(id);
  } catch (err) {
    if (err instanceof Aviso) return null;
    throw err;
  }
}

function leerCuerpoJson(req, maxBytes = MAX_CUERPO) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let excedido = false;
    let terminado = false;
    const topeCorte = Math.max(1024 * 1024, maxBytes * 2);
    const finalizar = (err, val) => {
      if (terminado) return;
      terminado = true;
      if (err) reject(err);
      else resolve(val);
    };
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        excedido = true;
        if (total > topeCorte) {
          req.destroy();
          finalizar({ codigo: 413, error: 'El cuerpo supera el límite permitido.' });
        }
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (excedido) return finalizar({ codigo: 413, error: 'El cuerpo supera el límite permitido.' });
      const texto = Buffer.concat(chunks).toString('utf8').trim();
      if (!texto) return finalizar(null, {});
      let datos;
      try {
        datos = JSON.parse(texto);
      } catch {
        return finalizar({ codigo: 400, error: 'JSON inválido.' });
      }
      if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
        return finalizar({ codigo: 400, error: 'El cuerpo debe ser un objeto JSON.' });
      }
      finalizar(null, datos);
    });
    req.on('error', () => {
      finalizar({ codigo: 400, error: 'No se pudo leer el cuerpo de la petición.' });
    });
  });
}

function sanearTextoMensaje(crudo) {
  if (typeof crudo !== 'string') return null;
  const limpio = crudo
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    .trim();
  if (limpio.length < 1 || limpio.length > MAX_MENSAJE) return null;
  return limpio;
}

function continuarEncargo(id, { lanzar = true } = {}) {
  const m = RE_ENCARGO_ID.exec(id);
  const f = m && path.join(dirProyecto(m[1]), 'encargos', id, 'encargo.json');
  if (!f || !fs.existsSync(f)) return [404, { error: 'Job no encontrado' }];
  const { plan, exe, info } = datosContinuar(leerJson(f));
  if (!plan || !exe) return [409, { error: info.descripcion }];
  const donde = lanzar ? lanzarTerminal(exe, plan) : 'prueba';
  return [200, { ok: true, modo: plan.modo, donde, comando: info.comando }];
}

// Sin proyecto es una consulta general: se abre en una carpeta propia y vacía, no en la de los datos de Link.
async function abrirNuevaSesion(req, idProyecto, { lanzar = true } = {}) {
  const general = idProyecto === null;
  const p = general ? { ruta: path.join(rutaCasa(), 'consultas') } : buscarProyecto(idProyecto);
  if (!p) return [404, { error: 'Proyecto no encontrado.' }];
  let datos;
  try {
    datos = await leerCuerpoJson(req);
  } catch (err) {
    return [err?.codigo || 400, { error: err?.error || 'JSON inválido.' }];
  }
  if (datos.tarea !== undefined) {
    if (typeof datos.tarea !== 'string') return [400, { error: 'La tarea debe ser texto.' }];
    if (datos.tarea.length > MAX_TAREA) return [400, { error: 'La tarea no puede superar los 4000 caracteres.' }];
  }
  if (!general && (!p.ruta || !fs.existsSync(p.ruta))) return [409, { error: 'No se encontró la carpeta del proyecto.' }];
  const exe = ubicarClaude();
  if (!exe) return [409, { error: 'No se encontró Claude Code en esta computadora.' }];
  if (general) fs.mkdirSync(p.ruta, { recursive: true });
  const plan = planNueva(p.ruta, datos.tarea || '', { conLink: !general });
  const { plan: planSeguro, tareaOmitida } = prepararPlanParaExe(exe, plan);
  const donde = lanzar ? lanzarTerminal(exe, planSeguro) : 'prueba';
  return [200, { ok: true, donde, copia: false, tareaOmitida }];
}

function retomarSesionProyecto(idProyecto, uuid, { lanzar = true } = {}) {
  const p = buscarProyecto(idProyecto);
  if (!p) return [404, { error: 'Proyecto no encontrado.' }];
  const sesion = RE_UUID.test(String(uuid || ''))
    ? sesionesDeProyecto(p.id).find((s) => s.id.toLowerCase() === uuid.toLowerCase())
    : null;
  if (!sesion) return [404, { error: 'Sesión no encontrada en este proyecto.' }];
  if (!sesion.carpeta || !fs.existsSync(sesion.carpeta)) return [409, { error: 'No se encontró la carpeta de la sesión.' }];
  const exe = ubicarClaude();
  if (!exe) return [409, { error: 'No se encontró Claude Code en esta computadora.' }];
  const plan = planRetomar(sesion);
  const copia = plan.args.includes('--fork-session');
  const donde = lanzar ? lanzarTerminal(exe, plan) : 'prueba';
  return [200, { ok: true, donde, copia, tareaOmitida: false }];
}

function leerDetalleEncargo(id) {
  const m = RE_ENCARGO_ID.exec(id);
  if (!m) return { codigo: 400, datos: { error: 'Id de job inválido' } };
  const d = path.join(dirProyecto(m[1]), 'encargos', id);
  const fEncargo = path.join(d, 'encargo.json');
  if (!fs.existsSync(fEncargo)) return { codigo: 404, datos: { error: 'Job no encontrado' } };
  const encargo = leerJson(fEncargo);
  const avance = avanceEnVivo(d, encargo);
  const instrucciones = fs.existsSync(path.join(d, 'encargo.md')) ? fs.readFileSync(path.join(d, 'encargo.md'), 'utf8') : '';
  const textosCorreccion = fs.readdirSync(d)
    .map((nombre) => {
      const c = /^correccion-(\d+)\.md$/.exec(nombre);
      return c ? { nombre, n: Number(c[1]) } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.n - b.n)
    .map(({ nombre }) => fs.readFileSync(path.join(d, nombre), 'utf8'));
  const { diff, diffRecortado } = leerDiff(path.join(d, 'cambios.diff'));
  return {
    codigo: 200,
    datos: { ...encargo, avance, instrucciones, textosCorreccion, diff, diffRecortado, continuar: datosContinuar(encargo).info },
  };
}

function leerNotas() {
  const casa = rutaCasa();
  const proyectos = {};
  for (const id of idsProyectos()) {
    const d = dirProyecto(id);
    proyectos[id] = {
      contexto: leerTexto(path.join(d, 'contexto.md')),
      lecciones: leerTexto(path.join(d, 'lecciones.md')),
      archivadas: leerTexto(path.join(d, 'lecciones-archivo.md')),
      decisiones: leerTexto(path.join(d, 'decisiones.md')),
    };
  }
  return {
    globales: {
      lecciones: leerTexto(path.join(casa, 'lecciones.md')),
      archivadas: leerTexto(path.join(casa, 'lecciones-archivo.md')),
      decisiones: leerTexto(path.join(casa, 'decisiones-link.md')),
      modelos: leerTexto(path.join(casa, 'modelos.md')),
    },
    proyectos,
  };
}

function servirEstatico(req, res, rutaDecodificada) {
  const relativa = rutaDecodificada === '/' ? 'index.html' : rutaDecodificada.replace(/^\/+/, '');
  const destino = path.resolve(WEB_DIR, relativa);
  const rel = path.relative(WEB_DIR, destino);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return responderJson(req, res, 403, { error: 'Ruta no permitida' });
  }
  if (!fs.existsSync(destino)) return responderJson(req, res, 404, { error: 'Archivo no encontrado' });
  const realWeb = fs.realpathSync(WEB_DIR);
  const realDestino = fs.realpathSync(destino);
  const relReal = path.relative(realWeb, realDestino);
  if (!relReal || relReal.startsWith('..') || path.isAbsolute(relReal)) {
    return responderJson(req, res, 403, { error: 'Ruta no permitida' });
  }
  const st = fs.statSync(realDestino);
  if (!st.isFile()) return responderJson(req, res, 404, { error: 'Archivo no encontrado' });
  const ext = path.extname(realDestino).toLowerCase();
  const tipo = TIPOS[ext] || 'application/octet-stream';
  responder(req, res, 200, tipo, fs.readFileSync(realDestino));
}

export function crearServidor({
  puerto = 4777,
  autoMedir = true,
  autoCuota = true,
  sinLanzar = false,
  consultarLimites = consultarLimitesClaude,
  escribirEnConsola = escribirEnConsolaVentanita,
  avisosOpciones = {},
  ventanasOpciones = {},
  esperaConfirmacionMensajeMs = ESPERA_CONFIRMACION_MENSAJE_MS,
} = {}) {
  const opcionesServidor = { sinLanzar };
  const gestorAvisos = crearGestorAvisos(avisosOpciones);
  const mapaVentanas = crearMapaVentanas(ventanasOpciones);
  const estadoFondo = {
    midiendo: false,
    medidoEn: null,
    cuota: { disponible: false, actualizada: null, limites: [] },
  };

  let cerrado = false;
  let enviandoMensaje = false;
  let consultandoCuota = false;
  let consultaLimitesEnCurso = null;
  let hijoMedir = null;
  let hijoCuota = null;
  let timerMedir = null;
  let timerCuota = null;

  async function enviarMensajeVentanita(req) {
    let datos;
    try {
      datos = await leerCuerpoJson(req);
    } catch (err) {
      return [err?.codigo || 400, { error: err?.error || 'JSON inválido.' }];
    }
    const sesionId = typeof datos.sesion === 'string' ? datos.sesion.trim() : '';
    if (!sesionId) {
      return [400, { error: 'Falta elegir la sesión.' }];
    }
    const texto = sanearTextoMensaje(datos.texto);
    if (!texto) {
      return [400, { error: 'El mensaje debe tener entre 1 y 2000 caracteres.' }];
    }
    if (enviandoMensaje) {
      return [409, { error: 'Ya se está enviando un mensaje. Espera un momento.' }];
    }
    enviandoMensaje = true;
    try {
      const sesion = buscarSesionViva(sesionId);
      if (!sesion || sesion.status !== 'idle') {
        return [409, { error: 'Claude está ocupado. Inténtalo cuando termine.' }];
      }
      const res = await escribirEnConsola({ pid: sesion.pid, texto, sesion });
      if (!res || !res.ok) {
        if (res?.motivo === 'borrador') {
          return [409, { error: 'Dejaste algo escrito en la terminal. Ábrela para no mezclarlo.' }];
        }
        return [409, { error: 'No pude escribirle. Abre la terminal.' }];
      }
      const limite = Date.now() + esperaConfirmacionMensajeMs;
      let confirmado = false;
      while (!cerrado) {
        const actual = buscarSesionViva(sesionId);
        if (actual && actual.status !== 'idle') {
          confirmado = true;
          break;
        }
        const queda = limite - Date.now();
        if (queda <= 0) break;
        await new Promise((r) => {
          const t = setTimeout(r, Math.min(100, queda));
          t.unref?.();
        });
      }
      if (!confirmado) {
        return [409, { error: 'No pude confirmar que le llegó. Revisa la terminal.' }];
      }
      return [200, { ok: true }];
    } finally {
      enviandoMensaje = false;
    }
  }

  async function actualizarLimitesClaude() {
    const exe = ubicarClaude();
    if (!exe) return [409, { error: 'No se encontró Claude Code en esta computadora.' }];
    if (!consultaLimitesEnCurso) {
      consultaLimitesEnCurso = (async () => {
        const res = await consultarLimites(exe);
        const ventanas = Array.isArray(res) ? res : res?.ventanas;
        if (!Array.isArray(ventanas) || ventanas.length === 0) {
          throw new Error('sin-ventanas');
        }
        const visto = typeof res?.visto === 'string' && !Number.isNaN(Date.parse(res.visto))
          ? res.visto
          : new Date().toISOString();

        // Relee saludo.json justo antes de escribir y solo actualiza el campo claude.
        // Si el archivo existe pero no se puede leer o no es un objeto JSON válido, no sobrescribe nada.
        const fSaludo = path.join(rutaCasa(), 'saludo.json');
        let base = {};
        if (fs.existsSync(fSaludo)) {
          const previo = leerJson(fSaludo, null);
          if (!previo || typeof previo !== 'object' || Array.isArray(previo)) {
            throw new Error('saludo-invalido');
          }
          base = previo;
        }
        const claude = {
          visto,
          ...(base.claude?.plan !== undefined ? { plan: base.claude.plan } : {}),
          ventanas,
        };
        guardarJson(fSaludo, { ...base, claude });
        return claude;
      })().finally(() => {
        consultaLimitesEnCurso = null;
      });
    }
    try {
      const claude = await consultaLimitesEnCurso;
      return [200, { ok: true, claude }];
    } catch {
      return [502, { error: 'No se pudieron consultar los límites de Claude.' }];
    }
  }

  function lanzarMedicion() {
    if (cerrado || estadoFondo.midiendo) return;
    estadoFondo.midiendo = true;
    const hijo = spawn(process.execPath, [LINK_SCRIPT, 'medir'], {
      stdio: 'ignore',
      windowsHide: true,
      env: process.env,
    });
    hijoMedir = hijo;
    let listo = false;
    const terminar = (codigo) => {
      if (listo) return;
      listo = true;
      if (hijoMedir === hijo) hijoMedir = null;
      estadoFondo.midiendo = false;
      if (codigo === 0) estadoFondo.medidoEn = new Date().toISOString();
    };
    hijo.on('error', () => terminar(1));
    hijo.on('close', (codigo) => terminar(codigo));
  }

  function consultarCuota() {
    if (cerrado || consultandoCuota) return;
    consultandoCuota = true;
    let salida = '';
    const hijo = spawn(rutaAgy(), ['usage'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: process.env,
    });
    hijoCuota = hijo;
    const limite = setTimeout(() => { try { hijo.kill(); } catch {} }, 30_000);
    limite.unref();

    hijo.stdout?.setEncoding('utf8');
    hijo.stdout?.on('data', (t) => { salida += t; });
    let listo = false;
    const terminar = (codigo) => {
      if (listo) return;
      listo = true;
      clearTimeout(limite);
      if (hijoCuota === hijo) hijoCuota = null;
      consultandoCuota = false;
      if (codigo === 0) {
        estadoFondo.cuota = {
          disponible: true,
          actualizada: new Date().toISOString(),
          limites: parsearCuota(salida),
        };
      } else {
        estadoFondo.cuota = { disponible: false, actualizada: null, limites: [] };
      }
    };
    hijo.on('error', () => terminar(1));
    hijo.on('close', (codigo) => terminar(codigo));
  }

  const server = http.createServer(async (req, res) => {
    try {
      const puertoReal = server.address()?.port ?? puerto;
      const host = String(req.headers.host || '').toLowerCase();
      if (host !== `127.0.0.1:${puertoReal}` && host !== `localhost:${puertoReal}`) {
        return responderJson(req, res, 403, { error: 'Host no permitido' });
      }

      const crudaSinQuery = (req.url || '/').split('?')[0];
      if (!crudaSinQuery.startsWith('/')) {
        return responderJson(req, res, 400, { error: 'URL inválida' });
      }
      if (/[\\\0]/.test(crudaSinQuery) || /%5c|%00/i.test(crudaSinQuery)) {
        return responderJson(req, res, 403, { error: 'Ruta no permitida' });
      }
      let ruta;
      try { ruta = decodeURIComponent(crudaSinQuery); } catch {
        return responderJson(req, res, 400, { error: 'URL inválida' });
      }
      if (/[\\\0]/.test(ruta) || crudaSinQuery.split('/').includes('..') || ruta.split('/').includes('..')) {
        return responderJson(req, res, 403, { error: 'Ruta no permitida' });
      }

      if (req.method === 'POST') {
        if (ruta === '/api/ventanita/aviso') {
          if (!peticionDelPanel(req, puertoReal)) return responderJson(req, res, 403, { error: 'Petición no permitida' });
          let datos;
          try {
            datos = await leerCuerpoJson(req, MAX_CUERPO_AVISO);
          } catch {
            if (!res.writableEnded && !res.destroyed) {
              responderJson(req, res, 200, { salida: null });
            }
            return;
          }
          if (res.destroyed || res.writableEnded || req.socket?.destroyed) return;
          const registro = gestorAvisos.recibirAviso(datos);
          if (!registro.aceptado) {
            return responderJson(req, res, 200, { salida: null });
          }
          res.setTimeout(0);
          const alCerrar = () => {
            if (!res.writableEnded) registro.cancelar();
          };
          res.once('close', alCerrar);
          const salida = await registro.promesa;
          res.off('close', alCerrar);
          if (!res.writableEnded && !res.destroyed) {
            responderJson(req, res, 200, { salida });
          }
          return;
        }
        if (ruta === '/api/ventanita/respuesta') {
          if (!peticionDelPanel(req, puertoReal)) return responderJson(req, res, 403, { error: 'Petición no permitida' });
          let datos;
          try {
            datos = await leerCuerpoJson(req);
          } catch (err) {
            return responderJson(req, res, err?.codigo || 400, { error: err?.error || 'JSON inválido.' });
          }
          return responderJson(req, res, ...gestorAvisos.responder(datos));
        }
        if (ruta === '/api/ventanita/soltar') {
          if (!peticionDelPanel(req, puertoReal)) return responderJson(req, res, 403, { error: 'Petición no permitida' });
          let datos;
          try {
            datos = await leerCuerpoJson(req);
          } catch (err) {
            return responderJson(req, res, err?.codigo || 400, { error: err?.error || 'JSON inválido.' });
          }
          if (datos.sesiones !== undefined) {
            if (!Array.isArray(datos.sesiones)) {
              return responderJson(req, res, 400, { error: 'sesiones debe ser una lista.' });
            }
            const ids = [];
            const vistos = new Set();
            for (const item of datos.sesiones) {
              if (typeof item !== 'string') continue;
              const limpio = item.trim();
              if (!RE_ID_VISIBLE.test(limpio)) continue;
              const clave = limpio.toLowerCase();
              if (vistos.has(clave)) continue;
              vistos.add(clave);
              ids.push(limpio);
              if (ids.length >= MAX_VISIBLES) break;
            }
            gestorAvisos.soltarPreguntas(ids);
          } else {
            gestorAvisos.soltarPreguntas();
          }
          return responderJson(req, res, 200, { ok: true });
        }
        if (ruta === '/api/ventanita/mensaje') {
          if (!peticionDelPanel(req, puertoReal)) return responderJson(req, res, 403, { error: 'Petición no permitida' });
          return responderJson(req, res, ...await enviarMensajeVentanita(req));
        }
        if (ruta === '/api/claude/limites') {
          if (!peticionDelPanel(req, puertoReal)) return responderJson(req, res, 403, { error: 'Petición no permitida' });
          return responderJson(req, res, ...await actualizarLimitesClaude());
        }
        const mCont = /^\/api\/encargos\/([a-z0-9-]+-\d{3,})\/continuar$/.exec(ruta);
        if (mCont) {
          if (!peticionDelPanel(req, puertoReal)) return responderJson(req, res, 403, { error: 'Petición no permitida' });
          return responderJson(req, res, ...continuarEncargo(mCont[1], { lanzar: !opcionesServidor.sinLanzar }));
        }
        if (ruta === '/api/sesiones') {
          if (!peticionDelPanel(req, puertoReal)) return responderJson(req, res, 403, { error: 'Petición no permitida' });
          return responderJson(req, res, ...await abrirNuevaSesion(req, null, { lanzar: !opcionesServidor.sinLanzar }));
        }
        const mNueva = /^\/api\/proyectos\/([^/]+)\/sesiones$/.exec(ruta);
        if (mNueva) {
          if (!peticionDelPanel(req, puertoReal)) return responderJson(req, res, 403, { error: 'Petición no permitida' });
          return responderJson(req, res, ...await abrirNuevaSesion(req, mNueva[1], { lanzar: !opcionesServidor.sinLanzar }));
        }
        const mRetomar = /^\/api\/proyectos\/([^/]+)\/sesiones\/([^/]+)\/retomar$/.exec(ruta);
        if (mRetomar) {
          if (!peticionDelPanel(req, puertoReal)) return responderJson(req, res, 403, { error: 'Petición no permitida' });
          return responderJson(req, res, ...retomarSesionProyecto(mRetomar[1], mRetomar[2], { lanzar: !opcionesServidor.sinLanzar }));
        }
        return responderJson(req, res, 405, { error: 'Método no permitido' }, { Allow: 'GET, HEAD' });
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return responderJson(req, res, 405, { error: 'Método no permitido' }, { Allow: 'GET, HEAD' });
      }

      const url = new URL(req.url || '/', `http://127.0.0.1:${puertoReal}`);

      if (ruta === '/api/salud') {
        return responderJson(req, res, 200, { app: 'link', pid: process.pid });
      }
      if (ruta === '/api/estado') {
        return responderJson(req, res, 200, construirEstado(estadoFondo));
      }
      if (ruta === '/api/ventanita') {
        if (url.searchParams.has('visibles')) {
          const crudo = url.searchParams.get('visibles') || '';
          const visibles = [];
          const vistos = new Set();
          for (const parte of crudo.split(',')) {
            const limpio = parte.trim();
            if (!RE_ID_VISIBLE.test(limpio)) continue;
            const clave = limpio.toLowerCase();
            if (vistos.has(clave)) continue;
            vistos.add(clave);
            visibles.push(limpio);
            if (visibles.length >= MAX_VISIBLES) break;
          }
          gestorAvisos.marcarVisible(visibles);
        } else if (url.searchParams.get('visible') === '1') {
          gestorAvisos.marcarVisible();
        }
        const { estado, encargosCrudos, ahoraMs } = construirEstadoInterno(estadoFondo);
        const sesiones = leerSesionesVivas();
        mapaVentanas.actualizar(sesiones.map((s) => s.pid));
        const peticion = gestorAvisos.peticionActual(sesiones);
        const base = datosVentanita(estado, { peticion, sesiones });
        const sesionesOrdenadas = [...sesiones].sort(
          (a, b) => (a.iniciadoMs || 0) - (b.iniciadoMs || 0) || a.sessionId.localeCompare(b.sessionId),
        );
        const listaSesiones = sesionesOrdenadas.map((ses) => {
          const objetivo = ses.sessionId.toLowerCase();
          const encargosSes = encargosCrudos.filter(
            (item) => typeof item.crudo?.sesion?.id === 'string' && item.crudo.sesion.id.trim().toLowerCase() === objetivo,
          );
          const bitacoraSes = typeof estado.bitacora?.sesion === 'string' && estado.bitacora.sesion.trim().toLowerCase() === objetivo
            ? estado.bitacora
            : null;
          const mensajeSes = mensajeDeLink(encargosSes, estado.proyectos, bitacoraSes, ahoraMs);
          const peticionSes = gestorAvisos.peticionActual(sesiones, ses.sessionId);
          const datos = datosDeSesion(estado, ses, { peticion: peticionSes, mensaje: mensajeSes });
          return {
            id: ses.sessionId,
            nombre: datos.nombre,
            ventana: mapaVentanas.ventanaDe(ses.pid),
            datos,
          };
        });
        return responderJson(req, res, 200, { ...base, sesiones: listaSesiones });
      }
      if (ruta === '/api/notas') {
        return responderJson(req, res, 200, leerNotas());
      }

      const mProySes = /^\/api\/proyectos\/([^/]+)\/sesiones$/.exec(ruta);
      if (mProySes) {
        const p = buscarProyecto(mProySes[1]);
        if (!p) return responderJson(req, res, 404, { error: 'Proyecto no encontrado.' });
        return responderJson(req, res, 200, {
          proyecto: { id: p.id, nombre: p.nombre, ruta: p.ruta },
          sesiones: sesionesDeProyecto(p.id),
          claude: Boolean(ubicarClaude()),
        });
      }

      const mReg = /^\/api\/encargos\/([^/]+)\/registro$/.exec(ruta);
      if (mReg) {
        const id = mReg[1];
        const m = RE_ENCARGO_ID.exec(id);
        if (!m) return responderJson(req, res, 400, { error: 'Id de job inválido' });
        const d = path.join(dirProyecto(m[1]), 'encargos', id);
        const fEncargo = path.join(d, 'encargo.json');
        if (!fs.existsSync(fEncargo)) return responderJson(req, res, 404, { error: 'Job no encontrado' });
        const e = leerJson(fEncargo);
        const desde = Number.parseInt(url.searchParams.get('desde') || '0', 10);
        return responderJson(req, res, 200, leerRegistroEncargo(d, e, desde));
      }

      const mEnc = /^\/api\/encargos\/([^/]+)$/.exec(ruta);
      if (mEnc) {
        const r = leerDetalleEncargo(mEnc[1]);
        return responderJson(req, res, r.codigo, r.datos);
      }

      if (ruta.startsWith('/api/')) {
        return responderJson(req, res, 404, { error: 'Ruta no encontrada' });
      }

      return servirEstatico(req, res, ruta);
    } catch (err) {
      if (!res.headersSent) {
        responderJson(req, res, 500, { error: err?.message || 'Error interno' });
      }
    }
  });

  function iniciar() {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(puerto, '127.0.0.1', () => {
        server.off('error', reject);
        if (autoMedir) {
          lanzarMedicion();
          timerMedir = setInterval(lanzarMedicion, 60_000);
          timerMedir.unref();
        }
        if (autoCuota) {
          consultarCuota();
          timerCuota = setInterval(consultarCuota, 5 * 60_000);
          timerCuota.unref();
        }
        resolve(server.address().port);
      });
    });
  }

  async function cerrar() {
    cerrado = true;
    const habiaPendientes = gestorAvisos.cantidad() > 0;
    gestorAvisos.cerrar();
    if (habiaPendientes) {
      await new Promise((r) => setImmediate(r));
    }
    if (timerMedir) { clearInterval(timerMedir); timerMedir = null; }
    if (timerCuota) { clearInterval(timerCuota); timerCuota = null; }
    if (hijoMedir) { try { hijoMedir.kill(); } catch {} hijoMedir = null; }
    if (hijoCuota) { try { hijoCuota.kill(); } catch {} hijoCuota = null; }
    return new Promise((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }

  return { server, iniciar, cerrar };
}

const esPrincipal = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (esPrincipal) {
  let puerto = 4777;
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--puerto' && argv[i + 1] !== undefined) {
      puerto = Number(argv[++i]);
    }
  }
  if (!Number.isInteger(puerto) || puerto < 0 || puerto > 65535) {
    console.error(`Puerto inválido: ${puerto}`);
    process.exit(1);
  }
  const instancia = crearServidor({ puerto });
  await instancia.iniciar();
  const apagar = async () => { await instancia.cerrar(); process.exit(0); };
  process.on('SIGINT', apagar);
  process.on('SIGTERM', apagar);
}
