#!/usr/bin/env node
// Motor de Link: encarga trabajo a Antigravity (agy) en una copia aislada, lo revisa y lleva el registro.
// Sin dependencias. Uso: node link.mjs <comando> [--opcion valor]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CASA, AGY, Aviso, leerJson, guardarJson, dirProyecto, idsProyectos, proyecto, encargosDe, estadisticas, consumo, medirUsoClaude, sesionClaude, leerCuota, gastoDeCuota } from './datos.mjs';
import { MODELO_INICIAL, AREAS, NIVELES, MODELO_SENSIBLE, recomendarModelo, esPermitido, fallosDeGemini, impideCorregir, impideTomar, estadisticasClaude, sugerirClaude, separarLecciones, unirLecciones, MOMENTOS_CLAUDE, momentoDeClaude, filtrarLecciones, leccionesParecidas, leccionesParaEncargo, textoDeLeccion, codigoRepaso, contarRepetidas } from './aprendizaje.mjs';
import { buscarClaves } from './claves.mjs';
import { leerAjustesVentanita, guardarAjustesVentanita, abrirVentanita, cerrarVentanita } from '../panel/ventanita.mjs';

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'SKILL.md');
const MAX_CONTINUACIONES = 2;
const MIN_SIN_ACTIVIDAD = Number(process.env.LINK_MIN_INACTIVO || 10);
const DIAS_REVISION_PENDIENTES = 7;
const ENCARGOS_REVISION_PENDIENTES = 5;
const LECTURA_GIT = ['git status', 'git diff', 'git log'];
// Publicar o alterar el historial solo ocurre después de que Claude apruebe, nunca desde Gemini.
const PROHIBIDOS = ['git push', 'git commit', 'git merge', 'git rebase', 'git reset', 'git checkout', 'git switch', 'git branch', 'git tag', 'git remote', 'git stash', 'git clean', 'gh', 'glab', 'npm publish'];

const fallar = (m) => { throw new Aviso(m); };
const ahora = () => new Date().toISOString();
const miles = (n) => Math.round(n || 0).toLocaleString('es-MX');
const registrarEvento = (e) => {
  fs.mkdirSync(CASA, { recursive: true });
  fs.appendFileSync(path.join(CASA, 'registro.jsonl'), JSON.stringify({ fecha: ahora(), ...e }) + '\n');
};

// Recuerda qué sesión de Claude Code trabajó el encargo por última vez, para retomarla desde el panel.
function anotarSesion(e) {
  const id = process.env.CLAUDE_CODE_SESSION_ID;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
  e.sesion = { id, fecha: ahora() };
  // Todas las que trabajaron el encargo hasta cerrarlo, para sumar lo que gastó Claude.
  if (e.cerrado) return;
  const inicio = e.planeado || e.creado;
  if (!e.sesiones) e.sesiones = [{ id, desde: inicio }];
  else if (!e.sesiones.some((s) => s.id === id)) e.sesiones.push({ id, desde: ahora() });
}

// Desde cuándo se planea: «contexto» lo anota y «encargar» lo consume, para contar también lo que costó planear.
const F_PLANEACION = path.join(CASA, 'planeacion.json');
const HORAS_PLANEACION = 3;
const planeacionVigente = (x) => Date.now() - Date.parse(x?.fecha) < HORAS_PLANEACION * 3600000;
function leerPlaneacion() {
  try { return Object.fromEntries(Object.entries(leerJson(F_PLANEACION, {})).filter(([, x]) => planeacionVigente(x))); } catch { return {}; }
}
function anotarPlaneacion(proyectoId) {
  const id = process.env.CLAUDE_CODE_SESSION_ID;
  if (!id) return;
  const todo = leerPlaneacion();
  if (todo[id]?.proyecto === proyectoId) return;
  guardarJson(F_PLANEACION, { ...todo, [id]: { proyecto: proyectoId, fecha: ahora() } });
}
function tomarPlaneacion(proyectoId) {
  const id = process.env.CLAUDE_CODE_SESSION_ID;
  const todo = leerPlaneacion();
  if (!id || todo[id]?.proyecto !== proyectoId) return null;
  const { fecha } = todo[id];
  delete todo[id];
  guardarJson(F_PLANEACION, todo);
  return fecha;
}

// Guarda qué modelo de Claude planeó o revisó y lo que lleva gastado en el encargo. Es un dato extra: si falla, el encargo sigue igual.
function anotarClaude(e, papel) {
  try {
    anotarSesion(e);
    const usos = (e.sesiones || []).map((s) => ({ id: s.id, ...sesionClaude(s.id, s.desde) }));
    const actual = usos.find((u) => u.id === process.env.CLAUDE_CODE_SESSION_ID);
    if (!actual?.modelo) return;
    const total = (campo) => usos.reduce((s, u) => s + (u[campo] || 0), 0);
    e.claude = {
      ...e.claude, [papel]: actual.modelo, salida: total('salida'), entrada: total('entrada'),
      cacheLeida: total('cacheLeida'), cacheEscrita: total('cacheEscrita'),
      // Completo: se contó desde la planeación y no falta el historial de ninguna sesión.
      completo: Boolean(e.planeado) && usos.every((u) => u.modelo),
    };
  } catch { /* historial ilegible */ }
}

function args(lista) {
  const o = {};
  for (let i = 0; i < lista.length; i++) {
    if (!lista[i].startsWith('--')) fallar(`Argumento inesperado: ${lista[i]}`);
    const k = lista[i].slice(2);
    const v = lista[i + 1] === undefined || lista[i + 1].startsWith('--') ? true : lista[++i];
    o[k] = o[k] === undefined ? v : [].concat(o[k], v);
  }
  return o;
}
const pedir = (o, k) => (typeof o[k] === 'string' && o[k].trim() ? o[k] : fallar(`Falta --${k}`));
const lista = (v) => (v === undefined ? [] : [].concat(v));
const validarTipo = (t) => (Object.hasOwn(MODELO_INICIAL, t) ? t : fallar(`--tipo no reconoce "${t}". Tipos: ${Object.keys(MODELO_INICIAL).join(', ')}`));
const validarArea = (a) => (AREAS.includes(a) ? a : fallar(`--area no reconoce "${a}". Áreas: ${AREAS.join(', ')}`));
const validarSensible = (v) => (v === true || v === 'si' ? true : v === 'no' ? false : fallar('--sensible debe ser si o no'));
const validarNivel = (n) => (NIVELES.includes(n) ? n : fallar(`--nivel no reconoce "${n}". Niveles: ${NIVELES.join(', ')}`));

function git(cwd, a, { tolerar = false, crudo = false } = {}) {
  const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  if (r.error) fallar(`No se pudo ejecutar git: ${r.error.message}`);
  if (r.status !== 0 && !tolerar) fallar(`git ${a.join(' ')} falló:\n${r.stderr || r.stdout}`);
  if (crudo) return r;
  return r.stdout.replace(/\r?\n$/, '');
}

// ---------- proyectos ----------

function registrar(o) {
  const id = pedir(o, 'id');
  if (!/^[a-z0-9-]+$/.test(id)) fallar('El id solo lleva minúsculas, números y guiones.');
  const ruta = path.resolve(pedir(o, 'ruta'));
  if (git(ruta, ['rev-parse', '--is-inside-work-tree'], { tolerar: true }) !== 'true') fallar(`${ruta} no es un repositorio git. Link lo necesita para aislar y revisar los cambios.`);
  const raiz = path.resolve(git(ruta, ['rev-parse', '--show-toplevel']));
  const previo = leerJson(path.join(dirProyecto(id), 'proyecto.json'), {});
  const par = (v) => {
    const i = v.indexOf('=');
    return i > 0 ? { nombre: v.slice(0, i).trim(), comando: v.slice(i + 1).trim() } : fallar(`--verificar lleva la forma nombre=comando: ${v}`);
  };
  const p = {
    id,
    nombre: typeof o.nombre === 'string' ? o.nombre : previo.nombre || path.basename(raiz),
    ruta: raiz,
    verificaciones: o.verificar ? lista(o.verificar).map(par) : previo.verificaciones || [],
    enlaces: o.enlazar ? lista(o.enlazar) : previo.enlaces || [],
    instalar: o.instalar ? lista(o.instalar) : previo.instalar || [],
    permitidos: o.permitir ? lista(o.permitir) : previo.permitidos || [],
    registrado: previo.registrado || ahora(),
    actualizado: ahora(),
  };
  for (const e of p.enlaces) {
    if (path.isAbsolute(e) || e.split(/[\\/]/).includes('..')) fallar(`--enlazar debe ser una ruta dentro del proyecto: ${e}`);
    if (!fs.existsSync(path.join(raiz, e))) fallar(`No existe ${e} dentro del proyecto.`);
  }
  const d = dirProyecto(id);
  guardarJson(path.join(d, 'proyecto.json'), p);
  fs.mkdirSync(path.join(d, 'encargos'), { recursive: true });
  const crear = (f, t) => fs.existsSync(f) || fs.writeFileSync(f, t);
  crear(path.join(d, 'contexto.md'), `# ${p.nombre}\n\nPENDIENTE: completar al registrar (ver references/registrar.md).\n`);
  crear(path.join(d, 'lecciones.md'), `# Lecciones de ${p.nombre}\n\n`);
  crear(path.join(d, 'decisiones.md'), `# Decisiones de ${p.nombre}\n\n`);
  crear(path.join(CASA, 'lecciones.md'), '# Lecciones para todos los proyectos\n\n');
  actualizarDescripcion();
  registrarEvento({ evento: 'registrar', proyecto: id });
  console.log(`Proyecto "${id}" registrado en ${d}\nVerificaciones: ${p.verificaciones.map((v) => v.nombre).join(', ') || 'NINGUNA (la revisión no podrá ejecutar pruebas)'}`);
}

// La descripción de la skill lista los proyectos para que Claude sepa cuándo le toca activarse.
function actualizarDescripcion() {
  if (process.env.LINK_HOME || !fs.existsSync(SKILL)) return;
  const t = fs.readFileSync(SKILL, 'utf8');
  const l = idsProyectos().map((i) => proyecto(i)).map((p) => `${p.nombre} (${p.ruta.replaceAll('\\', '/')})`).join(', ') || 'ninguno';
  const n = t.replace(/\[Registrados: [^\]]*\]/, () => `[Registrados: ${l}]`);
  if (n !== t) fs.writeFileSync(SKILL, n);
}

// ---------- encargos ----------
function ubicar(eid) {
  const m = /^([a-z0-9-]+)-(\d{3,})$/.exec(eid) || fallar(`Encargo inválido: ${eid}`);
  const d = path.join(dirProyecto(m[1]), 'encargos', eid);
  const e = leerJson(path.join(d, 'encargo.json')) || fallar(`No existe el encargo ${eid}`);
  return { d, e, p: proyecto(m[1]), guardar: () => { anotarSesion(e); guardarJson(path.join(d, 'encargo.json'), e); } };
}
const exigirEstado = (e, ...ok) => ok.includes(e.estado) || fallar(`El encargo ${e.id} está "${e.estado}"; esto requiere: ${ok.join(' o ')}.`);

