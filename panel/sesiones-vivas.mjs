// Lee las sesiones interactivas vivas de Claude Code (~/.claude/sessions/<pid>.json).
// Ignora archivos dañados o de procesos muertos y nunca lee archivos .key.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const RE_ARCHIVO_SESION = /^\d+\.json$/;

export function rutaSesionesVivas() {
  return process.env.LINK_SESIONES_DIR || path.join(os.homedir(), '.claude', 'sessions');
}

export function procesoVivo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function msDeActualizacion(valor) {
  if (typeof valor === 'number' && Number.isFinite(valor)) return valor;
  if (typeof valor === 'string' && valor.trim()) {
    const num = Number(valor);
    if (Number.isFinite(num)) return num;
    const ms = Date.parse(valor);
    if (!Number.isNaN(ms)) return ms;
  }
  return 0;
}

function nombreDeSesion(datos) {
  if (typeof datos.name === 'string' && datos.name.trim()) return datos.name.trim();
  if (typeof datos.cwd === 'string' && datos.cwd.trim()) {
    const base = path.basename(datos.cwd.trim());
    if (base) return base;
  }
  return typeof datos.sessionId === 'string' ? datos.sessionId.slice(0, 8) : '';
}

export function leerSesionesVivas({ dir = rutaSesionesVivas(), estaVivo = procesoVivo } = {}) {
  if (!dir || !fs.existsSync(dir)) return [];

  let entradas;
  try {
    entradas = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const porId = new Map();

  for (const entrada of entradas) {
    // Solo archivos <pid>.json; nunca se abren ni leen archivos .key u otros.
    if (!entrada.isFile() || !RE_ARCHIVO_SESION.test(entrada.name)) continue;

    let datos;
    try {
      const crudo = fs.readFileSync(path.join(dir, entrada.name), 'utf8').replace(/^\uFEFF/, '');
      datos = JSON.parse(crudo);
    } catch {
      continue;
    }

    if (!datos || typeof datos !== 'object' || Array.isArray(datos)) continue;
    if (datos.kind !== 'interactive' || datos.entrypoint !== 'cli') continue;

    const pid = datos.pid;
    if (!Number.isInteger(pid) || pid <= 0 || !estaVivo(pid)) continue;

    const sessionId = typeof datos.sessionId === 'string' ? datos.sessionId.trim() : '';
    if (!sessionId) continue;

    const actualizadoMs = msDeActualizacion(datos.statusUpdatedAt);
    const iniciadoMs = msDeActualizacion(datos.startedAt);
    const sesion = {
      pid,
      sessionId,
      cwd: typeof datos.cwd === 'string' ? datos.cwd : '',
      name: typeof datos.name === 'string' ? datos.name.trim() : '',
      nombre: nombreDeSesion(datos),
      kind: 'interactive',
      entrypoint: 'cli',
      status: typeof datos.status === 'string' ? datos.status : '',
      waitingFor: typeof datos.waitingFor === 'string' ? datos.waitingFor : null,
      startedAt: datos.startedAt ?? null,
      iniciadoMs,
      statusUpdatedAt: datos.statusUpdatedAt ?? null,
      actualizadoMs,
    };

    const clave = sessionId.toLowerCase();
    const previa = porId.get(clave);
    if (!previa || sesion.actualizadoMs >= previa.actualizadoMs) {
      porId.set(clave, sesion);
    }
  }

  return [...porId.values()].sort(
    (a, b) => b.actualizadoMs - a.actualizadoMs || a.sessionId.localeCompare(b.sessionId),
  );
}

export function buscarSesionViva(sessionId, opciones = {}) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) return null;
  const objetivo = sessionId.trim().toLowerCase();
  const sesiones = leerSesionesVivas(opciones);
  return sesiones.find((s) => s.sessionId.toLowerCase() === objetivo) || null;
}
