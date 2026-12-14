#!/usr/bin/env node
// Motor de Link: encarga trabajo a Antigravity (agy) en una copia aislada, lo revisa y lleva el registro.
// Sin dependencias. Uso: node link.mjs <comando> [--opcion valor]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CASA = process.env.LINK_HOME || path.join(os.homedir(), 'Link');
const AGY = process.env.LINK_AGY || path.join(os.homedir(), '.gemini', 'bin', 'agy.exe');
const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'SKILL.md');
const MAX_CORRECCIONES = 2;
const MAX_CONTINUACIONES = 2;
const MIN_SIN_ACTIVIDAD = Number(process.env.LINK_MIN_INACTIVO || 10);
const LECTURA_GIT = ['git status', 'git diff', 'git log'];
// Publicar o alterar el historial solo ocurre después de que Claude apruebe, nunca desde Gemini.
const PROHIBIDOS = ['git push', 'git commit', 'git merge', 'git rebase', 'git reset', 'git checkout', 'git switch', 'git branch', 'git tag', 'git remote', 'git stash', 'git clean', 'gh', 'glab', 'npm publish'];

class Aviso extends Error {}
const fallar = (m) => { throw new Aviso(m); };
const ahora = () => new Date().toISOString();
const leerJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) : d);
const guardarJson = (f, o) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(o, null, 2));
  fs.renameSync(f + '.tmp', f);
};
const miles = (n) => Math.round(n || 0).toLocaleString('es-MX');
const registrarEvento = (e) => {
  fs.mkdirSync(CASA, { recursive: true });
  fs.appendFileSync(path.join(CASA, 'registro.jsonl'), JSON.stringify({ fecha: ahora(), ...e }) + '\n');
};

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

function git(cwd, a, { tolerar = false, crudo = false } = {}) {
  const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  if (r.error) fallar(`No se pudo ejecutar git: ${r.error.message}`);
  if (r.status !== 0 && !tolerar) fallar(`git ${a.join(' ')} falló:\n${r.stderr || r.stdout}`);
  if (crudo) return r;
  return r.stdout.replace(/\r?\n$/, '');
}

// ---------- proyectos ----------
const dirProyecto = (id) => path.join(CASA, 'proyectos', id);
const idsProyectos = () => {
  const d = path.join(CASA, 'proyectos');
  return fs.existsSync(d) ? fs.readdirSync(d).filter((x) => fs.existsSync(path.join(d, x, 'proyecto.json'))) : [];
};
function proyecto(id) {
  if (!/^[a-z0-9-]+$/.test(id)) fallar('El id de proyecto solo lleva minúsculas, números y guiones.');
  return leerJson(path.join(dirProyecto(id), 'proyecto.json')) || fallar(`"${id}" no está registrado. Registrados: ${idsProyectos().join(', ') || 'ninguno'}`);
}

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
  return { d, e, p: proyecto(m[1]), guardar: () => guardarJson(path.join(d, 'encargo.json'), e) };
}
const encargosDe = (id) => {
  const d = path.join(dirProyecto(id), 'encargos');
  return fs.existsSync(d) ? fs.readdirSync(d).sort().map((x) => leerJson(path.join(d, x, 'encargo.json'))).filter(Boolean) : [];
};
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
function medir(comando, copia) {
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
    todo[clave] = Object.fromEntries(p.verificaciones.map((v) => [v.nombre, medir(v.comando, e.copia)]));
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

async function trabajar(x, clase, modelo, mensaje) {
  const { e, p, d, guardar } = x;
  let r;
  for (let i = 0; ; i++) {
    console.log(`Antigravity trabajando: ${modelo} (${i ? 'continuación' : clase})`);
    e.estado = 'trabajando'; guardar();
    r = await lanzarAgy({ e, p, d, modelo, mensaje });
    r.clase = i ? 'continuacion' : clase;
    e.ejecuciones.push(r);
    registrarEvento({ evento: 'ejecucion', proyecto: p.id, encargo: e.id, tipo: e.tipo, clase: r.clase, modelo, uso: r.uso, segundos: r.segundos, ok: r.ok });
    guardar();
    // Un permiso denegado corta el turno de agy a medias: se le pide seguir, sin gastar una corrección.
    if (!(r.ok && r.denegados.length && !r.respuesta.trim()) || i >= MAX_CONTINUACIONES) break;
    mensaje = 'Una acción fue denegada: no está autorizada en este encargo. No la repitas ni la rodees. Continúa lo que falte con tus herramientas de archivos y solo los comandos autorizados, y termina con el informe final.';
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
  return `\n\n---\n## Reglas de Link\n- Trabaja solo dentro de la carpeta actual. Es una copia aislada del proyecto.\n- Comandos autorizados, escritos exactamente así y desde la raíz:\n${[...p.verificaciones.map((v) => v.comando), ...p.permitidos, ...LECTURA_GIT].map((c) => `  - \`${c}\``).join('\n')}\n- Cualquier otro comando será denegado y cortará tu turno. Para leer, buscar y editar usa tus herramientas de archivos, no la terminal.\n- No hagas commit, push, merge, publicaciones ni despliegues: eso ocurre solo después de la revisión. No instales dependencias y no toques \`.link/\`.\n- Puedes leer los archivos de configuración y secretos del proyecto original (${p.ruta}) si lo necesitas, pero no copies sus valores al código, a las pruebas ni al informe.\n- No debilites ni borres pruebas para que pasen.\n- Si algo del encargo contradice el código, dilo en el informe en vez de inventar.\n- Termina con un informe breve: archivos cambiados, qué ejecutaste y su resultado real, y lo que quedó pendiente.\n`;
}