const huella = (ruta) => crypto.createHash('sha256')
  .update(git(ruta, ['rev-parse', 'HEAD']) + git(ruta, ['status', '--porcelain']) + git(ruta, ['diff', 'HEAD'])).digest('hex');

const esEnlace = (f) => { try { return fs.lstatSync(f).isSymbolicLink(); } catch { return false; } };

function crearCopia(p, e, instalar) {
  fs.mkdirSync(path.dirname(e.copia), { recursive: true });
  git(p.ruta, ['worktree', 'add', '-b', e.rama, e.copia, e.base]);
  if (instalar) {
    if (!p.instalar.length) fallar('El proyecto no tiene comandos de instalación registrados (--instalar al registrar).');
    for (const c of p.instalar) {
      const r = ejecutar(c, e.copia);
      if (!r.ok) fallar(`Falló la instalación "${c}":\n${r.cola}`);
    }
    return;
  }
  for (const x of p.enlaces) {
    const destino = path.join(e.copia, x);
    if (fs.existsSync(destino)) continue;
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.symlinkSync(path.join(p.ruta, x), destino, 'junction');
  }
}

// Los enlaces se quitan ANTES de borrar la copia: un borrado recursivo podría seguirlos y vaciar el original.
function quitarCopia(p, e) {
  if (fs.existsSync(e.copia)) {
    for (const x of p.enlaces) {
      const f = path.join(e.copia, x);
      if (esEnlace(f)) fs.unlinkSync(f);
      if (esEnlace(f)) fallar(`No se pudo quitar el enlace ${f}; no borro la copia por seguridad.`);
    }
    const r = git(p.ruta, ['worktree', 'remove', '--force', e.copia], { tolerar: true, crudo: true });
    if (r.status !== 0) console.log(`AVISO: no se pudo borrar la copia ${e.copia}: ${r.stderr.trim()}`);
  }
  git(p.ruta, ['worktree', 'prune'], { tolerar: true });
}

function ejecutar(comando, cwd) {
  const t = Date.now();
  const r = spawnSync(comando, { cwd, shell: true, encoding: 'utf8', timeout: 15 * 60000, maxBuffer: 1 << 28, windowsHide: true, env: { ...process.env, CI: '1', NO_COLOR: '1' } });
  const salida = `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}`.replace(/\x1b\[[0-9;]*m/g, '');
  return { ok: r.status === 0, codigo: r.status, segundos: Math.round((Date.now() - t) / 1000), salida, cola: salida.trim().split(/\r?\n/).slice(-25).join('\n') };
}

// Sin rutas de la copia ni números, dos salidas de lint o pruebas se pueden comparar entre encargos.
const normalizar = (s, copia) => s.replaceAll(copia, '').replaceAll(copia.replaceAll('\\', '/'), '').split(/\r?\n/).map((l) => l.replace(/\d+([.,:]\d+)*/g, '#').replace(/\s+/g, ' ').trim()).filter(Boolean);
function medirVerificacion(comando, copia) {
  const r = ejecutar(comando, copia);
  return r.ok ? { ok: true } : { ok: false, lineas: normalizar(r.salida, copia) };
}
// Líneas que no estaban en la falla anterior, contando repetidas.
function novedades(antes, salida, copia) {
  const c = new Map();
  antes.forEach((l) => c.set(l, (c.get(l) || 0) + 1));
  return normalizar(salida, copia).filter((l) => { const n = c.get(l) || 0; if (n) c.set(l, n - 1); return !n; });
}

function lineaBase(p, e) {
  const f = path.join(dirProyecto(p.id), 'linea-base.json');
  const todo = leerJson(f, {});
  const clave = crypto.createHash('sha1').update(e.base + JSON.stringify(p.verificaciones)).digest('hex');
  if (!todo[clave]) {
    console.log('Midiendo qué verificaciones pasan antes del cambio...');
    todo[clave] = Object.fromEntries(p.verificaciones.map((v) => [v.nombre, medirVerificacion(v.comando, e.copia)]));
    guardarJson(f, Object.fromEntries(Object.entries(todo).slice(-20)));
  }
  return todo[clave];
}

function matarArbol(pid) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
  else process.kill(pid, 'SIGKILL');
}

function lanzarAgy({ e, p, d, modelo, mensaje }) {
  const n = e.ejecuciones.length + 1;
  const inicio = Date.now();
  const ajustes = path.join(d, 'permisos.json');
  guardarJson(ajustes, {
    permissions: {
      allow: [...new Set([...p.verificaciones.map((v) => v.comando), ...p.permitidos, ...LECTURA_GIT])].map((c) => `command(${c})`).concat(`read_file(${p.ruta})`),
      deny: [...PROHIBIDOS.map((c) => `command(${c})`), `write_file(${p.ruta})`],
    },
  });
  const a = [];
  if (e.conversacion) a.push('--conversation', e.conversacion);
  a.push('--model', modelo, '--mode', 'accept-edits', '--settings', ajustes, '--disable-slash-commands', '--output-format', 'stream-json', '-p', mensaje);
  const log = fs.createWriteStream(path.join(d, `agy-${n}.jsonl`));
  return new Promise((listo) => {
    const hijo = spawn(AGY, a, { cwd: e.copia, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let resto = '', errores = '', fin = null, motivo = null, ultimo = Date.now();
    const reloj = setInterval(() => {
      if (Date.now() - ultimo > MIN_SIN_ACTIVIDAD * 60000) { motivo = `sin actividad durante ${MIN_SIN_ACTIVIDAD} min`; matarArbol(hijo.pid); }
    }, 15000);
    const linea = (l) => {
      if (!l.trim()) return;
      log.write(l + '\n');
      let j; try { j = JSON.parse(l); } catch { return; }
      if (j.conversation_id && !e.conversacion) e.conversacion = j.conversation_id;
      if (j.event === 'result') fin = j.result;
      const s = j.step_update;
      if (s?.tool_name && s.state !== 'ACTIVE') {
        const q = s.tool_info?.parameters || {};
        console.log(`  ${s.state === 'ERROR' ? 'x' : '-'} ${s.tool_name} ${String(q.CommandLine || q.Path || '').replace(e.copia, '.').slice(0, 140)}`);
      }
    };
    hijo.stdout.setEncoding('utf8');
    hijo.stdout.on('data', (t) => { ultimo = Date.now(); const x = (resto + t).split(/\r?\n/); resto = x.pop(); x.forEach(linea); });
    hijo.stderr.setEncoding('utf8');
    hijo.stderr.on('data', (t) => { ultimo = Date.now(); errores += t; });
    hijo.on('error', (x) => { errores += x.message; });
    hijo.on('close', (codigo) => {
      clearInterval(reloj); linea(resto); log.end();
      const u = fin?.usage;
      const campos = ['input_tokens', 'output_tokens', 'thinking_tokens', 'cache_read_tokens'];
      // agy informa el acumulado de la conversación; aquí interesa solo lo de esta ejecución.
      const uso = u ? Object.fromEntries(campos.map((c) => [c, Math.max(0, (u[c] || 0) - (e.usoAcumulado?.[c] || 0))])) : null;
      if (u) e.usoAcumulado = Object.fromEntries(campos.map((c) => [c, u[c] || 0]));
      listo({
        n, fecha: ahora(), modelo, uso, segundos: Math.round((Date.now() - inicio) / 1000),
        ok: codigo === 0 && fin?.status === 'SUCCESS', codigo, estado: fin?.status || 'SIN_RESULTADO',
        denegados: (fin?.denied_actions || []).map((x) => x.action), respuesta: fin?.response || '',
        error: motivo || fin?.error || (codigo ? errores.trim().slice(-1500) : null),
      });
    });
  });
}

// Varias lecturas de la cuota. Con espera, para dar tiempo a que Antigravity descuente lo que se acaba de gastar.
async function leerVariasCuotas(veces, espera = 0) {
  const lecturas = [];
  for (let i = 0; i < veces; i++) {
    if (espera) await new Promise((r) => setTimeout(r, espera));
    const c = leerCuota();
    if (!c) break;
    lecturas.push(c);
  }
  return lecturas;
}

const vivo = (pid) => { try { return Boolean(pid) && process.kill(pid, 0); } catch { return false; } };
const huboOtroTrabajando = (id, desde) => todosLosEncargos().some((y) => y.id !== id
  && ((y.enCurso && vivo(y.pid)) || (y.ejecuciones || []).some((r) => Date.parse(r.fecha) >= desde)));

async function trabajar(x, clase, modelo, mensaje) {
  const { e, p, d, guardar } = x;
  let r;
  try {
    for (let i = 0; ; i++) {
      const claseIntento = i ? 'continuacion' : clase;
      console.log(`Antigravity trabajando: ${modelo} (${i ? 'continuación' : clase})`);
      e.estado = 'trabajando';
      e.pid = process.pid;
      e.enCurso = { n: e.ejecuciones.length + 1, inicio: ahora(), modelo, clase: claseIntento };
      guardar();
      r = null;
      const inicio = Date.now();
      const antes = await leerVariasCuotas(4);
      r = await lanzarAgy({ e, p, d, modelo, mensaje });
      r.clase = claseIntento;
      // Todos los modelos de Gemini comparten cuota: si otro encargo corrió a la vez, la resta no es de este.
      const puntos = antes.length ? gastoDeCuota(antes, await leerVariasCuotas(5, 8000)) : null;
      r.cuota = puntos !== null && !huboOtroTrabajando(e.id, inicio) ? { cincoHoras: puntos } : null;
      e.ejecuciones.push(r);
      delete e.enCurso;
      registrarEvento({ evento: 'ejecucion', proyecto: p.id, encargo: e.id, tipo: e.tipo, clase: r.clase, modelo, uso: r.uso, cuota: r.cuota || null, segundos: r.segundos, ok: r.ok });
      guardar();
      // Un permiso denegado corta el turno de agy a medias: se le pide seguir, sin gastar una corrección.
      if (!(r.ok && r.denegados.length && !r.respuesta.trim()) || i >= MAX_CONTINUACIONES) break;
      mensaje = 'Una acción fue denegada: no está autorizada en este encargo. No la repitas ni la rodees. Continúa lo que falte con tus herramientas de archivos y solo los comandos autorizados, y termina con el informe final.';
    }
  } finally {
    delete e.pid;
    delete e.enCurso;
    if (!r) guardar();
  }
  const interrumpido = !r.ok || (r.denegados.length && !r.respuesta.trim());
  e.estado = interrumpido ? 'interrumpido' : 'por-revisar';
  guardar();
  console.log(`\nResultado: ${e.estado} | ${r.estado} | ${e.ejecuciones.reduce((s, y) => s + y.segundos, 0)} s`);
  if (r.error) console.log(`Error: ${r.error}`);
  if (r.respuesta) console.log(`\nInforme de ${modelo} (sin comprobar):\n${r.respuesta.trim().slice(0, 4000)}`);
  console.log(interrumpido
    ? `\nNo cuenta como corrección. Sigue con: continuar --encargo ${e.id} [--modelo otro]`
    : `\nSiguiente: revisar --encargo ${e.id}`);
}

function reglasComunes(p) {
  return `\n\n---\n## Reglas de Link\n- Trabaja solo dentro de la carpeta actual. Es una copia aislada del proyecto.\n- Comandos autorizados, escritos exactamente así y desde la raíz:\n${[...p.verificaciones.map((v) => v.comando), ...p.permitidos, ...LECTURA_GIT].map((c) => `  - \`${c}\``).join('\n')}\n- Cualquier otro comando será denegado y cortará tu turno. Para leer, buscar y editar usa tus herramientas de archivos, no la terminal.\n- No hagas commit, push, merge, publicaciones ni despliegues: eso ocurre solo después de la revisión. No instales dependencias y no toques \`.link/\`.\n- Puedes leer los archivos de configuración y secretos del proyecto original (${p.ruta}) si lo necesitas, pero no copies sus valores al código, a las pruebas ni al informe.\n- No debilites ni borres pruebas para que pasen.\n- Si algo del encargo contradice el código, dilo en el informe en vez de inventar.\n- Haz tú mismo todo el trabajo en este turno: no uses subagentes ni delegues (invoke_subagent, define_subagent).\n- Ejecuta las verificaciones en primer plano y espera su resultado antes del informe. Si git status no muestra ningún cambio, no has terminado.\n- Termina con un informe breve: archivos cambiados, qué ejecutaste y su resultado real, y lo que quedó pendiente.\n`;
}

