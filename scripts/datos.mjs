// Rutas y funciones de lectura/medición compartidas entre el motor y el servidor del panel.
// Sin efectos secundarios al importarse.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const CASA = process.env.LINK_HOME || path.join(os.homedir(), 'Link');
export const AGY = process.env.LINK_AGY || path.join(os.homedir(), '.gemini', 'bin', 'agy.exe');

export const rutaCasa = () => process.env.LINK_HOME || CASA;
export const rutaAgy = () => process.env.LINK_AGY || AGY;
export const rutaClaude = () => process.env.LINK_CLAUDE_DIR || path.join(os.homedir(), '.claude', 'projects');

export class Aviso extends Error {}
const fallar = (m) => { throw new Aviso(m); };

export const leerJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) : d);

const pausaBuf = new Int32Array(new SharedArrayBuffer(4));
const esperarMs = (ms) => { Atomics.wait(pausaBuf, 0, 0, ms); };
const REINTENTABLES = new Set(['EPERM', 'EACCES', 'EBUSY']);
let seqTmp = 0;

export function guardarJson(f, o) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${++seqTmp}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(o, null, 2));
    const limite = Date.now() + 2000;
    let espera = 15;
    for (;;) {
      try {
        fs.renameSync(tmp, f);
        return;
      } catch (err) {
        if (!REINTENTABLES.has(err?.code) || Date.now() >= limite) throw err;
        esperarMs(Math.min(espera, Math.max(1, limite - Date.now())));
        espera = Math.min(espera * 2, 100);
      }
    }
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignorar */ }
    throw err;
  }
}

export const dirProyecto = (id) => path.join(rutaCasa(), 'proyectos', id);

export const idsProyectos = () => {
  const d = path.join(rutaCasa(), 'proyectos');
  return fs.existsSync(d) ? fs.readdirSync(d).filter((x) => fs.existsSync(path.join(d, x, 'proyecto.json'))) : [];
};

export function proyecto(id) {
  if (!/^[a-z0-9-]+$/.test(id)) fallar('El id de proyecto solo lleva minúsculas, números y guiones.');
  return leerJson(path.join(dirProyecto(id), 'proyecto.json')) || fallar(`"${id}" no está registrado. Registrados: ${idsProyectos().join(', ') || 'ninguno'}`);
}

export function encargosDe(id) {
  const d = path.join(dirProyecto(id), 'encargos');
  if (!fs.existsSync(d)) return [];
  const lista = [];
  for (const x of fs.readdirSync(d).sort()) {
    const f = path.join(d, x, 'encargo.json');
    if (!fs.existsSync(f)) continue;
    try {
      const e = leerJson(f);
      if (e) lista.push(e);
    } catch {
      // Un JSON dañado de un encargo no impide leer los demás.
    }
  }
  return lista;
}

export function estadisticas() {
  const t = {};
  for (const e of idsProyectos().flatMap(encargosDe)) {
    if (!['aprobado', 'integrado'].includes(e.estado)) continue;
    const s = (t[`${e.tipo}|${e.modeloInicial}`] ||= { tipo: e.tipo, modelo: e.modeloInicial, n: 0, primera: 0, correcciones: 0, claude: 0, salida: 0, entrada: 0, segundos: 0 });
    s.n++;
    if (e.resueltoPor === 'claude') s.claude++;
    else if (!e.correcciones) s.primera++;
    s.correcciones += e.correcciones;
    for (const r of e.ejecuciones || []) { s.salida += r.uso?.output_tokens || 0; s.entrada += r.uso?.input_tokens || 0; s.segundos += r.segundos || 0; }
  }
  return Object.values(t).sort((a, b) => a.tipo.localeCompare(b.tipo) || b.primera / b.n - a.primera / a.n);
}