function dejarInstrucciones(x, archivo, nombre) {
  const texto = fs.readFileSync(path.resolve(archivo), 'utf8').trim();
  if (texto.length < 80) fallar('Las instrucciones son demasiado cortas para un encargo.');
  const completo = texto + reglasComunes(x.p);
  fs.writeFileSync(path.join(x.d, nombre), completo);
  fs.mkdirSync(path.join(x.e.copia, '.link'), { recursive: true });
  fs.writeFileSync(path.join(x.e.copia, '.link', nombre), completo);
}

async function encargar(o) {
  const p = proyecto(pedir(o, 'proyecto'));
  const instrucciones = pedir(o, 'instrucciones');
  if (!fs.existsSync(instrucciones)) fallar(`No existe ${instrucciones}`);
  const ramaDestino = git(p.ruta, ['branch', '--show-current']) || fallar('El proyecto no está en ninguna rama.');
  const d0 = path.join(dirProyecto(p.id), 'encargos');
  fs.mkdirSync(d0, { recursive: true });
  const num = Math.max(0, ...fs.readdirSync(d0).map((x) => Number(/(\d+)$/.exec(x)?.[1] || 0))) + 1;
  const id = `${p.id}-${String(num).padStart(3, '0')}`;
  const e = {
    id, proyecto: p.id, titulo: pedir(o, 'titulo'), tipo: pedir(o, 'tipo'), modeloInicial: pedir(o, 'modelo'), creado: ahora(),
    base: git(p.ruta, ['rev-parse', 'HEAD']), ramaDestino, rama: `link/${id}`, copia: path.join(CASA, 'trabajo', id),
    estado: 'preparando', correcciones: 0, ejecuciones: [], revisiones: [],
  };
  const d = path.join(d0, id);
  fs.mkdirSync(d);
  const x = { d, e, p, guardar: () => guardarJson(path.join(d, 'encargo.json'), e) };
  x.guardar();
  console.log(`Encargo ${id}: ${e.titulo}\nCopia aislada: ${e.copia} (rama ${e.rama}, desde ${ramaDestino} ${e.base.slice(0, 7)})`);
  const sueltos = git(p.ruta, ['status', '--porcelain']);
  if (sueltos) console.log(`AVISO: la carpeta principal tiene cambios sin commit que Antigravity NO verá:\n${sueltos}`);
  try {
    crearCopia(p, e, o.instalar === true);
    e.lineaBase = lineaBase(p, e);
    dejarInstrucciones(x, instrucciones, 'encargo.md');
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

async function corregir(o) {
  const x = ubicar(pedir(o, 'encargo'));
  const { e } = x;
  exigirEstado(e, 'revisado');
  if (e.correcciones >= MAX_CORRECCIONES) fallar(`Ya se usaron las ${MAX_CORRECCIONES} correcciones. Ahora le toca a Claude: tomar --encargo ${e.id} --motivo "..."`);
  const archivo = pedir(o, 'instrucciones');
  const n = e.correcciones + 1;
  dejarInstrucciones(x, archivo, `correccion-${n}.md`);
  e.correcciones = n;
  e.revisiones.at(-1).veredicto = 'rechazado';
  const modelo = typeof o.modelo === 'string' ? o.modelo : e.ejecuciones.at(-1).modelo;
  registrarEvento({ evento: 'rechazado', proyecto: e.proyecto, encargo: e.id, tipo: e.tipo, modelo: e.ejecuciones.at(-1).modelo, correccion: n });
  await trabajar(x, `correccion-${n}`, modelo, `La revisión rechazó el trabajo. Lee .link/correccion-${n}.md y aplica todas las correcciones sobre lo que ya hay. El encargo original sigue en .link/encargo.md.`);
}

async function continuar(o) {
  const x = ubicar(pedir(o, 'encargo'));
  const { e } = x;
  // "trabajando" sin proceso vivo: la sesión anterior se cerró a medias.
  exigirEstado(e, 'interrumpido', ...(o.forzar ? ['trabajando'] : []));
  const modelo = typeof o.modelo === 'string' ? o.modelo : e.ejecuciones.at(-1)?.modelo || e.modeloInicial;
  const f = e.correcciones ? `.link/correccion-${e.correcciones}.md` : '.link/encargo.md';
  await trabajar(x, 'continuacion', modelo, `El trabajo quedó interrumpido. Lee ${f}, revisa qué ya está hecho en los archivos y completa lo que falte. Termina con el informe final.`);
}

// ---------- revisión ----------
const CLAVES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'clave privada'],
  [/\bAIza[0-9A-Za-z_-]{35}/, 'clave de Google'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, 'clave de AWS'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}|\bgithub_pat_[A-Za-z0-9_]{40,}/, 'token de GitHub'],
  [/\bglpat-[A-Za-z0-9_-]{20,}/, 'token de GitLab'],
  [/\bsk-[A-Za-z0-9_-]{20,}/, 'clave de API'],
  [/\b[sr]k_live_[A-Za-z0-9]{16,}/, 'clave de Stripe'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'JWT'],
  [/\b[a-z][a-z0-9+]*:\/\/[^\s:/@'"`$]+:[^\s@'"`$<{]{4,}@/i, 'URL con contraseña'],
  [/(?:password|passwd|secret|api_?key|token|contrase(?:ñ|n)a|clave)["']?\s*[:=]\s*["'][^"'\s$<{]{8,}["']/i, 'posible clave escrita en el código'],
];
const ARCHIVO_SENSIBLE = /(^|\/)(\.env(\.(?!example|sample)[^/]*)?|.*\.(pem|key|pfx|p12)|credentials\.json|id_rsa)$/i;

function buscarClaves(diff, archivos) {
  const h = archivos.filter((a) => ARCHIVO_SENSIBLE.test(a)).map((a) => `${a}: archivo sensible`);
  let archivo = '', n = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) { archivo = l.slice(4).replace(/^b\//, '').trim(); continue; }
    const m = /^@@ -\S+ \+(\d+)/.exec(l);
    if (m) { n = Number(m[1]); continue; }
    if (l.startsWith('+')) {
      // No se imprime el valor: este texto acaba en registros.
      for (const [re, q] of CLAVES) if (re.test(l)) { h.push(`${archivo}:${n}: ${q}`); break; }
      n++;
    } else if (l.startsWith(' ')) n++;
  }
  return h;
}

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
  console.log(`\nBloqueos automáticos: ${bloqueos.join('; ') || 'ninguno'}\nDiff completo: ${path.join(d, 'cambios.diff')}\nFalta leer el diff contra los criterios del encargo. Correcciones usadas: ${e.correcciones}/${MAX_CORRECCIONES}`);
}

function tomar(o) {
  const { e, guardar } = ubicar(pedir(o, 'encargo'));
  exigirEstado(e, 'revisado');
  if (e.correcciones < MAX_CORRECCIONES) fallar(`Gemini todavía tiene ${MAX_CORRECCIONES - e.correcciones} corrección(es). Claude solo entra cuando se agotan.`);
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
  if (o['pese-a']) r.peseA = o['pese-a'];
  Object.assign(e, { estado: 'aprobado', commit: git(e.copia, ['rev-parse', 'HEAD']), cerrado: ahora(), resueltoPor: e.resueltoPor || 'gemini' });
  guardar();
  registrarEvento({ evento: 'aprobado', proyecto: p.id, encargo: e.id, tipo: e.tipo, modelo: e.modeloInicial, correcciones: e.correcciones, resueltoPor: e.resueltoPor });
  actualizarModelos();
  console.log(`Aprobado en ${e.rama} (${e.commit.slice(0, 7)}). "${e.ramaDestino}" sigue intacta.\nCuando el usuario lo autorice: integrar --encargo ${e.id}`);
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
  Object.assign(e, { estado: 'descartado', motivo, cerrado: ahora() });
  guardar();
  registrarEvento({ evento: 'descartado', proyecto: p.id, encargo: e.id, motivo });
  actualizarModelos();
  console.log(`Descartado. El diff quedó en ${path.join(d, 'cambios.diff')}`);
}

// ---------- aprendizaje ----------
function leccion(o) {
  const texto = pedir(o, 'texto').replace(/\s+/g, ' ');
  const tipo = ['error', 'acierto'].includes(o.tipo) ? o.tipo : fallar('--tipo debe ser error o acierto');
  const f = o.global ? path.join(CASA, 'lecciones.md') : path.join(dirProyecto(proyecto(pedir(o, 'proyecto')).id), 'lecciones.md');
  const previo = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '# Lecciones\n\n';
  if (previo.includes(texto)) return console.log('Esa lección ya estaba anotada.');
  const origen = typeof o.encargo === 'string' ? `, ${o.encargo}` : '';
  fs.writeFileSync(f, `${previo.trimEnd()}\n\n- [${tipo}] ${texto} (${ahora().slice(0, 10)}${origen})\n`.replace(/(\n- .*)\n\n- /g, '$1\n- '));
  registrarEvento({ evento: 'leccion', proyecto: o.global ? null : o.proyecto, tipo, texto });
  const n = fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.startsWith('- ')).length;
  console.log(`Anotada en ${f} (${n} en total).${n > 30 ? ' Son muchas: fusiona o depura las repetidas.' : ''}`);
}

function estadisticas() {
  const t = {};
  for (const e of idsProyectos().flatMap(encargosDe)) {
    if (!['aprobado', 'integrado'].includes(e.estado)) continue;
    const s = (t[`${e.tipo}|${e.modeloInicial}`] ||= { tipo: e.tipo, modelo: e.modeloInicial, n: 0, primera: 0, correcciones: 0, claude: 0, salida: 0, entrada: 0, segundos: 0 });
    s.n++;
    if (e.resueltoPor === 'claude') s.claude++;
    else if (!e.correcciones) s.primera++;
    s.correcciones += e.correcciones;
    for (const r of e.ejecuciones) { s.salida += r.uso?.output_tokens || 0; s.entrada += r.uso?.input_tokens || 0; s.segundos += r.segundos; }
  }
  return Object.values(t).sort((a, b) => a.tipo.localeCompare(b.tipo) || b.primera / b.n - a.primera / a.n);
}

function actualizarModelos() {
  const f = path.join(CASA, 'modelos.md');
  const s = estadisticas();
  const tabla = ['| Tipo | Modelo inicial | Encargos | A la primera | Correcciones | Terminó Claude | Entrada/encargo | Salida/encargo | Seg/encargo |', '|---|---|---|---|---|---|---|---|---|',
    ...s.map((x) => `| ${x.tipo} | ${x.modelo} | ${x.n} | ${x.primera} | ${x.correcciones} | ${x.claude} | ${miles(x.entrada / x.n)} | ${miles(x.salida / x.n)} | ${Math.round(x.segundos / x.n)} |`)].join('\n');
  const bloque = `<!-- medido:inicio -->\n${tabla}\n<!-- medido:fin -->`;
  const t = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '# Qué modelo funciona mejor para qué\n\nLa tabla se genera sola con los encargos cerrados. Con menos de 5 por fila es solo una pista.\n\n<!-- medido:inicio --><!-- medido:fin -->\n\n## Observaciones\n\n';
  fs.mkdirSync(CASA, { recursive: true });
  fs.writeFileSync(f, t.replace(/<!-- medido:inicio -->[\s\S]*?<!-- medido:fin -->/, () => bloque));
}

function contexto(o) {
  const p = proyecto(pedir(o, 'proyecto'));
  const d = dirProyecto(p.id);
  actualizarModelos();
  const mostrar = (t, f) => console.log(`\n##### ${t} (${f})\n${fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : '(vacío)'}`);
  console.log(`Proyecto: ${p.nombre} | ${p.ruta} | rama ${git(p.ruta, ['branch', '--show-current'])}`);
  console.log(`Verificaciones: ${p.verificaciones.map((v) => `${v.nombre}=${v.comando}`).join(' ; ') || 'ninguna'}`);
  const abiertos = encargosDe(p.id).filter((e) => !['integrado', 'descartado', 'fallo-preparacion'].includes(e.estado));
  console.log(`Encargos abiertos: ${abiertos.map((e) => `${e.id} [${e.estado}] ${e.titulo}`).join(' ; ') || 'ninguno'}`);
  mostrar('Lecciones globales', path.join(CASA, 'lecciones.md'));
  mostrar('Contexto', path.join(d, 'contexto.md'));
  mostrar('Lecciones del proyecto', path.join(d, 'lecciones.md'));
  mostrar('Decisiones', path.join(d, 'decisiones.md'));
  mostrar('Modelos', path.join(CASA, 'modelos.md'));
}

// ---------- consumo ----------
// Claude Code borra sus historiales viejos, así que lo ya medido se conserva aunque el archivo desaparezca.
function usoClaude() {
  const raiz = path.join(os.homedir(), '.claude', 'projects');
  const f = path.join(CASA, 'uso-claude.json');
  const guardado = leerJson(f, {});
  const archivos = fs.existsSync(raiz) ? fs.readdirSync(raiz, { recursive: true }).filter((x) => x.endsWith('.jsonl')).sort() : [];
  const dueno = new Map();
  for (const a of archivos) {
    const mensajes = new Map();
    let texto; try { texto = fs.readFileSync(path.join(raiz, a), 'utf8'); } catch { continue; }
    for (const l of texto.split('\n')) {
      if (!l.includes('"usage"')) continue;
      let j; try { j = JSON.parse(l); } catch { continue; }
      const m = j.message;
      if (!m?.usage || !m.id || m.model === '<synthetic>') continue;
      if (dueno.has(m.id) && dueno.get(m.id) !== a) continue;
      dueno.set(m.id, a);
      mensajes.set(m.id, { cwd: j.cwd || '', modelo: m.model, u: m.usage });
    }
    const t = {};
    for (const { cwd, modelo, u } of mensajes.values()) {
      const s = (t[`${cwd}|${modelo}`] ||= [0, 0, 0, 0]);
      [u.input_tokens, u.output_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens].forEach((v, i) => { s[i] += v || 0; });
    }
    guardado[a] = t;
  }
  guardarJson(f, guardado);
  const ps = idsProyectos().map(proyecto);
  const dentro = (c, r) => { const x = path.relative(r.toLowerCase(), c.toLowerCase()); return x === '' || (!x.startsWith('..') && !path.isAbsolute(x)); };
  const res = {};
  for (const t of Object.values(guardado)) for (const [k, v] of Object.entries(t)) {
    const i = k.lastIndexOf('|');
    const cwd = k.slice(0, i);
    const p = cwd && ps.find((y) => dentro(cwd, y.ruta) || dentro(cwd, path.join(CASA, 'trabajo')) && path.relative(path.join(CASA, 'trabajo'), cwd).startsWith(`${y.id}-`));
    const s = (res[`${p ? p.id : '(no registrados)'}|${k.slice(i + 1)}`] ||= [0, 0, 0, 0]);
    v.forEach((n, q) => { s[q] += n; });
  }
  return res;
}

function consumo() {
  const t = usoClaude();
  for (const id of idsProyectos()) for (const e of encargosDe(id)) for (const r of e.ejecuciones) {
    if (!r.uso) continue;
    const nombre = r.modelo.includes('orchestrator') ? `${r.modelo} (mixto)` : r.modelo;
    const s = (t[`${id}|${nombre}`] ||= [0, 0, 0, 0]);
    s[0] += r.uso.input_tokens; s[1] += r.uso.output_tokens; s[2] += r.uso.cache_read_tokens;
  }
  return Object.entries(t).map(([k, v]) => { const i = k.indexOf('|'); return { proyecto: k.slice(0, i), modelo: k.slice(i + 1), entrada: v[0], salida: v[1], cacheLeida: v[2], cacheEscrita: v[3] }; })
    .sort((a, b) => a.proyecto.localeCompare(b.proyecto) || b.salida - a.salida);
}

function resumen(o) {
  const ids = typeof o.proyecto === 'string' ? [proyecto(o.proyecto).id] : idsProyectos();
  const c = consumo().filter((x) => ids.includes(x.proyecto) || (!o.proyecto && x.proyecto.startsWith('(')));
  const es = ids.flatMap(encargosDe);
  if (o.json) return console.log(JSON.stringify({ consumo: c, encargos: es.map(({ ejecuciones, revisiones, ...e }) => e), modelos: estadisticas() }, null, 2));
  console.log('Tokens (Claude: solo lo que seguía en disco al medir)\n\n| Proyecto | Modelo | Entrada | Salida | Caché leída | Caché escrita |\n|---|---|---|---|---|---|');
  c.forEach((x) => console.log(`| ${x.proyecto} | ${x.modelo} | ${miles(x.entrada)} | ${miles(x.salida)} | ${miles(x.cacheLeida)} | ${miles(x.cacheEscrita)} |`));
  console.log('\n| Encargo | Título | Tipo | Modelo | Estado | Correcciones | Resolvió |\n|---|---|---|---|---|---|---|');
  es.forEach((e) => console.log(`| ${e.id} | ${e.titulo} | ${e.tipo} | ${e.modeloInicial} | ${e.estado} | ${e.correcciones} | ${e.resueltoPor || '-'} |`));
  const q = spawnSync(AGY, ['usage'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000, windowsHide: true });
  console.log(`\nCuota de Antigravity:\n${q.status === 0 ? q.stdout.trim() : 'no disponible'}`);
}

function diagnostico() {
  const v = (c, a) => { const r = spawnSync(c, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, windowsHide: true }); return r.status === 0 ? r.stdout.trim() : `FALLA: ${r.error?.message || r.stderr}`; };
  console.log(`Node ${process.version}\n${v('git', ['--version'])}\nagy ${v(AGY, ['--version'])}\nDatos: ${CASA}\nProyectos: ${idsProyectos().join(', ') || 'ninguno'}\n\nModelos:\n${v(AGY, ['models'])}`);
}

const AYUDA = `Comandos de Link
  registrar  --id --ruta [--nombre] [--verificar nombre=comando]... [--enlazar node_modules]... [--instalar comando]... [--permitir comando]...
  contexto   --proyecto
  encargar   --proyecto --titulo --tipo --modelo --instrucciones archivo.md [--instalar]
  revisar    --encargo
  corregir   --encargo --instrucciones archivo.md [--modelo]     (máximo ${MAX_CORRECCIONES})
  continuar  --encargo [--modelo] [--forzar]                     (solo si se interrumpió)
  tomar      --encargo --motivo                                  (Claude, tras ${MAX_CORRECCIONES} correcciones)
  aprobar    --encargo --mensaje [--pese-a motivo]
  integrar   --encargo                                           (solo con permiso del usuario)
  descartar  --encargo --motivo
  leccion    (--proyecto | --global) --tipo error|acierto --texto [--encargo]
  resumen    [--proyecto] [--json]
  diagnostico`;
const comandos = { registrar, contexto, encargar, revisar, corregir, continuar, tomar, aprobar, integrar, descartar, leccion, resumen, diagnostico };
try {
  const [c, ...r] = process.argv.slice(2);
  if (!comandos[c]) { console.log(AYUDA); process.exitCode = c && c !== 'ayuda' ? 1 : 0; } else await comandos[c](args(r));
} catch (e) {
  console.error(e instanceof Aviso ? `ERROR: ${e.message}` : e);
  process.exitCode = 1;
}