function leerLeccionesEncargo(pid, tipo, area) {
  return leccionesParaEncargo([
    leerTexto(path.join(CASA, 'lecciones.md')),
    leerTexto(path.join(dirProyecto(pid), 'lecciones.md')),
  ], tipo, area);
}

function dejarInstrucciones(x, archivo, nombre, leccionesGemini = []) {
  const texto = fs.readFileSync(path.resolve(archivo), 'utf8').trim();
  if (texto.length < 80) fallar('Las instrucciones son demasiado cortas para un encargo.');
  const bloqueLecciones = leccionesGemini.length
    ? `\n\n## Errores de encargos anteriores que no debes repetir\n${leccionesGemini.map((l) => `- ${textoDeLeccion(l)}`).join('\n')}`
    : '';
  const completo = texto + bloqueLecciones + reglasComunes(x.p);
  fs.writeFileSync(path.join(x.d, nombre), completo);
  fs.mkdirSync(path.join(x.e.copia, '.link'), { recursive: true });
  fs.writeFileSync(path.join(x.e.copia, '.link', nombre), completo);
}

// Carbon y cualquier modelo fuera de la escalera solo se usan con el permiso explícito del usuario, y ese permiso vale para un solo encargo.
function exigirModeloPermitido(modelo, o, e = {}) {
  if (o['modelo-autorizado'] !== undefined) e.modeloAutorizado = pedir(o, 'modelo-autorizado');
  if (!esPermitido(modelo) && !e.modeloAutorizado) fallar(`${modelo} está bloqueado: se usan modelos Neon e Hydrogen. Otro solo si el usuario lo pide para este job: --modelo-autorizado "lo que dijo".`);
}

async function encargar(o) {
  const p = proyecto(pedir(o, 'proyecto'));
  const titulo = pedir(o, 'titulo');
  const tipo = validarTipo(pedir(o, 'tipo'));
  const area = validarArea(pedir(o, 'area'));
  const nivel = o.nivel === undefined ? 'normal' : validarNivel(pedir(o, 'nivel'));
  const sensible = o.sensible === undefined ? false : validarSensible(o.sensible);
  const modeloInicial = sensible && o.modelo === undefined ? MODELO_SENSIBLE : pedir(o, 'modelo');
  const permiso = {};
  exigirModeloPermitido(modeloInicial, o, permiso);
  if (sensible && esPermitido(modeloInicial) && modeloInicial !== MODELO_SENSIBLE) fallar(`Lo sensible de seguridad va con ${MODELO_SENSIBLE}: quita --modelo.`);
  const instrucciones = pedir(o, 'instrucciones');
  if (!fs.existsSync(instrucciones)) fallar(`No existe ${instrucciones}`);
  const ramaDestino = git(p.ruta, ['branch', '--show-current']) || fallar('El proyecto no está en ninguna rama.');
  const lecciones = leerLeccionesEncargo(p.id, tipo, area);
  if (lecciones.planear.length) {
    const codigo = codigoRepaso([p.id, titulo, tipo, area, ...lecciones.planear]);
    if (o.repaso !== codigo) {
      const rep = mapaRepetidas();
      console.log('Antes de lanzar, comprueba el encargo contra tus errores anteriores:');
      for (const l of lecciones.planear) console.log(marcarRepetida(l, rep));
      console.log(`Corrige las instrucciones si hace falta y repite el comando con --repaso ${codigo}`);
      process.exitCode = 1;
      return;
    }
  }
  const d0 = path.join(dirProyecto(p.id), 'encargos');
  fs.mkdirSync(d0, { recursive: true });
  const num = Math.max(0, ...fs.readdirSync(d0).map((x) => Number(/(\d+)$/.exec(x)?.[1] || 0))) + 1;
  const id = `${p.id}-${String(num).padStart(3, '0')}`;
  const e = {
    id, proyecto: p.id, titulo, tipo, area, nivel, ...(sensible && { sensible }), ...permiso, modeloInicial, creado: ahora(),
    base: git(p.ruta, ['rev-parse', 'HEAD']), ramaDestino, rama: `link/${id}`, copia: path.join(CASA, 'trabajo', id),
    estado: 'preparando', correcciones: 0, ejecuciones: [], revisiones: [],
    lecciones: {
      gemini: lecciones.gemini.map(textoDeLeccion),
      planear: lecciones.planear.map(textoDeLeccion),
    },
  };
  const d = path.join(d0, id);
  fs.mkdirSync(d);
  const planeado = tomarPlaneacion(p.id);
  if (planeado) e.planeado = planeado;
  anotarClaude(e, 'planeo');
  const x = { d, e, p, guardar: () => { anotarSesion(e); guardarJson(path.join(d, 'encargo.json'), e); } };
  x.guardar();
  console.log(`Encargo ${id}: ${e.titulo}\nCopia aislada: ${e.copia} (rama ${e.rama}, desde ${ramaDestino} ${e.base.slice(0, 7)})`);
  const sueltos = git(p.ruta, ['status', '--porcelain']);
  if (sueltos) console.log(`AVISO: la carpeta principal tiene cambios sin commit que Antigravity NO verá:\n${sueltos}`);
  try {
    crearCopia(p, e, o.instalar === true);
    e.lineaBase = lineaBase(p, e);
    dejarInstrucciones(x, instrucciones, 'encargo.md', lecciones.gemini);
    e.huella = huella(p.ruta);
    x.guardar();
  } catch (err) {
    quitarCopia(p, e);
    git(p.ruta, ['branch', '-D', e.rama], { tolerar: true });
    e.estado = 'fallo-preparacion'; x.guardar();
    throw err;
  }
  const rotas = Object.entries(e.lineaBase).filter(([, b]) => !b.ok).map(([k]) => k);
  if (rotas.length) console.log(`AVISO: ya fallaban antes del cambio: ${rotas.join(', ')}`);
  await trabajar(x, 'encargo', e.modeloInicial, 'Lee completo el archivo .link/encargo.md y realiza el encargo que describe, de principio a fin. Lee también CLAUDE.md si existe: son las reglas del proyecto. Para listar, buscar y leer usa solo tus herramientas de archivos: cualquier comando de terminal que no esté autorizado en el encargo (ls, dir, Get-ChildItem, cat, grep...) corta tu turno.');
}

function clasificar(o) {
  const { d, e, p } = ubicar(pedir(o, 'encargo'));
  const area = o.area === undefined && e.area ? e.area : validarArea(pedir(o, 'area'));
  const nivel = o.nivel === undefined ? null : validarNivel(pedir(o, 'nivel'));
  const sensible = o.sensible === undefined ? null : validarSensible(o.sensible);
  const [delUsuario, deClaude] = ['usuario', 'claude'].map((quien) => {
    const l = lista(o[`correccion-${quien}`]).map(Number);
    if (l.some((n) => !Number.isInteger(n) || n < 1 || n > e.correcciones)) fallar(`--correccion-${quien} debe ser el número de una corrección de este encargo (tiene ${e.correcciones}).`);
    return l;
  });
  if (delUsuario.some((n) => deClaude.includes(n))) fallar('Una corrección no puede ser a la vez del usuario y de Claude.');
  e.area = area;
  if (nivel !== null) e.nivel = nivel;
  if (sensible !== null) e.sensible = sensible;
  // Cada corrección tiene un solo origen: marcarla de nuevo la pasa de uno a otro.
  const mover = (previas, nuevas, quitar) => [...new Set([...(previas || []), ...nuevas])].filter((n) => !quitar.includes(n)).sort((a, b) => a - b);
  if (delUsuario.length || deClaude.length) {
    e.correccionesUsuario = mover(e.correccionesUsuario, delUsuario, deClaude);
    e.correccionesClaude = mover(e.correccionesClaude, deClaude, delUsuario);
  }
  guardarJson(path.join(d, 'encargo.json'), e);
  registrarEvento({ evento: 'clasificado', proyecto: p.id, encargo: e.id, area: e.area, nivel: e.nivel || 'normal', sensible: Boolean(e.sensible), correccionesUsuario: e.correccionesUsuario || [], correccionesClaude: e.correccionesClaude || [] });
  actualizarModelos();
  console.log(`Encargo ${e.id} clasificado: área ${e.area}, nivel ${e.nivel || 'normal'}${e.sensible ? ', sensible' : ''}${e.correccionesUsuario?.length ? `, correcciones pedidas por el usuario: ${e.correccionesUsuario.join(', ')}` : ''}${e.correccionesClaude?.length ? `, correcciones por error de Claude: ${e.correccionesClaude.join(', ')}` : ''}.`);
}