export function fechaLocal(ts) {
  if (!ts) return 'sin-fecha';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return 'sin-fecha';
  const a = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${a}-${m}-${dia}`;
}

export const dentro = (c, r) => {
  const x = path.relative(r.toLowerCase(), c.toLowerCase());
  return x === '' || (!x.startsWith('..') && !path.isAbsolute(x));
};

// La carpeta puede llevar al final el proyecto del encargo en curso: «C:\\otra<link:mi-app>».
const MARCA_ENCARGO = /<link:([a-z0-9-]+)>$/;

// Manda la carpeta; si no es de ningún proyecto, decide el encargo en que trabajaba la sesión.
function proyectoDeCwd(carpeta, ps, dirTrabajo) {
  const porEncargo = MARCA_ENCARGO.exec(carpeta)?.[1];
  const cwd = carpeta.replace(MARCA_ENCARGO, '');
  const respaldo = ps.some((y) => y.id === porEncargo) ? porEncargo : '(no registrados)';
  if (!cwd) return respaldo;
  const p = ps.find((y) => dentro(cwd, y.ruta) || (dentro(cwd, dirTrabajo) && path.relative(dirTrabajo.toLowerCase(), cwd.toLowerCase()).startsWith(`${y.id}-`)));
  return p ? p.id : respaldo;
}

function esFormatoV2(o) {
  return Boolean(o && typeof o === 'object' && o.version === 2 && o.archivos && typeof o.archivos === 'object');
}

function separarClaveV2(k) {
  const iFecha = k.lastIndexOf('|');
  const fecha = k.slice(iFecha + 1);
  const resto = k.slice(0, iFecha);
  const iModelo = resto.lastIndexOf('|');
  return { cwd: resto.slice(0, iModelo), modelo: resto.slice(iModelo + 1), fecha };
}

function separarClaveV1(k) {
  const i = k.lastIndexOf('|');
  return { cwd: k.slice(0, i), modelo: k.slice(i + 1), fecha: 'sin-fecha' };
}

// Modelo de Claude que usa una sesión y tokens que escribió desde una fecha. Devuelve null si no hay historial.
export function sesionClaude(id, desde = null) {
  const raiz = rutaClaude();
  if (!id || !fs.existsSync(raiz)) return null;
  const f = fs.readdirSync(raiz).map((x) => path.join(raiz, x, `${id}.jsonl`)).find((x) => fs.existsSync(x));
  if (!f) return null;
  const limite = desde ? Date.parse(desde) : 0;
  let modelo = null;
  const salidas = new Map();
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!l.includes('"usage"')) continue;
    let j; try { j = JSON.parse(l); } catch { continue; }
    const m = j.message;
    if (!m?.usage || !m.id || !String(m.model).startsWith('claude-')) continue;
    modelo = m.model;
    if (Date.parse(j.timestamp) >= limite) salidas.set(m.id, m.usage.output_tokens || 0);
  }
  return modelo && { modelo, salida: [...salidas.values()].reduce((s, n) => s + n, 0) };
}

// Encargos creados en cada sesión de Claude, del más viejo al más nuevo.
export function encargosPorSesion() {
  const sesiones = new Map();
  for (const id of idsProyectos()) {
    for (const e of encargosDe(id)) {
      const desde = Date.parse(e.creado);
      if (!e.sesion?.id || Number.isNaN(desde)) continue;
      if (!sesiones.has(e.sesion.id)) sesiones.set(e.sesion.id, []);
      sesiones.get(e.sesion.id).push({ desde, id });
    }
  }
  for (const lista of sesiones.values()) lista.sort((a, b) => a.desde - b.desde);
  return sesiones;
}

// Mide los historiales de Claude Code de forma incremental y actualiza uso-claude.json y uso-claude-ids.json.
// Claude Code borra sus historiales viejos, así que lo ya medido se conserva aunque el archivo desaparezca.
export function medirUsoClaude() {
  const casa = rutaCasa();
  const raiz = rutaClaude();
  const fUso = path.join(casa, 'uso-claude.json');
  const fIds = path.join(casa, 'uso-claude-ids.json');

  const previo = leerJson(fUso, null);
  const archivos = fs.existsSync(raiz) ? fs.readdirSync(raiz, { recursive: true }).filter((x) => x.endsWith('.jsonl')).sort() : [];
  const norm = (a) => a.replaceAll('\\', '/');

  let datos;
  let ids;
  let cambio = false;

  if (esFormatoV2(previo)) {
    datos = previo;
    ids = leerJson(fIds, {});
  } else {
    datos = { version: 2, archivos: {} };
    ids = {};
    cambio = true;
    if (previo && typeof previo === 'object') {
      const existen = new Set(archivos.map(norm));
      for (const [archivo, usoV1] of Object.entries(previo)) {
        if (existen.has(norm(archivo))) continue;
        const uso = {};
        if (usoV1 && typeof usoV1 === 'object') {
          for (const [k, v] of Object.entries(usoV1)) {
            if (Array.isArray(v)) uso[`${k}|sin-fecha`] = v;
          }
        }
        datos.archivos[archivo] = { tam: 0, mtime: 0, uso };
      }
    }
  }

  const sesiones = encargosPorSesion();
  let leidos = 0;
  for (const a of archivos) {
    // El id de la sesión está en la ruta, también en la de sus subagentes.
    const tramos = [...sesiones].find(([id]) => a.includes(id))?.[1] || [];
    const reparto = tramos.map((t) => `${t.desde}:${t.id}`).join(' ');
    const ruta = path.join(raiz, a);
    let st;
    try { st = fs.statSync(ruta); } catch { continue; }
    const mtime = Math.trunc(st.mtimeMs);
    const registro = datos.archivos[a];
    if (registro && registro.tam === st.size && registro.mtime === mtime && (registro.reparto || '') === reparto) continue;

    let texto;
    try { texto = fs.readFileSync(ruta, 'utf8'); } catch { continue; }
    leidos++;
    cambio = true;

    const mensajes = new Map();
    for (const l of texto.split('\n')) {
      if (!l.includes('"usage"')) continue;
      let j; try { j = JSON.parse(l); } catch { continue; }
      const m = j.message;
      if (!m?.usage || !m.id || m.model === '<synthetic>') continue;
      if (ids[m.id] !== undefined && ids[m.id] !== a) continue;
      ids[m.id] = a;
      const hora = Date.parse(j.timestamp);
      const tramo = tramos.findLast((t) => t.desde <= hora);
      const cwd = `${j.cwd || ''}${tramo ? `<link:${tramo.id}>` : ''}`;
      mensajes.set(m.id, { cwd, modelo: m.model, fecha: fechaLocal(j.timestamp), u: m.usage });
    }
    const uso = {};
    for (const { cwd, modelo, fecha, u } of mensajes.values()) {
      const s = (uso[`${cwd}|${modelo}|${fecha}`] ||= [0, 0, 0, 0]);
      [u.input_tokens, u.output_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens].forEach((v, i) => { s[i] += v || 0; });
    }
    datos.archivos[a] = { tam: st.size, mtime, ...(reparto && { reparto }), uso };
  }

  if (cambio || !fs.existsSync(fUso) || !fs.existsSync(fIds)) {
    guardarJson(fUso, datos);
    guardarJson(fIds, ids);
  }

  return { datos, leidos, total: archivos.length };
}

function proyectosSeguros() {
  const ps = [];
  for (const id of idsProyectos()) {
    try { ps.push(proyecto(id)); } catch { /* proyecto dañado */ }
  }
  return ps;
}

export function usoClaude() {
  const { datos } = medirUsoClaude();
  const ps = proyectosSeguros();
  const dirTrabajo = path.join(rutaCasa(), 'trabajo');
  const res = {};
  for (const reg of Object.values(datos.archivos)) {
    for (const [k, v] of Object.entries(reg.uso || {})) {
      const { cwd, modelo } = separarClaveV2(k);
      const pid = proyectoDeCwd(cwd, ps, dirTrabajo);
      const s = (res[`${pid}|${modelo}`] ||= [0, 0, 0, 0]);
      v.forEach((n, q) => { s[q] += n; });
    }
  }
  return res;
}

export function consumo() {
  const t = usoClaude();
  for (const id of idsProyectos()) for (const e of encargosDe(id)) for (const r of e.ejecuciones || []) {
    if (!r.uso) continue;
    const nombre = r.modelo.includes('orchestrator') ? `${r.modelo} (mixto)` : r.modelo;
    const s = (t[`${id}|${nombre}`] ||= [0, 0, 0, 0]);
    s[0] += r.uso.input_tokens || 0;
    s[1] += r.uso.output_tokens || 0;
    s[2] += r.uso.cache_read_tokens || 0;
  }
  return Object.entries(t).map(([k, v]) => { const i = k.indexOf('|'); return { proyecto: k.slice(0, i), modelo: k.slice(i + 1), entrada: v[0], salida: v[1], cacheLeida: v[2], cacheEscrita: v[3] }; })
    .sort((a, b) => a.proyecto.localeCompare(b.proyecto) || b.salida - a.salida);
}

// Solo lectura: usa uso-claude.json ya medido más las ejecuciones de agy.
export function consumoPorDia() {
  const casa = rutaCasa();
  const fUso = path.join(casa, 'uso-claude.json');
  const guardado = leerJson(fUso, null);
  const ps = proyectosSeguros();
  const dirTrabajo = path.join(casa, 'trabajo');
  const tabla = new Map();

  const sumar = (fecha, pid, modelo, proveedor, vals) => {
    const clave = `${fecha}|${pid}|${modelo}|${proveedor}`;
    let fila = tabla.get(clave);
    if (!fila) {
      fila = { fecha, proyecto: pid, modelo, proveedor, entrada: 0, salida: 0, cacheLeida: 0, cacheEscrita: 0 };
      tabla.set(clave, fila);
    }
    fila.entrada += vals[0] || 0;
    fila.salida += vals[1] || 0;
    fila.cacheLeida += vals[2] || 0;
    fila.cacheEscrita += vals[3] || 0;
  };

  if (guardado && typeof guardado === 'object') {
    if (esFormatoV2(guardado)) {
      for (const reg of Object.values(guardado.archivos)) {
        for (const [k, v] of Object.entries(reg.uso || {})) {
          const { cwd, modelo, fecha } = separarClaveV2(k);
          const pid = proyectoDeCwd(cwd, ps, dirTrabajo);
          const proveedor = modelo.startsWith('claude-') ? 'claude' : 'otro';
          sumar(fecha, pid, modelo, proveedor, v);
        }
      }
    } else {
      for (const usoV1 of Object.values(guardado)) {
        if (!usoV1 || typeof usoV1 !== 'object') continue;
        for (const [k, v] of Object.entries(usoV1)) {
          if (!Array.isArray(v)) continue;
          const { cwd, modelo, fecha } = separarClaveV1(k);
          const pid = proyectoDeCwd(cwd, ps, dirTrabajo);
          const proveedor = modelo.startsWith('claude-') ? 'claude' : 'otro';
          sumar(fecha, pid, modelo, proveedor, v);
        }
      }
    }
  }

  for (const id of idsProyectos()) {
    for (const e of encargosDe(id)) {
      for (const r of e.ejecuciones || []) {
        if (!r.uso) continue;
        const modelo = (r.modelo || '').includes('orchestrator') ? `${r.modelo} (mixto)` : (r.modelo || '');
        const fecha = fechaLocal(r.fecha);
        sumar(fecha, id, modelo, 'antigravity', [r.uso.input_tokens || 0, r.uso.output_tokens || 0, r.uso.cache_read_tokens || 0, 0]);
      }
    }
  }

  return [...tabla.values()].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.proyecto.localeCompare(b.proyecto) || b.salida - a.salida || a.modelo.localeCompare(b.modelo));
}
