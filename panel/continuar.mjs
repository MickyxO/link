// Abre Claude Code en una terminal para retomar el trabajo de un encargo.
// Si se conoce la sesión que lo trabajó, la retoma en una copia (--fork-session) para no pisar
// la sesión original si sigue abierta; si no, abre una sesión nueva en el proyecto.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Busca el archivo de la sesión y lee de él la carpeta donde se trabajó.
export function ubicarSesion(id, dirProyectos = path.join(os.homedir(), '.claude', 'projects')) {
  if (!RE_UUID.test(String(id || '')) || !fs.existsSync(dirProyectos)) return null;
  for (const carpeta of fs.readdirSync(dirProyectos)) {
    const f = path.join(dirProyectos, carpeta, `${id}.jsonl`);
    if (!fs.existsSync(f)) continue;
    const fd = fs.openSync(f, 'r');
    try {
      const buf = Buffer.alloc(256 * 1024);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      for (const linea of buf.subarray(0, n).toString('utf8').split('\n')) {
        try {
          const cwd = JSON.parse(linea)?.cwd;
          if (typeof cwd === 'string' && fs.existsSync(cwd)) return { archivo: f, cwd };
        } catch { /* línea cortada o que no es JSON */ }
      }
    } finally {
      fs.closeSync(fd);
    }
  }
  return null;
}

const compararVersion = (a, b) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
};

// El CLI de Claude Code: primero el del PATH; si no, el que trae la app de escritorio (la versión más nueva).
let cacheClaude = { t: 0, exe: null };
export function ubicarClaude() {
  if (process.env.LINK_CLAUDE !== undefined) {
    return process.env.LINK_CLAUDE && fs.existsSync(process.env.LINK_CLAUDE) ? process.env.LINK_CLAUDE : null;
  }
  if (Date.now() - cacheClaude.t < 60_000) return cacheClaude.exe;
  cacheClaude = { t: Date.now(), exe: buscarClaude() };
  return cacheClaude.exe;
}

function buscarClaude() {
  if (process.env.LINK_CLAUDE && fs.existsSync(process.env.LINK_CLAUDE)) return process.env.LINK_CLAUDE;
  const r = spawnSync('where', ['claude'], { encoding: 'utf8', windowsHide: true });
  const enPath = r.status === 0 ? r.stdout.split(/\r?\n/).find((l) => /\.(exe|cmd)$/i.test(l.trim())) : null;
  if (enPath) return enPath.trim();
  const base = path.join(os.homedir(), 'AppData', 'Local', 'Claude-Data');
  if (!fs.existsSync(base)) return null;
  const candidatos = [];
  for (const perfil of fs.readdirSync(base)) {
    const dir = path.join(base, perfil, 'claude-code');
    if (!fs.existsSync(dir)) continue;
    for (const ver of fs.readdirSync(dir)) {
      if (!/^\d+(\.\d+)*$/.test(ver)) continue;
      for (const sub of fs.readdirSync(path.join(dir, ver))) {
        const exe = path.join(dir, ver, sub, 'claude.exe');
        if (fs.existsSync(exe)) candidatos.push({ ver, exe });
      }
    }
  }
  candidatos.sort((a, b) => compararVersion(b.ver, a.ver));
  return candidatos[0]?.exe || null;
}

// Decide qué abrir, sin ejecutar nada. Se prueba sin lanzar terminales.
export function planContinuar(encargo, rutaProyecto, { ubicar = ubicarSesion } = {}) {
  const sesion = encargo?.sesion?.id ? ubicar(encargo.sesion.id) : null;
  if (sesion) {
    return {
      modo: 'retomar',
      cwd: sesion.cwd,
      args: ['--resume', encargo.sesion.id, '--fork-session'],
      descripcion: 'Retoma en una copia la sesión de Claude que trabajó este job.',
    };
  }
  // Sin «;» ni comillas: Windows Terminal separa comandos con «;».
  const pedido = `/link Retoma el job ${encargo.id}: revisa en qué estado quedó y dime qué falta`;
  return {
    modo: 'nueva',
    cwd: rutaProyecto,
    args: [pedido],
    descripcion: 'No se encontró la sesión original: abre una nueva en el proyecto con el contexto de Link.',
  };
}

export function planRetomar(sesion) {
  const id = sesion?.id || '';
  const cwd = sesion?.carpeta ?? sesion?.cwd ?? null;
  const reciente = Boolean(sesion?.reciente);
  return {
    modo: 'retomar',
    cwd,
    args: reciente ? ['--resume', id, '--fork-session'] : ['--resume', id],
    descripcion: reciente
      ? 'Retoma la sesión en una copia porque tuvo actividad reciente.'
      : 'Retoma la sesión de Claude.',
  };
}

// Con «conLink: false» el texto va tal cual: una consulta general no necesita cargar la skill.
export function planNueva(ruta, tarea = '', { conLink = true } = {}) {
  const limpia = String(tarea || '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/"/g, '”')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\\s]+$/, '')
    // Un guion al inicio se leería como una opción del programa y no como texto.
    .replace(/^[-\s]+/, '');
  const args = limpia ? [limpia.startsWith('/') || !conLink ? limpia : `/link ${limpia}`] : [];
  return {
    modo: 'nueva',
    cwd: ruta,
    args,
    descripcion: limpia
      ? 'Abre una sesión nueva de Claude con la tarea indicada.'
      : 'Abre una sesión nueva de Claude en el proyecto.',
  };
}

export function esScriptCmd(exe) {
  return /\.(cmd|bat)$/i.test(String(exe || '').trim());
}

export function prepararPlanParaExe(exe, plan) {
  if (plan?.modo === 'nueva' && Array.isArray(plan.args) && plan.args.length > 0 && esScriptCmd(exe)) {
    return { plan: { ...plan, args: [] }, tareaOmitida: true };
  }
  return { plan, tareaOmitida: false };
}

export function argumentosWt(exe, plan) {
  const escapar = (t) => String(t).replace(/;/g, '\\;');
  return ['-d', escapar(plan.cwd), escapar(exe), ...(plan.args || []).map(escapar)];
}

export function comandoVisible(exe, plan) {
  const q = (t) => (/[\s"]/.test(t) ? `"${t.replace(/"/g, '\\"')}"` : t);
  return `cd ${q(plan.cwd)}; ${q(exe || 'claude')} ${plan.args.map(q).join(' ')}`;
}

const ENV_CLAUDE_PERMITIDAS = new Set(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_GIT_BASH_PATH']);

export function entornoTerminal(env = process.env) {
  const limpio = {};
  for (const [k, v] of Object.entries(env || {})) {
    const u = k.toUpperCase();
    if ((u === 'CLAUDECODE' || u.startsWith('CLAUDE_')) && !ENV_CLAUDE_PERMITIDAS.has(u)) continue;
    limpio[k] = v;
  }
  return limpio;
}

export function lanzarTerminal(exe, plan) {
  const { plan: planSeguro } = prepararPlanParaExe(exe, plan);
  const wt = spawnSync('where', ['wt'], { encoding: 'utf8', windowsHide: true });
  const opciones = { detached: true, stdio: 'ignore', windowsHide: false, env: entornoTerminal() };
  if (wt.status === 0) {
    const hijo = spawn('wt.exe', argumentosWt(exe, planSeguro), opciones);
    hijo.unref();
    return 'Windows Terminal';
  }
  // Sin Windows Terminal: una ventana de consola normal, sin pasar por el intérprete de cmd.
  const hijo = spawn(exe, planSeguro.args, { ...opciones, cwd: planSeguro.cwd, shell: false });
  hijo.unref();
  return 'consola';
}