async function corregir(o) {
  const x = ubicar(pedir(o, 'encargo'));
  const { e } = x;
  exigirEstado(e, 'revisado');
  const archivo = pedir(o, 'instrucciones');
  const por = o.por === undefined ? 'gemini' : pedir(o, 'por');
  if (!['gemini', 'usuario', 'claude'].includes(por)) fallar('--por debe ser gemini (falló), usuario (cambió de idea o pidió algo nuevo) o claude (Gemini cumplió, pero tus instrucciones estaban mal).');
  const avanza = o.avanza === undefined ? null : pedir(o, 'avanza');
  const impide = impideCorregir(e, { por, avanza });
  if (impide) fallar(impide);
  const tieneRepite = o.repite !== undefined;
  const tieneErrorNuevo = o['error-nuevo'] !== undefined;
  let repetidasTextos = [];
  if (por === 'usuario') {
    if (tieneRepite || tieneErrorNuevo) fallar('Con --por usuario no uses --repite ni --error-nuevo.');
  } else {
    if (tieneRepite && tieneErrorNuevo) fallar('Usa --repite o --error-nuevo, no los dos a la vez.');
    const partesVigentes = [
      ...separarLecciones(leerTexto(path.join(CASA, 'lecciones.md'))),
      ...separarLecciones(leerTexto(path.join(dirProyecto(e.proyecto), 'lecciones.md'))),
    ].filter((x) => x.leccion);
    if (tieneRepite) {
      const fragmentos = lista(o.repite);
      repetidasTextos = [...new Set(fragmentos.map((frag) => {
        if (typeof frag !== 'string' || !frag.trim()) fallar('Falta el texto de --repite.');
        return textoDeLeccion(buscarLeccion(partesVigentes, frag).texto);
      }))];
    } else if (!tieneErrorNuevo && partesVigentes.length > 0) {
      const lecEncargo = leerLeccionesEncargo(e.proyecto, e.tipo, e.area);
      const listado = [...lecEncargo.gemini, ...lecEncargo.planear];
      const bloque = listado.length ? `\nLecciones vigentes:\n${listado.join('\n')}` : '';
      fallar(`Indica si el error ya estaba anotado: usa --repite "parte de la lección" o --error-nuevo.${bloque}`);
    }
  }
  const modelo = typeof o.modelo === 'string' ? o.modelo : e.ejecuciones.at(-1).modelo;
  exigirModeloPermitido(modelo, o, e);
  const n = e.correcciones + 1;
  dejarInstrucciones(x, archivo, `correccion-${n}.md`);
  e.correcciones = n;
  if (por === 'usuario') e.correccionesUsuario = [...(e.correccionesUsuario || []), n];
  if (por === 'claude') {
    e.correccionesClaude = [...(e.correccionesClaude || []), n];
    console.log('Esta corrección cuenta como error de Claude. Anótala: leccion --tipo error --mia planear --encargo ' + e.id + ' --texto "qué harás distinto"');
  }
  if (repetidasTextos.length) {
    const entregadasSet = e.lecciones
      ? new Set([...(e.lecciones.gemini || []), ...(e.lecciones.planear || [])])
      : null;
    for (const texto of repetidasTextos) {
      const entregada = entregadasSet === null ? null : entregadasSet.has(texto);
      e.leccionesRepetidas = [...(e.leccionesRepetidas || []), { correccion: n, texto, entregada }];
      registrarEvento({ evento: 'leccion-repetida', proyecto: e.proyecto, encargo: e.id, correccion: n, por, texto, entregada });
      if (entregada === true) {
        console.log('Se repitió aunque la lección se entregó: reescríbela más clara o conviértela en una prueba o regla fija.');
      } else if (entregada === false) {
        console.log('Se repitió y la lección no se había entregado: revisa sus etiquetas (--para) o si le sobra --mia.');
      }
    }
  }
  e.revisiones.at(-1).veredicto = 'rechazado';
  registrarEvento({ evento: 'rechazado', proyecto: e.proyecto, encargo: e.id, tipo: e.tipo, modelo: e.ejecuciones.at(-1).modelo, correccion: n, por, ...(avanza && { avanza }) });
  await trabajar(x, `correccion-${n}`, modelo, `La revisión rechazó el trabajo. Lee .link/correccion-${n}.md y aplica todas las correcciones sobre lo que ya hay. El encargo original sigue en .link/encargo.md.`);
}

async function continuar(o) {
  const x = ubicar(pedir(o, 'encargo'));
  const { e } = x;
  // "trabajando" sin proceso vivo: la sesión anterior se cerró a medias.
  exigirEstado(e, 'interrumpido', ...(o.forzar ? ['trabajando'] : []));
  const modelo = typeof o.modelo === 'string' ? o.modelo : e.ejecuciones.at(-1)?.modelo || e.modeloInicial;
  exigirModeloPermitido(modelo, o, e);
  const f = e.correcciones ? `.link/correccion-${e.correcciones}.md` : '.link/encargo.md';
  await trabajar(x, 'continuacion', modelo, `El trabajo quedó interrumpido. Lee ${f}, revisa qué ya está hecho en los archivos y completa lo que falte. Termina con el informe final.`);
}

// ---------- revisión ----------

// git add falla si se nombra una ruta ya ignorada, así que solo se excluye lo que git vería.
function exclusiones(p, copia) {
  const visibles = ['.link', ...p.enlaces.map((x) => x.replaceAll('\\', '/'))]
    .filter((x) => git(copia, ['check-ignore', '-q', x], { tolerar: true, crudo: true }).status !== 0);
  return ['.', ...visibles.map((x) => `:(exclude)${x}`)];
}

function revisar(o) {
  const { d, e, p, guardar } = ubicar(pedir(o, 'encargo'));
  exigirEstado(e, 'por-revisar', 'revisado', 'claude');
  const deClaude = e.estado === 'claude' || e.resueltoPor === 'claude';
  git(e.copia, ['add', '-A', '--', ...exclusiones(p, e.copia)]);
  const arbol = git(e.copia, ['write-tree']);
  const diff = git(e.copia, ['diff', '--cached', '--no-color', '--no-ext-diff', e.base]);
  const archivos = git(e.copia, ['-c', 'core.quotepath=off', 'diff', '--cached', '--name-status', '--no-renames', e.base]).split('\n').filter(Boolean).map((l) => { const [s, ...r] = l.split('\t'); return { estado: s, archivo: r.join('\t') }; });
  fs.writeFileSync(path.join(d, 'cambios.diff'), diff + '\n');
  const n = e.revisiones.length + 1;
  const verificaciones = p.verificaciones.map((v) => {
    console.log(`Ejecutando ${v.nombre}: ${v.comando}`);
    const antes = e.lineaBase?.[v.nombre];
    const r = ejecutar(v.comando, e.copia);
    fs.writeFileSync(path.join(d, `verificacion-${n}-${v.nombre.replace(/\W+/g, '_')}.log`), r.salida);
    return { nombre: v.nombre, ok: r.ok, segundos: r.segundos, pasabaAntes: antes?.ok, nuevas: !r.ok && antes?.ok === false ? novedades(antes.lineas, r.salida, e.copia) : [], cola: r.cola };
  });
  const claves = buscarClaves(diff, archivos.filter((a) => a.estado !== 'D').map((a) => a.archivo));
  const pruebas = archivos.filter((a) => /(^|\/)(tests?|__tests__|__mocks__)\/|\.(test|spec)\.|Test\.php$/i.test(a.archivo) && a.estado !== 'A').map((a) => `${a.estado} ${a.archivo}`);
  const principalCambio = huella(p.ruta) !== e.huella;
  const bloqueos = [
    ...(archivos.length ? [] : ['no hay ningún cambio']),
    ...verificaciones.filter((v) => !v.ok && v.pasabaAntes !== false).map((v) => `se rompió ${v.nombre}`),
    ...(claves.length ? ['posibles claves filtradas'] : []),
  ];
  e.revisiones.push({ n, fecha: ahora(), arbol, archivos, verificaciones: verificaciones.map(({ cola, ...v }) => v), claves, pruebasModificadas: pruebas, principalCambio, bloqueos });
  e.estado = 'revisado';
  if (deClaude) e.resueltoPor = 'claude';
  guardar();
  registrarEvento({ evento: 'revision', proyecto: p.id, encargo: e.id, n, bloqueos });

  console.log(`\n=== Revisión ${n} de ${e.id} ===\n${git(e.copia, ['diff', '--cached', '--stat', e.base]) || '(sin cambios)'}\n\nVerificaciones:`);
  for (const v of verificaciones) {
    console.log(`- ${v.nombre}: ${v.ok ? 'pasa' : v.pasabaAntes === false ? 'falla (ya fallaba antes)' : 'FALLA'} (${v.segundos} s)`);
    if (!v.ok && v.pasabaAntes !== false) console.log(v.cola.replace(/^/gm, '    '));
    else if (!v.ok) console.log(v.nuevas.length ? `    Líneas que antes NO aparecían (compruébalas):\n      ${v.nuevas.slice(0, 25).join('\n      ')}` : '    Mismos fallos que antes del cambio, ninguno nuevo.');
  }
  if (!verificaciones.length) console.log('- ninguna registrada: comprueba el cambio de otra forma');
  if (claves.length) console.log(`\nPosibles claves (sin mostrar el valor):\n- ${claves.join('\n- ')}`);
  if (pruebas.length) console.log(`\nPruebas existentes modificadas, revisa que no se hayan debilitado:\n- ${pruebas.join('\n- ')}`);
  if (principalCambio) console.log('\nAVISO: la carpeta principal cambió durante el encargo. Puede haber sido el usuario; compruébalo.');
  console.log(`\nBloqueos automáticos: ${bloqueos.join('; ') || 'ninguno'}\nDiff completo: ${path.join(d, 'cambios.diff')}\nFalta leer el diff contra los criterios del encargo. Correcciones por fallos de Gemini: ${fallosDeGemini(e)}${e.correccionesUsuario?.length ? ` (y ${e.correccionesUsuario.length} pedidas por el usuario)` : ''}${e.correccionesClaude?.length ? ` (y ${e.correccionesClaude.length} por error de Claude)` : ''}`);
  const propias = [path.join(CASA, 'lecciones.md'), path.join(dirProyecto(p.id), 'lecciones.md')]
    .flatMap((f) => separarLecciones(filtrarLecciones(leerTexto(f), e.tipo, e.area).texto)).filter((x) => x.leccion && momentoDeClaude(x.texto));
  if (propias.length) console.log(`\nTus errores anteriores: comprueba que no se repitan antes de aprobar\n${propias.map((x) => x.texto).join('\n')}`);
}

function tomar(o) {
  const { e, guardar } = ubicar(pedir(o, 'encargo'));
  exigirEstado(e, 'revisado');
  const impide = impideTomar(e);
  if (impide) fallar(impide);
  const motivo = pedir(o, 'motivo');
  e.revisiones.at(-1).veredicto = 'rechazado';
  e.estado = 'claude'; e.resueltoPor = 'claude'; e.motivoClaude = motivo;
  guardar();
  registrarEvento({ evento: 'tomado-por-claude', proyecto: e.proyecto, encargo: e.id, tipo: e.tipo, motivo });
  console.log(`Claude se hace cargo. Edita en ${e.copia} y después: revisar --encargo ${e.id}`);
}

