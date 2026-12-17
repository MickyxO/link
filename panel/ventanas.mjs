// Mapa en caché de pid de sesión -> ventana raíz de Windows (HWND decimal).
// Responde siempre al instante con lo guardado y actualiza en segundo plano.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { rutaCasa } from '../scripts/datos.mjs';
import { encontrarExeExistente, entornoVentanita } from './ventanita.mjs';

const MIN_INTERVALO_MS = 2000;
const TIMEOUT_PREGUNTA_MS = 5000;

export function consultarVentanas(pids, { casa = rutaCasa(), timeoutMs = TIMEOUT_PREGUNTA_MS } = {}) {
  if (process.platform !== 'win32') return Promise.resolve({});
  const lista = (Array.isArray(pids) ? pids : []).filter((p) => Number.isInteger(p) && p > 0);
  if (lista.length === 0) return Promise.resolve({});

  const exe = encontrarExeExistente(casa);
  if (!exe || !fs.existsSync(exe)) return Promise.resolve({});

  return new Promise((resolve, reject) => {
    const salida = path.join(os.tmpdir(), `link-ventanas-${process.pid}-${crypto.randomUUID()}.json`);
    let terminado = false;
    let timer = null;
    let hijo = null;

    const concluir = (err, resultado) => {
      if (terminado) return;
      terminado = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      try { fs.rmSync(salida, { force: true }); } catch { /* ignorar */ }
      if (err) reject(err);
      else resolve(resultado);
    };

    try {
      hijo = spawn(exe, ['--ventanas', lista.join(','), '--salida', salida], {
        stdio: 'ignore',
        windowsHide: true,
        env: entornoVentanita(),
      });
    } catch (err) {
      return concluir(err);
    }

    timer = setTimeout(() => {
      try { hijo.kill(); } catch { /* ignorar */ }
      concluir(new Error('tiempo-agotado'));
    }, timeoutMs);
    timer.unref?.();

    hijo.on('error', (err) => concluir(err));

    hijo.on('close', (codigo) => {
      if (codigo !== 0 || !fs.existsSync(salida)) {
        return concluir(new Error('sin-salida'));
      }
      try {
        const datos = JSON.parse(fs.readFileSync(salida, 'utf8').replace(/^\uFEFF/, ''));
        if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
          return concluir(new Error('salida-invalida'));
        }
        concluir(null, datos);
      } catch (err) {
        concluir(err);
      }
    });
  });
}

export function crearMapaVentanas({
  preguntar = consultarVentanas,
  ahora = () => Date.now(),
  vigenciaMs = 15000,
} = {}) {
  const cache = new Map();
  const actualizadoEn = new Map();
  let vigentes = new Set();
  let consultando = false;
  let ultimaConsultaMs = null;

  function ventanaDe(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return null;
    return cache.has(pid) ? cache.get(pid) : null;
  }

  function actualizar(pids) {
    const lista = [...new Set(
      (Array.isArray(pids) ? pids : []).filter((p) => Number.isInteger(p) && p > 0),
    )];
    vigentes = new Set(lista);

    for (const p of [...cache.keys()]) {
      if (!vigentes.has(p)) {
        cache.delete(p);
        actualizadoEn.delete(p);
      }
    }
    for (const p of [...actualizadoEn.keys()]) {
      if (!vigentes.has(p)) actualizadoEn.delete(p);
    }

    if (lista.length === 0) return;

    const t = ahora();
    const hayDesconocido = lista.some((p) => !cache.has(p));
    const hayVencido = lista.some((p) => {
      const ts = actualizadoEn.get(p);
      return ts === undefined || (t - ts) >= vigenciaMs;
    });
    if (!hayDesconocido && !hayVencido) return;
    if (consultando) return;
    if (ultimaConsultaMs !== null && (t - ultimaConsultaMs) < MIN_INTERVALO_MS) return;

    consultando = true;
    ultimaConsultaMs = t;

    let promesa;
    try {
      promesa = Promise.resolve(preguntar(lista));
    } catch {
      consultando = false;
      return;
    }

    promesa
      .then((res) => {
        if (!res || typeof res !== 'object' || Array.isArray(res)) return;
        const finMs = ahora();
        for (const p of lista) {
          if (!vigentes.has(p)) continue;
          const clave = String(p);
          if (!Object.hasOwn(res, clave)) continue;
          const val = res[clave];
          if (typeof val === 'string' && /^\d+$/.test(val)) {
            cache.set(p, val);
            actualizadoEn.set(p, finMs);
          } else if (val === null) {
            cache.set(p, null);
            actualizadoEn.set(p, finMs);
          }
        }
      })
      .catch(() => { /* conserva lo anterior */ })
      .finally(() => {
        consultando = false;
      });
  }

  return { ventanaDe, actualizar };
}
