// Consulta y lectura de límites de Claude Code (`claude -p /usage`) sin gastar tokens del modelo.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { rutaCasa } from '../scripts/datos.mjs';
import { entornoTerminal, esScriptCmd } from './continuar.mjs';

const MESES_EN = Object.freeze({
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
});

const RE_FECHA_HORA = /^(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\.?\s+(\d{1,2})(?:(?:,\s*|\s+)(\d{4}))?(?:,\s*|\s+at\s+|\s+)(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i;
const RE_SOLO_HORA = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i;

const MAX_SALIDA_BYTES = 2 * 1024 * 1024;
const LIMITE_MS = 30_000;

function partesEnZona(ms, tz) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const out = {};
  for (const p of fmt.formatToParts(new Date(ms))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return out;
}

function zonaAUtcMs({ year, month, day, hour, minute }, tz) {
  const objetivoUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const check = new Date(objetivoUtc);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  let guess = objetivoUtc;
  for (let i = 0; i < 3; i++) {
    const p = partesEnZona(guess, tz);
    const enZonaComoUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second || 0, 0);
    const diff = objetivoUtc - enZonaComoUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

function hora24(h, ampm) {
  if (!Number.isInteger(h) || h < 1 || h > 12) return null;
  const ap = String(ampm || '').toLowerCase();
  if (ap === 'am') return h === 12 ? 0 : h;
  if (ap === 'pm') return h === 12 ? 12 : h + 12;
  return null;
}

function parsearReinicio(resto, ahoraMs) {
  const mReset = /\bresets\s+(.+?)(?:\s*·|$)/i.exec(resto);
  if (!mReset) return null;
  const crudo = mReset[1].trim();
  const mTz = /\(([^)]+)\)\s*$/.exec(crudo);
  const tz = mTz ? mTz[1].trim() : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const fechaTxt = (mTz ? crudo.slice(0, mTz.index) : crudo).trim();
  if (!tz || !fechaTxt) return null;

  let ahoraPartes;
  try {
    ahoraPartes = partesEnZona(ahoraMs, tz);
  } catch {
    return null;
  }

  const mFecha = RE_FECHA_HORA.exec(fechaTxt);
  if (mFecha) {
    const month = MESES_EN[mFecha[1].toLowerCase()];
    const day = Number(mFecha[2]);
    const yearExplicito = mFecha[3] ? Number(mFecha[3]) : null;
    const hour = hora24(Number(mFecha[4]), mFecha[6]);
    const minute = mFecha[5] !== undefined ? Number(mFecha[5]) : 0;
    if (!month || !Number.isInteger(day) || day < 1 || day > 31 || hour === null || minute < 0 || minute > 59) {
      return null;
    }

    if (yearExplicito !== null) {
      const ms = zonaAUtcMs({ year: yearExplicito, month, day, hour, minute }, tz);
      return ms === null ? null : new Date(ms).toISOString();
    }

    // Sin año: elige el año que deja la fecha en el futuro más cercano (hasta +4 para 29 de feb).
    for (let delta = 0; delta <= 4; delta++) {
      const ms = zonaAUtcMs({ year: ahoraPartes.year + delta, month, day, hour, minute }, tz);
      if (ms !== null && ms >= ahoraMs) {
        return new Date(ms).toISOString();
      }
    }
    return null;
  }

  const mHora = RE_SOLO_HORA.exec(fechaTxt);
  if (mHora) {
    const hour = hora24(Number(mHora[1]), mHora[3]);
    const minute = mHora[2] !== undefined ? Number(mHora[2]) : 0;
    if (hour === null || minute < 0 || minute > 59) return null;

    // Próxima vez que ocurra esa hora en la zona indicada.
    for (let deltaDia = 0; deltaDia <= 2; deltaDia++) {
      const cal = new Date(Date.UTC(ahoraPartes.year, ahoraPartes.month - 1, ahoraPartes.day + deltaDia));
      const ms = zonaAUtcMs({
        year: cal.getUTCFullYear(),
        month: cal.getUTCMonth() + 1,
        day: cal.getUTCDate(),
        hour,
        minute,
      }, tz);
      if (ms !== null && ms > ahoraMs) {
        return new Date(ms).toISOString();
      }
    }
    return null;
  }

  return null;
}

// Lee solo las líneas que empiezan por "Current session:" y "Current week".
export function parsearUsoClaude(texto, ahoraMs = Date.now()) {
  const ventanas = [];
  for (const lineaCruda of String(texto || '').split(/\r?\n/)) {
    const linea = lineaCruda.trim();
    if (!linea) continue;

    let nombre = null;
    let resto = '';
    const mSes = /^Current session:\s*(.+)$/i.exec(linea);
    const mSem = /^Current week(?:\s*\(([^)]+)\))?:\s*(.+)$/i.exec(linea);
    if (mSes) {
      nombre = '5-hour limit';
      resto = mSes[1];
    } else if (mSem) {
      const grupo = (mSem[1] || '').trim();
      nombre = !grupo || /^all models$/i.test(grupo) ? 'Weekly · all models' : `Weekly · ${grupo}`;
      resto = mSem[2];
    } else {
      continue;
    }

    const mPct = /(\d+(?:\.\d+)?)\s*%\s*used/i.exec(resto) || /(\d+(?:\.\d+)?)\s*%/.exec(resto);
    if (!mPct) continue;
    const usado = Number(mPct[1]);
    if (!Number.isFinite(usado)) continue;

    const reinicia = parsearReinicio(resto, ahoraMs);
    ventanas.push({ nombre, usado, reinicia });
  }
  return ventanas;
}

// Ejecuta `claude -p /usage` con protección `--model haiku` y sin persistir sesión.
export function consultarLimitesClaude(exe) {
  return new Promise((resolve, reject) => {
    if (!exe || typeof exe !== 'string') {
      return reject(new Error('Claude Code no disponible'));
    }
    const cwd = rutaCasa();
    try { fs.mkdirSync(cwd, { recursive: true }); } catch { /* continuar */ }

    const args = ['-p', '/usage', '--model', 'haiku', '--output-format', 'json', '--no-session-persistence'];
    const hijo = spawn(exe, args, {
      cwd,
      shell: esScriptCmd(exe),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: entornoTerminal(),
    });

    const chunks = [];
    let bytes = 0;
    let excedido = false;
    let agotado = false;
    let listo = false;

    const terminar = (err, val) => {
      if (listo) return;
      listo = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };

    const timer = setTimeout(() => {
      agotado = true;
      try { hijo.kill(); } catch { /* ignorar */ }
      terminar(new Error('Tiempo de espera agotado'));
    }, LIMITE_MS);
    timer.unref?.();

    hijo.stdout?.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_SALIDA_BYTES) {
        excedido = true;
        try { hijo.kill(); } catch { /* ignorar */ }
        return;
      }
      chunks.push(chunk);
    });
    // Drena stderr para no bloquear el pipe; nunca se devuelve al usuario.
    hijo.stderr?.on('data', () => {});

    hijo.on('error', () => terminar(new Error('No se pudo ejecutar Claude Code')));
    hijo.on('close', (codigo) => {
      if (agotado) return;
      if (excedido || codigo !== 0) {
        return terminar(new Error('Error al consultar límites'));
      }
      const crudo = Buffer.concat(chunks).toString('utf8').trim();
      let datos;
      try {
        datos = JSON.parse(crudo);
      } catch {
        return terminar(new Error('Respuesta inválida'));
      }
      if (!datos || datos.local_command !== 'usage' || datos.is_error === true || typeof datos.result !== 'string') {
        return terminar(new Error('Respuesta no reconocida'));
      }
      const ahoraMs = Date.now();
      const ventanas = parsearUsoClaude(datos.result, ahoraMs);
      if (ventanas.length === 0) {
        return terminar(new Error('Sin ventanas de límite'));
      }
      terminar(null, { visto: new Date(ahoraMs).toISOString(), ventanas });
    });
  });
}