function aprobar(o) {
  const { d, e, p, guardar } = ubicar(pedir(o, 'encargo'));
  exigirEstado(e, 'revisado');
  const r = e.revisiones.at(-1);
  if (r.bloqueos.length && typeof o['pese-a'] !== 'string') fallar(`Hay bloqueos: ${r.bloqueos.join('; ')}. Corrige, o usa --pese-a "motivo" si el usuario lo aceptó o es un falso positivo comprobado.`);
  if (!r.archivos.length) fallar('No hay cambios que aprobar.');
  const distinto = git(e.copia, ['diff', '--quiet'], { tolerar: true, crudo: true }).status !== 0;
  if (distinto || git(e.copia, ['write-tree']) !== r.arbol) fallar('Los archivos cambiaron después de la revisión. Vuelve a ejecutar revisar.');
  const f = path.join(d, 'mensaje.txt');
  fs.writeFileSync(f, pedir(o, 'mensaje'));
  git(e.copia, ['commit', '-F', f]);
  r.veredicto = 'aprobado';
  anotarClaude(e, 'reviso');
  if (o['pese-a']) r.peseA = o['pese-a'];
  Object.assign(e, { estado: 'aprobado', commit: git(e.copia, ['rev-parse', 'HEAD']), cerrado: ahora(), resueltoPor: e.resueltoPor || 'gemini' });
  guardar();
  registrarEvento({ evento: 'aprobado', proyecto: p.id, encargo: e.id, tipo: e.tipo, modelo: e.modeloInicial, correcciones: e.correcciones, resueltoPor: e.resueltoPor });
  actualizarModelos();
  console.log(`Aprobado en ${e.rama} (${e.commit.slice(0, 7)}). "${e.ramaDestino}" sigue intacta.\nCuando el usuario lo autorice: integrar --encargo ${e.id}`);
  const { integrar: leccionesIntegrar } = leerLeccionesEncargo(p.id, e.tipo, e.area);
  if (leccionesIntegrar.length) {
    console.log(`\nTus errores anteriores al integrar:\n${leccionesIntegrar.join('\n')}`);
  }
}

function integrar(o) {
  const { e, p, guardar } = ubicar(pedir(o, 'encargo'));
  exigirEstado(e, 'aprobado');
  const actual = git(p.ruta, ['branch', '--show-current']);
  if (actual !== e.ramaDestino) fallar(`El proyecto está en "${actual}", pero el encargo salió de "${e.ramaDestino}". No integro en otra rama.`);
  const r = git(p.ruta, ['merge', '--no-edit', e.rama], { tolerar: true, crudo: true });
  if (r.status !== 0) {
    if (git(p.ruta, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { tolerar: true })) git(p.ruta, ['merge', '--abort']);
    fallar(`No se pudo integrar; la rama queda como estaba.\n${r.stdout}${r.stderr}`);
  }
  e.estado = 'integrado'; e.integrado = ahora(); guardar();
  quitarCopia(p, e);
  git(p.ruta, ['branch', '-d', e.rama], { tolerar: true });
  registrarEvento({ evento: 'integrado', proyecto: p.id, encargo: e.id });
  console.log(`Integrado en ${e.ramaDestino}: ${git(p.ruta, ['log', '--oneline', '-1'])}\nNo se hizo push.`);
}

function descartar(o) {
  const { d, e, p, guardar } = ubicar(pedir(o, 'encargo'));
  if (['integrado', 'descartado'].includes(e.estado)) fallar(`El encargo ya está ${e.estado}.`);
  const motivo = pedir(o, 'motivo');
  if (fs.existsSync(e.copia)) {
    // Queda un respaldo del trabajo antes de borrar la copia.
    git(e.copia, ['add', '-A', '--', ...exclusiones(p, e.copia)]);
    fs.writeFileSync(path.join(d, 'cambios.diff'), git(e.copia, ['diff', '--cached', '--binary', e.base]) + '\n');
  }
  quitarCopia(p, e);
  git(p.ruta, ['branch', '-D', e.rama], { tolerar: true });
  delete e.pid;
  Object.assign(e, { estado: 'descartado', motivo, cerrado: ahora() });
  guardar();
  registrarEvento({ evento: 'descartado', proyecto: p.id, encargo: e.id, motivo });
  actualizarModelos();
  console.log(`Descartado. El diff quedó en ${path.join(d, 'cambios.diff')}`);
}

// ---------- aprendizaje ----------
const archivoLecciones = (o) => (o.global ? path.join(CASA, 'lecciones.md') : path.join(dirProyecto(proyecto(pedir(o, 'proyecto')).id), 'lecciones.md'));
const leerTexto = (f, d = '') => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : d);

// Cada fragmento debe señalar una sola lección vigente, para no archivar otra por error.
function buscarLeccion(partes, fragmento) {
  const halladas = partes.filter((x) => x.leccion && x.texto.includes(fragmento));
  if (halladas.length !== 1) fallar(`"${fragmento}" coincide con ${halladas.length} lecciones; debe señalar exactamente una.`);
  return halladas[0];
}

// Las lecciones retiradas pasan a lecciones-archivo.md: no se leen en los encargos, pero no se pierden.
function guardarArchivadas(f, retiradas, motivo) {
  const fArchivo = path.join(path.dirname(f), 'lecciones-archivo.md');
  const previo = leerTexto(fArchivo, '# Lecciones archivadas\n');
  fs.writeFileSync(fArchivo, `${previo.trimEnd()}\n\n### ${ahora().slice(0, 10)}: ${motivo}\n\n${retiradas.map((x) => x.texto.trimEnd()).join('\n')}\n`);
}

function leccion(o) {
  if (o.global && o.proyecto !== undefined) fallar('No uses --global y --proyecto juntos.');
  const esGlobal = o.proyecto === undefined;
  const p = esGlobal ? null : proyecto(pedir(o, 'proyecto'));
  const soloAqui = esGlobal
    ? null
    : (typeof o['solo-aqui'] === 'string' && o['solo-aqui'].trim()
      ? o['solo-aqui'].replace(/\s+/g, ' ').trim()
      : fallar('Con --proyecto falta --solo-aqui "motivo" que explique por qué no puede pasar en otro proyecto. Si puede ocurrir en otros, anótala global (sin --proyecto) y usa --para.'));
  const texto = pedir(o, 'texto').replace(/\s+/g, ' ').trim();
  const tipo = ['error', 'acierto'].includes(o.tipo) ? o.tipo : fallar('--tipo debe ser error o acierto');
  const para = o.para === undefined ? [] : [...new Set(pedir(o, 'para').split(',').map((x) => x.trim()).filter(Boolean))];
  const mia = o.mia === undefined ? null : pedir(o, 'mia');
  if (mia !== null && !MOMENTOS_CLAUDE.includes(mia)) fallar(`--mia debe decir en qué momento fallaste: ${MOMENTOS_CLAUDE.join(', ')}.`);
  if (mia !== null && tipo !== 'error') fallar('--mia es para errores de Claude: úsala con --tipo error.');
  const raros = para.filter((x) => !Object.hasOwn(MODELO_INICIAL, x) && !AREAS.includes(x));
  if (raros.length) fallar(`--para no reconoce: ${raros.join(', ')}. Tipos: ${Object.keys(MODELO_INICIAL).join(', ')}. Áreas: ${AREAS.join(', ')}`);
  const f = esGlobal ? path.join(CASA, 'lecciones.md') : path.join(dirProyecto(p.id), 'lecciones.md');
  const previo = leerTexto(f, '# Lecciones\n\n');
  const partes = separarLecciones(previo);
  const retiradas = [...new Set(lista(o.reemplaza).map((x) => (typeof x === 'string' ? buscarLeccion(partes, x) : fallar('Falta el texto de --reemplaza'))))];
  const quedan = partes.filter((x) => !retiradas.includes(x));
  if (quedan.some((x) => x.leccion && x.texto.includes(texto))) return console.log('Esa lección ya estaba anotada.');
  const parecidas = o.forzar ? [] : leccionesParecidas(texto, quedan.filter((x) => x.leccion).map((x) => x.texto));
  if (parecidas.length) fallar(`Se parece a:\n${parecidas.join('\n')}\nÚnelas en una sola con --reemplaza "parte de la anterior", o usa --forzar si de verdad son distintas.`);
  if (esGlobal) {
    for (const pid of idsProyectos()) {
      const deProyecto = separarLecciones(leerTexto(path.join(dirProyecto(pid), 'lecciones.md'))).filter((x) => x.leccion).map((x) => x.texto);
      const parecidasProy = [...new Set([...deProyecto.filter((x) => x.includes(texto)), ...leccionesParecidas(texto, deProyecto)])];
      if (parecidasProy.length) console.log(`AVISO: en el proyecto "${pid}" hay lección(es) parecida(s):\n${parecidasProy.join('\n')}`);
    }
  }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (retiradas.length) guardarArchivadas(f, retiradas, 'unida en una lección nueva');
  const origen = [ahora().slice(0, 10), typeof o.encargo === 'string' && o.encargo, mia && `claude:${mia}`, ...para.map((x) => `#${x}`)].filter(Boolean).join(', ');
  fs.writeFileSync(f, `${unirLecciones(quedan).trimEnd()}\n\n- [${tipo}] ${texto} (${origen})\n`.replace(/(\n- .*)\n\n(?=- )/g, '$1\n'));
  registrarEvento({ evento: 'leccion', proyecto: esGlobal ? null : p.id, tipo, texto, ...(mia && { mia }), ...(soloAqui ? { motivo: soloAqui } : {}) });
  const n = quedan.filter((x) => x.leccion).length + 1;
  console.log(`Anotada en ${f} (${n} vigentes${retiradas.length ? `, ${retiradas.length} archivada(s)` : ''}).${n > 20 ? ' Son muchas: une las parecidas y archiva las que ya no sirvan.' : ''}`);
}

function archivar(o) {
  const motivo = pedir(o, 'motivo').replace(/\s+/g, ' ').trim();
  const f = archivoLecciones(o);
  const partes = separarLecciones(leerTexto(f));
  const retirada = buscarLeccion(partes, pedir(o, 'texto'));
  // Primero se guarda en el archivo: si algo falla a la mitad, la lección queda repetida y no perdida.
  guardarArchivadas(f, [retirada], motivo);
  fs.writeFileSync(f, unirLecciones(partes.filter((x) => x !== retirada)));
  registrarEvento({ evento: 'leccion-archivada', proyecto: o.global ? null : o.proyecto, motivo });
  console.log('Archivada. Ya no se lee en los encargos; sigue visible en Memoria.');
}

// Bitácora de Link: el saludo, lo pendiente y las sugerencias que Claude deja para el panel,
// junto con los límites del plan de Claude que solo Claude puede leer.
const ANIMACIONES_SALUDO = new Set([
  'reposo', 'trabajando', 'afinando', 'preparando', 'revisando', 'esperando', 'festejando', 'mareado', 'cansado',
]);

function saludo(o) {
  const f = pedir(o, 'archivo');
  let d;
  try { d = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { fallar(`No se pudo leer ${f}: ${e.message}`); }
  if (!d || typeof d !== 'object' || Array.isArray(d)) fallar(`${f} debe contener un objeto JSON.`);
  const texto = (v, max = 400) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null);
  const registrados = new Set(idsProyectos());
  const validarProyectoNota = (v) => {
    const id = typeof v === 'string' ? v.trim() : '';
    if (!id) fallar('Cada pendiente o sugerencia debe indicar su proyecto (en el elemento o en "proyecto" de la raíz).');
    if (id !== 'general' && !registrados.has(id)) {
      fallar(`El proyecto "${id}" no está registrado. Registrados: ${[...registrados].join(', ') || 'ninguno'} (o usa "general").`);
    }
    return id;
  };
  const proyectoRaiz = d.proyecto === undefined ? null : validarProyectoNota(d.proyecto);
  const fusionarNotas = (campo, entrada, anteriores, tope) => {
    const base = Array.isArray(anteriores) ? anteriores : [];
    if (entrada === undefined) return { lista: base, omitidas: 0 };
    if (!Array.isArray(entrada)) fallar(`"${campo}" debe ser un arreglo.`);
    const mencionados = new Set(proyectoRaiz ? [proyectoRaiz] : []);
    const cuenta = new Map();
    const nuevas = [];
    let omitidas = 0;
    for (const item of entrada) {
      let pid;
      let crudo;
      if (typeof item === 'string') {
        if (!proyectoRaiz) validarProyectoNota('');
        pid = proyectoRaiz;
        crudo = item;
      } else if (item && typeof item === 'object' && !Array.isArray(item)) {
        pid = item.proyecto !== undefined ? validarProyectoNota(item.proyecto) : (proyectoRaiz || validarProyectoNota(''));
        if (item.texto !== undefined && typeof item.texto !== 'string') fallar(`El texto de cada elemento en "${campo}" debe ser texto.`);
        crudo = item.texto ?? '';
      } else {
        fallar(`Cada elemento de "${campo}" debe ser { "proyecto", "texto" } o un texto con "proyecto" en la raíz.`);
      }
      mencionados.add(pid);
      const limpio = texto(crudo, 240);
      if (!limpio) continue;
      const n = (cuenta.get(pid) || 0) + 1;
      cuenta.set(pid, n);
      if (n <= tope) nuevas.push({ proyecto: pid, texto: limpio });
      else omitidas++;
    }
    const conservadas = base.filter((x) => !(x && typeof x === 'object' && mencionados.has(x.proyecto)));
    return { lista: [...conservadas, ...nuevas], omitidas };
  };
  const anim = typeof d.animacion === 'string' ? d.animacion.trim() : '';
  const previo = leerJson(path.join(CASA, 'saludo.json'), {});
  const pend = fusionarNotas('pendientes', d.pendientes, previo.pendientes, 6);
  const sug = fusionarNotas('sugerencias', d.sugerencias, previo.sugerencias, 4);
  const fechaActual = ahora();
  const revisados = previo.pendientesRevisados && typeof previo.pendientesRevisados === 'object' && !Array.isArray(previo.pendientesRevisados)
    ? { ...previo.pendientesRevisados }
    : {};
  const proyectosConPendientes = (arr) => new Set(
    (Array.isArray(arr) ? arr : [])
      .filter((x) => x && typeof x === 'object' && typeof x.proyecto === 'string' && x.proyecto)
      .map((x) => x.proyecto),
  );
  const previosConPend = proyectosConPendientes(previo.pendientes);
  const nuevosConPend = proyectosConPendientes(pend.lista);
  for (const pid of nuevosConPend) {
    if (!previosConPend.has(pid)) revisados[pid] = fechaActual;
  }
  const sesionEnv = typeof process.env.CLAUDE_CODE_SESSION_ID === 'string'
    ? process.env.CLAUDE_CODE_SESSION_ID.trim()
    : '';
  const nuevo = {
    fecha: fechaActual,
    ...(sesionEnv ? { sesion: sesionEnv } : {}),
    mensaje: texto(d.mensaje, 600) ?? previo.mensaje ?? null,
    enfoque: texto(d.enfoque, 120) ?? previo.enfoque ?? null,
    animacion: ANIMACIONES_SALUDO.has(anim) ? anim : null,
    pendientes: pend.lista,
    sugerencias: sug.lista,
    claude: previo.claude || null,
    pendientesRevisados: revisados,
  };
  const ventanas = Array.isArray(d.claude?.windows) ? d.claude.windows : Array.isArray(d.claude?.ventanas) ? d.claude.ventanas : null;
  if (ventanas) {
    nuevo.claude = {
      visto: ahora(),
      plan: texto(d.claude.plan, 40),
      ventanas: ventanas.map((w) => ({
        nombre: texto(w.label ?? w.nombre, 60),
        usado: Number.isFinite(Number(w.percentUsed ?? w.usado)) ? Number(w.percentUsed ?? w.usado) : null,
        reinicia: texto(w.resetsAt ?? w.reinicia, 40),
      })).filter((w) => w.nombre && w.usado !== null),
    };
  }
  guardarJson(path.join(CASA, 'saludo.json'), nuevo);
  const sobrantes = [
    pend.omitidas ? `${pend.omitidas} pendiente(s) (máximo 6 por proyecto)` : '',
    sug.omitidas ? `${sug.omitidas} sugerencia(s) (máximo 4 por proyecto)` : '',
  ].filter(Boolean);
  if (sobrantes.length) console.log(`AVISO: no se guardaron ${sobrantes.join(' y ')}.`);
  console.log(`Bitácora actualizada: ${nuevo.pendientes.length} pendientes, ${nuevo.sugerencias.length} sugerencias${nuevo.claude ? ', límites de Claude guardados' : ''}.`);
}

function pendientes(o) {
  const pid = pedir(o, 'proyecto').trim();
  if (pid !== 'general') proyecto(pid);
  if (o.quitar !== undefined && !o.revisados) fallar('--quitar solo se puede usar junto con --revisados.');
  const fSaludo = path.join(CASA, 'saludo.json');
  const previo = leerJson(fSaludo, {});
  const todos = Array.isArray(previo.pendientes) ? previo.pendientes : [];
  const delProyecto = todos.filter((x) => x && typeof x === 'object' && x.proyecto === pid);
  const revisadosPrevios = previo.pendientesRevisados && typeof previo.pendientesRevisados === 'object' && !Array.isArray(previo.pendientesRevisados)
    ? previo.pendientesRevisados
    : {};

  if (!o.revisados) {
    const ultima = typeof revisadosPrevios[pid] === 'string' && revisadosPrevios[pid].trim() ? revisadosPrevios[pid].trim() : 'sin registro';
    if (!delProyecto.length) {
      console.log(`Pendientes de ${pid}: ninguno.\nÚltima revisión: ${ultima}`);
      return;
    }
    console.log(`Pendientes de ${pid} (última revisión: ${ultima}):`);
    delProyecto.forEach((x, i) => console.log(`${i + 1}. ${x.texto}`));
    return;
  }

  const aQuitar = new Set();
  if (o.quitar !== undefined) {
    const partes = lista(o.quitar).flatMap((v) => {
      if (typeof v !== 'string') fallar('Falta indicar los números en --quitar (por ejemplo: --quitar 1,3).');
      return v.split(',');
    });
    if (!partes.length) fallar('Falta indicar los números en --quitar (por ejemplo: --quitar 1,3).');
    for (const crudo of partes) {
      const s = crudo.trim();
      if (!/^[1-9]\d*$/.test(s)) fallar(`Número inválido en --quitar: "${crudo}".`);
      const num = Number(s);
      if (num > delProyecto.length) fallar(`No existe el pendiente #${num} en "${pid}" (tiene ${delProyecto.length}).`);
      aQuitar.add(num);
    }
  }

  let idx = 0;
  const quitados = [];
  const nuevosPendientes = [];
  for (const item of todos) {
    if (item && typeof item === 'object' && item.proyecto === pid) {
      idx++;
      if (aQuitar.has(idx)) {
        quitados.push(item.texto);
        continue;
      }
    }
    nuevosPendientes.push(item);
  }

  const fechaRev = ahora();
  const nuevo = {
    ...previo,
    ...(Array.isArray(previo.pendientes) ? { pendientes: nuevosPendientes } : {}),
    pendientesRevisados: { ...revisadosPrevios, [pid]: fechaRev },
  };
  guardarJson(fSaludo, nuevo);

  if (quitados.length) {
    console.log(`Pendientes de ${pid} revisados (${fechaRev}).`);
    console.log(`Quitados (${quitados.length}):\n${quitados.map((t) => `- ${t}`).join('\n')}`);
    console.log(`Quedan ${delProyecto.length - quitados.length}.`);
  } else {
    console.log(`Pendientes de ${pid} revisados (${fechaRev}). Sin cambios (${delProyecto.length} pendiente(s)).`);
  }
}

function avisoPendientes(pid) {
  let datos;
  try { datos = leerJson(path.join(CASA, 'saludo.json'), null); } catch { return; }
  const listaPend = Array.isArray(datos?.pendientes)
    ? datos.pendientes.filter((x) => x && typeof x === 'object' && x.proyecto === pid)
    : [];
  if (!listaPend.length) return;
  const fechaStr = datos?.pendientesRevisados?.[pid];
  const fechaMs = typeof fechaStr === 'string' ? Date.parse(fechaStr) : NaN;
  let toca = !Number.isFinite(fechaMs);
  if (!toca) {
    const pasaronDias = Date.now() - fechaMs >= DIAS_REVISION_PENDIENTES * 86400000;
    const integradosDesde = encargosDe(pid).filter((e) => typeof e.integrado === 'string' && Date.parse(e.integrado) > fechaMs).length;
    toca = pasaronDias || integradosDesde >= ENCARGOS_REVISION_PENDIENTES;
  }
  if (!toca) return;
  console.log(`\n##### Pendientes de ${pid}\n${listaPend.map((x, i) => `${i + 1}. ${x.texto}`).join('\n')}\nToca revisar los pendientes: comprueba en el código o en git cuáles ya están hechos o sobran, quítalos con \`pendientes --proyecto ${pid} --revisados --quitar n\` y dile al usuario qué quitaste.`);
}

const todosLosEncargos = () => idsProyectos().flatMap(encargosDe);
const mapaRepetidas = () => new Map(contarRepetidas(todosLosEncargos()).map((r) => [r.texto, r.veces]));
const marcarRepetida = (linea, rep) => {
  const n = rep.get(textoDeLeccion(linea));
  return n ? `${linea} [repetida ${n === 1 ? '1 vez' : `${n} veces`}]` : linea;
};
const tablaMd = (cabecera, filas) => [`| ${cabecera.join(' | ')} |`, `|${'---|'.repeat(cabecera.length)}`, ...filas.map((x) => `| ${x.join(' | ')} |`)].join('\n');

// Resultados medidos y lo que se concluye de ellos, de un solo tipo o de todos.
function informeModelos(soloTipo = null, { area = null, nivel = null, sensible = false } = {}) {
  const encargos = todosLosEncargos();
  const tipos = Object.keys(MODELO_INICIAL).filter((t) => !soloTipo || t === soloTipo);
  const cerradosConArea = encargos.filter((e) => ['aprobado', 'integrado'].includes(e.estado) && e.area);
  const ordenNivel = (n) => (n === 'normal' ? 0 : 1);
  const recomendaciones = [];
  for (const t of tipos) {
    if (sensible) {
      recomendaciones.push(recomendarModelo(t, encargos, { area, nivel: nivel || 'normal', sensible }));
    } else if (area) {
      recomendaciones.push(recomendarModelo(t, encargos, { area, nivel: nivel || 'normal' }));
    } else {
      recomendaciones.push(recomendarModelo(t, encargos, { area: null, nivel: nivel || 'normal' }));
      const vistos = new Set();
      const pares = [];
      for (const e of cerradosConArea) {
        const n = e.nivel || 'normal';
        if (e.tipo !== t || (nivel && n !== nivel)) continue;
        const k = `${n}|${e.area}`;
        if (!vistos.has(k)) { vistos.add(k); pares.push({ nivel: n, area: e.area }); }
      }
      pares.sort((a, b) => ordenNivel(a.nivel) - ordenNivel(b.nivel) || AREAS.indexOf(a.area) - AREAS.indexOf(b.area) || a.area.localeCompare(b.area));
      for (const par of pares) recomendaciones.push(recomendarModelo(t, encargos, par));
    }
  }
  const medidos = estadisticas().filter((x) => !soloTipo || x.tipo === soloTipo);
  const claude = estadisticasClaude(encargos).filter((x) => !soloTipo || x.tipo === soloTipo);
  const consejos = tipos.map((t) => [t, sugerirClaude(t, encargos)]).filter(([, c]) => c);
  return [
    '### Modelo de Gemini que conviene ahora',
    tablaMd(
      ['Tipo', 'Nivel', 'Área', 'Usar', 'Probar uno más ligero', 'Por qué'],
      recomendaciones.filter(Boolean).map((r) => [r.tipo, r.nivel, r.area || 'todas', r.modelo, r.probar || 'todavía no', r.motivo]),
    ),
    '### Resultados medidos de Gemini',
    medidos.length ? tablaMd(['Tipo', 'Modelo inicial', 'Encargos', 'A la primera', 'Correcciones', 'Terminó Claude', 'Entrada/encargo', 'Salida/encargo', 'Seg/encargo', 'Cuota de 5 h/encargo'],
      medidos.map((x) => [x.tipo, x.modelo, x.n, x.primera, x.correcciones, x.claude, miles(x.entrada / x.n), miles(x.salida / x.n), Math.round(x.segundos / x.n), x.conCuota ? `${(x.cuota / x.conCuota).toFixed(1)} puntos` : 'sin medir'])) : 'Todavía no hay encargos cerrados.',
    '### Resultados según el modelo de Claude que planeó',
    claude.length ? tablaMd(['Tipo', 'Modelo de Claude', 'Encargos', 'A la primera', 'Salida de Claude/encargo'],
      claude.map((x) => [x.tipo, x.modelo, x.n, x.primera, x.medidos ? miles(x.salida / x.medidos) : 'sin medir'])) : 'Se empieza a medir con los próximos encargos.',
    ...consejos.map(([t, c]) => `- **${t}:** ${c}`),
  ].join('\n\n');
}

function actualizarModelos() {
  const f = path.join(CASA, 'modelos.md');
  const bloque = `<!-- medido:inicio -->\n${informeModelos()}\n<!-- medido:fin -->`;
  const t = leerTexto(f, '# Qué modelo funciona mejor para qué\n\nLas tablas se generan solas con los encargos cerrados.\n\n<!-- medido:inicio --><!-- medido:fin -->\n\n## Observaciones\n\n');
  fs.mkdirSync(CASA, { recursive: true });
  fs.writeFileSync(f, t.replace(/<!-- medido:inicio -->[\s\S]*?<!-- medido:fin -->/, () => bloque));
}

function contexto(o) {
  const p = proyecto(pedir(o, 'proyecto'));
  const d = dirProyecto(p.id);
  const tipo = o.tipo === undefined ? null : validarTipo(pedir(o, 'tipo'));
  if ((o.area !== undefined || o.nivel !== undefined || o.sensible !== undefined) && !tipo) fallar('--area, --nivel y --sensible solo se pueden usar junto con --tipo.');
  const area = o.area === undefined ? null : validarArea(pedir(o, 'area'));
  const nivel = o.nivel === undefined ? null : validarNivel(pedir(o, 'nivel'));
  const sensible = o.sensible === undefined ? false : validarSensible(o.sensible);
  anotarPlaneacion(p.id);
  actualizarModelos();
  // Con --tipo solo se leen las lecciones que vienen al caso: menos tokens en cada encargo.
  const rep = tipo ? mapaRepetidas() : null;
  const propias = [];
  const mostrarLecciones = (t, f) => {
    if (!tipo) return mostrar(t, f);
    const r = filtrarLecciones(leerTexto(f), tipo, area);
    const partes = separarLecciones(r.texto);
    propias.push(...partes.filter((x) => x.leccion && momentoDeClaude(x.texto)).map((x) => marcarRepetida(x.texto, rep)));
    r.texto = unirLecciones(partes.filter((x) => !x.leccion || !momentoDeClaude(x.texto)).map((x) => (x.leccion ? { ...x, texto: marcarRepetida(x.texto, rep) } : x))).trim();
    console.log(`\n##### ${t} (${f})\n${r.texto || '(vacío)'}${r.omitidas ? `\n(${r.omitidas} de otros tipos de encargo, omitidas)` : ''}`);
  };
  const mostrar = (t, f) => console.log(`\n##### ${t} (${f})\n${fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : '(vacío)'}`);
  console.log(`Proyecto: ${p.nombre} | ${p.ruta} | rama ${git(p.ruta, ['branch', '--show-current'])}`);
  console.log(`Verificaciones: ${p.verificaciones.map((v) => `${v.nombre}=${v.comando}`).join(' ; ') || 'ninguna'}`);
  const abiertos = encargosDe(p.id).filter((e) => !['integrado', 'descartado', 'fallo-preparacion'].includes(e.estado));
  console.log(`Encargos abiertos: ${abiertos.map((e) => `${e.id} [${e.estado}] ${e.titulo}`).join(' ; ') || 'ninguno'}`);
  mostrarLecciones('Lecciones globales', path.join(CASA, 'lecciones.md'));
  mostrar('Contexto', path.join(d, 'contexto.md'));
  mostrarLecciones('Lecciones del proyecto', path.join(d, 'lecciones.md'));
  if (propias.length) console.log(`\n##### Tus propios errores: repásalos antes de escribir el encargo\n${propias.join('\n')}`);
  mostrar('Decisiones', path.join(d, 'decisiones.md'));
  if (!tipo) {
    mostrar('Modelos', path.join(CASA, 'modelos.md'));
  } else {
    console.log(`\n##### Modelos para ${[tipo, nivel, area, sensible && 'sensible'].filter(Boolean).join(' · ')}\n${informeModelos(tipo, { area, nivel, sensible })}`);
    const observaciones = leerTexto(path.join(CASA, 'modelos.md')).split('## Observaciones')[1]?.trim();
    if (observaciones) console.log(`\nObservaciones:\n${observaciones}`);
  }
  avisoPendientes(p.id);
}

// ---------- consumo y panel ----------
function medir() {
  const r = medirUsoClaude();
  console.log(`Medición actualizada: ${r.leidos} de ${r.total} archivo(s) leídos.`);
}

async function consultarSalud(puerto) {
  try {
    const r = await fetch(`http://127.0.0.1:${puerto}/api/salud`, { signal: AbortSignal.timeout(1500) });
    if (!r.ok) return null;
    const j = await r.json();
    return j?.app === 'link' ? j : null;
  } catch {
    return null;
  }
}

async function panel(o) {
  const fPanel = path.join(CASA, 'panel.json');
  // Arranque con Windows: un .vbs en la carpeta Inicio que levanta el servidor sin ventana.
  const fInicio = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Link panel.vbs');
  if (o['al-iniciar']) {
    if (process.platform !== 'win32' || !process.env.APPDATA) fallar('Solo disponible en Windows.');
    const motor = fileURLToPath(import.meta.url);
    const linea = `"""${process.execPath}"" ""${motor}"" panel --sin-abrir"`;
    fs.writeFileSync(fInicio, `' Inicia el panel de Link al encender la computadora.\r\nCreateObject("WScript.Shell").Run ${linea}, 0, False\r\n`);
    console.log(`El panel se iniciará solo al entrar a Windows (${fInicio}).`);
    return;
  }
  if (o['quitar-inicio']) {
    fs.rmSync(fInicio, { force: true });
    console.log('El panel ya no se iniciará con Windows.');
    return;
  }
  if (o.detener) {
    const info = leerJson(fPanel, null);
    cerrarVentanita({ casa: CASA, puerto: info?.puerto || 4777 });
    if (!info?.pid || !info?.puerto) {
      console.log('El panel no está en ejecución.');
      return;
    }
    const salud = await consultarSalud(info.puerto);
    if (salud && salud.pid === info.pid) {
      try { matarArbol(info.pid); } catch { /* ya terminado */ }
      fs.rmSync(fPanel, { force: true });
      console.log(`Panel detenido (pid ${info.pid}).`);
    } else {
      fs.rmSync(fPanel, { force: true });
      console.log(salud
        ? `El proceso en el puerto ${info.puerto} (pid ${salud.pid}) no coincide con panel.json (pid ${info.pid}); no se detuvo.`
        : 'El panel registrado ya no respondía; se limpió panel.json.');
    }
    return;
  }

  const puerto = o.puerto === undefined ? 4777 : Number(o.puerto);
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) fallar(`Puerto inválido: ${o.puerto}`);
  const url = `http://127.0.0.1:${puerto}`;

  let salud = await consultarSalud(puerto);
  if (!salud) {
    const servidor = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'panel', 'servidor.mjs');
    const hijo = spawn(process.execPath, [servidor, '--puerto', String(puerto)], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      env: process.env,
    });
    hijo.unref();
    const limite = Date.now() + 10000;
    while (Date.now() < limite) {
      salud = await consultarSalud(puerto);
      if (salud) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!salud) fallar(`El servidor del panel no respondió en ${url} después de 10 s.`);
    guardarJson(fPanel, { pid: salud.pid || hijo.pid, puerto });
  }

  if (!process.env.LINK_HOME && leerAjustesVentanita(CASA).activa) {
    const v = abrirVentanita({ casa: CASA, puerto });
    if (!v.ok) console.log(`AVISO: ventanita no disponible (${v.motivo})`);
  }

  if (!o['sin-abrir']) {
    const cmd = process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
    const nav = spawn(cmd[0], cmd[1], { detached: true, windowsHide: true, stdio: 'ignore' });
    nav.unref();
  }
  console.log(url);
}

function ventanita(o) {
  const puerto = o.puerto === undefined ? 4777 : Number(o.puerto);
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) fallar(`Puerto inválido: ${o.puerto}`);
  if (o.detener) {
    guardarAjustesVentanita(CASA, { activa: false });
    cerrarVentanita({ casa: CASA, puerto });
    console.log('Ventanita detenida.');
    return;
  }
  guardarAjustesVentanita(CASA, { activa: true });
  const r = abrirVentanita({ casa: CASA, puerto });
  if (!r.ok) fallar(r.motivo);
  console.log(`Ventanita activa (puerto ${puerto}).`);
}

function avisos(o) {
  if (o.activar && o.quitar) fallar('Usa --activar o --quitar, no los dos a la vez.');
  const rutaAjustes = process.env.LINK_AJUSTES_CLAUDE || path.join(os.homedir(), '.claude', 'settings.json');
  const rutaAviso = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'aviso.mjs').replaceAll('\\', '/');
  const comandoAviso = `node "${rutaAviso}"`;
  const esNuestroHook = (h) => Boolean(h && typeof h === 'object' && h.type === 'command' && h.command === comandoAviso);
  const existeArchivo = fs.existsSync(rutaAjustes);

  let datos = {};
  if (existeArchivo) {
    try {
      const crudo = fs.readFileSync(rutaAjustes, 'utf8').replace(/^\uFEFF/, '');
      datos = JSON.parse(crudo);
    } catch (e) {
      fallar(`No se pudo leer ${rutaAjustes} (${e.message}); no se tocó nada.`);
    }
    if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
      fallar(`No se pudo leer ${rutaAjustes} (debe ser un objeto JSON); no se tocó nada.`);
    }
    if (datos.hooks !== undefined && (!datos.hooks || typeof datos.hooks !== 'object' || Array.isArray(datos.hooks))) {
      fallar(`No se pudo leer "hooks" en ${rutaAjustes}; no se tocó nada.`);
    }
    for (const ev of ['PermissionRequest', 'PreToolUse']) {
      if (datos.hooks?.[ev] !== undefined && !Array.isArray(datos.hooks[ev])) {
        fallar(`No se pudo leer "hooks.${ev}" en ${rutaAjustes}; no se tocó nada.`);
      }
    }
  }

  const listaPermiso = Array.isArray(datos.hooks?.PermissionRequest) ? datos.hooks.PermissionRequest : [];
  const listaPregunta = Array.isArray(datos.hooks?.PreToolUse) ? datos.hooks.PreToolUse : [];
  const tienePermiso = listaPermiso.some((e) => e && typeof e === 'object' && !e.matcher && Array.isArray(e.hooks) && e.hooks.some(esNuestroHook));
  const tienePregunta = listaPregunta.some((e) => e && typeof e === 'object' && e.matcher === 'AskUserQuestion' && Array.isArray(e.hooks) && e.hooks.some(esNuestroHook));

  if (!o.activar && !o.quitar) {
    if (tienePermiso && tienePregunta) console.log(`Avisos en la ventanita: activados (${rutaAjustes}).`);
    else if (tienePermiso || tienePregunta) console.log(`Avisos en la ventanita: incompletos (${rutaAjustes}). Usa "avisos --activar" para completarlos.`);
    else console.log(`Avisos en la ventanita: desactivados (${rutaAjustes}).`);
    return;
  }

  const respaldar = () => {
    if (existeArchivo) fs.copyFileSync(rutaAjustes, `${rutaAjustes}.link-respaldo`);
  };

  if (o.activar) {
    if (tienePermiso && tienePregunta) {
      console.log(`Avisos en la ventanita: ya estaban activados (${rutaAjustes}).`);
      return;
    }
    respaldar();
    const hooks = datos.hooks ? { ...datos.hooks } : {};
    const permiso = [...listaPermiso];
    if (!tienePermiso) {
      permiso.push({ hooks: [{ type: 'command', command: comandoAviso, timeout: 3600 }] });
    }
    const pregunta = [...listaPregunta];
    if (!tienePregunta) {
      pregunta.push({ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: comandoAviso, timeout: 330 }] });
    }
    hooks.PermissionRequest = permiso;
    hooks.PreToolUse = pregunta;
    guardarJson(rutaAjustes, { ...datos, hooks });
    console.log(`Avisos en la ventanita: activados (${rutaAjustes}).`);
    return;
  }

  // --quitar: borra solo los hooks de Link y conserva todo lo demás.
  if (!existeArchivo || !datos.hooks) {
    console.log(`Avisos en la ventanita: ya estaban desactivados (${rutaAjustes}).`);
    return;
  }

  const limpiarEvento = (lista) => {
    let quito = false;
    const nueva = [];
    for (const entry of lista) {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.hooks)) {
        nueva.push(entry);
        continue;
      }
      const otros = entry.hooks.filter((h) => !esNuestroHook(h));
      if (otros.length === entry.hooks.length) {
        nueva.push(entry);
      } else {
        quito = true;
        if (otros.length > 0) nueva.push({ ...entry, hooks: otros });
      }
    }
    return { nueva, quito };
  };

  const hooks = { ...datos.hooks };
  let cambio = false;
  for (const ev of ['PermissionRequest', 'PreToolUse']) {
    if (!Array.isArray(hooks[ev])) continue;
    const r = limpiarEvento(hooks[ev]);
    if (!r.quito) continue;
    cambio = true;
    if (r.nueva.length > 0) hooks[ev] = r.nueva;
    else delete hooks[ev];
  }

  if (!cambio) {
    console.log(`Avisos en la ventanita: ya estaban desactivados (${rutaAjustes}).`);
    return;
  }

  respaldar();
  const nuevo = { ...datos };
  if (Object.keys(hooks).length > 0) nuevo.hooks = hooks;
  else delete nuevo.hooks;
  guardarJson(rutaAjustes, nuevo);
  console.log(`Avisos en la ventanita: desactivados (${rutaAjustes}).`);
}

function resumen(o) {
  const ids = typeof o.proyecto === 'string' ? [proyecto(o.proyecto).id] : idsProyectos();
  const c = consumo().filter((x) => ids.includes(x.proyecto) || (!o.proyecto && x.proyecto.startsWith('(')));
  const es = ids.flatMap(encargosDe);
  const repetidas = contarRepetidas(es);
  if (o.json) return console.log(JSON.stringify({ consumo: c, encargos: es.map(({ ejecuciones, revisiones, ...e }) => e), modelos: estadisticas(), repetidas }, null, 2));
  console.log('Tokens (Claude: solo lo que seguía en disco al medir)\n\n| Proyecto | Modelo | Entrada | Salida | Caché leída | Caché escrita |\n|---|---|---|---|---|---|');
  c.forEach((x) => console.log(`| ${x.proyecto} | ${x.modelo} | ${miles(x.entrada)} | ${miles(x.salida)} | ${miles(x.cacheLeida)} | ${miles(x.cacheEscrita)} |`));
  console.log('\n| Encargo | Título | Tipo | Modelo | Estado | Correcciones | Resolvió |\n|---|---|---|---|---|---|---|');
  es.forEach((e) => console.log(`| ${e.id} | ${e.titulo} | ${e.tipo} | ${e.modeloInicial} | ${e.estado} | ${e.correcciones} | ${e.resueltoPor || '-'} |`));
  if (!repetidas.length) {
    console.log('\nErrores que se repitieron: ninguno registrado.');
  } else {
    console.log('\nErrores que se repitieron:');
    for (const r of repetidas) {
      const vecesTxt = r.veces === 1 ? '1 vez' : `${r.veces} veces`;
      console.log(`- ${vecesTxt} (entregada en ${r.entregadas}, ${r.encargos.join(', ')}): ${r.texto}`);
    }
  }
  const q = spawnSync(AGY, ['usage'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000, windowsHide: true });
  console.log(`\nCuota de Antigravity:\n${q.status === 0 ? q.stdout.trim() : 'no disponible'}`);
}

function diagnostico() {
  const v = (c, a) => { const r = spawnSync(c, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, windowsHide: true }); return r.status === 0 ? r.stdout.trim() : `FALLA: ${r.error?.message || r.stderr}`; };
  console.log(`Node ${process.version}\n${v('git', ['--version'])}\nagy ${v(AGY, ['--version'])}\nDatos: ${CASA}\nProyectos: ${idsProyectos().join(', ') || 'ninguno'}\n\nModelos:\n${v(AGY, ['models'])}`);
}

const AYUDA = `Comandos de Link
  registrar  --id --ruta [--nombre] [--verificar nombre=comando]... [--enlazar node_modules]... [--instalar comando]... [--permitir comando]...
  contexto   --proyecto [--tipo [--area] [--nivel] [--sensible]] (con --tipo, solo las lecciones y modelos que aplican)
  encargar   --proyecto --titulo --tipo --area [--nivel normal|sencillo] --modelo --instrucciones archivo.md [--instalar] [--repaso código]
             (con --sensible no hace falta --modelo: usa ${MODELO_SENSIBLE})
             (si hay lecciones de Claude al planear, el primer encargar las muestra con el código para --repaso)
  clasificar --encargo [--area] [--nivel normal|sencillo] [--sensible si|no] [--correccion-usuario n]... [--correccion-claude n]...  (no altera su sesión)
  revisar    --encargo
  corregir   --encargo --instrucciones archivo.md [--modelo] [--por gemini|usuario|claude] [--avanza "qué falta"] [--repite "parte de una lección"]... [--error-nuevo]
             (2 por fallos y una 3.ª con --avanza; las que pide el usuario o causó Claude no cuentan)
             (con --por gemini o claude, si hay lecciones vigentes, indica si el error ya estaba anotado con --repite o --error-nuevo)
  continuar  --encargo [--modelo] [--forzar]                     (solo si se interrumpió)
  tomar      --encargo --motivo                                  (Claude, tras las correcciones)
  (solo se usan modelos Neon e Hydrogen; encargar, corregir y continuar aceptan otro con --modelo-autorizado "lo que dijo el usuario")
  aprobar    --encargo --mensaje [--pese-a motivo]
  integrar   --encargo                                           (solo con permiso del usuario)
  descartar  --encargo --motivo
  leccion    [--global | --proyecto --solo-aqui motivo] --tipo error|acierto --texto [--encargo] [--mia planear|revisar|integrar] [--para tipo,area] [--reemplaza "parte de otra"]... [--forzar]
  archivar   (--proyecto | --global) --texto "parte de la lección" --motivo
  resumen    [--proyecto] [--json]
  saludo     --archivo bitacora.json   ({proyecto?, mensaje, enfoque, animacion?, pendientes[{proyecto,texto}], sugerencias[{proyecto,texto}], claude:{plan, windows[]}})
  pendientes --proyecto id [--revisados [--quitar 1,3]]          (acepta "general"; revisa y quita pendientes)
  medir
  panel      [--puerto 4777] [--sin-abrir] [--detener] [--al-iniciar | --quitar-inicio]
  ventanita  [--puerto 4777] [--detener]
  avisos     [--activar | --quitar]
  diagnostico`;
const comandos = { registrar, contexto, encargar, clasificar, revisar, corregir, continuar, tomar, aprobar, integrar, descartar, leccion, archivar, saludo, pendientes, resumen, medir, panel, ventanita, avisos, diagnostico };
try {
  const [c, ...r] = process.argv.slice(2);
  if (!comandos[c]) { console.log(AYUDA); process.exitCode = c && c !== 'ayuda' ? 1 : 0; } else await comandos[c](args(r));
} catch (e) {
  console.error(e instanceof Aviso ? `ERROR: ${e.message}` : e);
  process.exitCode = 1;
}
