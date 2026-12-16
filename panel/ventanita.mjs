// Datos, preparación y arranque de la ventanita nativa de Link en Windows.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rutaCasa, leerJson, guardarJson } from '../scripts/datos.mjs';
import { formatearDuracion } from './web/avance.js';
import { ANCHO, ALTO, ESTADOS, cuadro } from './web/personaje.js';

const DIR_PANEL = path.dirname(fileURLToPath(import.meta.url));
const DIR_RAIZ = path.resolve(DIR_PANEL, '..');
const FUENTE_CS = path.join(DIR_RAIZ, 'ventanita', 'Ventanita.cs');
const FUENTE_PERSONAJE = path.join(DIR_PANEL, 'web', 'personaje.js');
const FUENTE_LETRA = path.join(DIR_RAIZ, 'ventanita', 'jersey-10.ttf');
const FUENTE_OFL = path.join(DIR_RAIZ, 'ventanita', 'OFL.txt');
const BYTES_CUADRO = (ANCHO * ALTO) / 2; // 184 * 120 / 2 = 11040 (2 píxeles por byte)
const FORMATO_CUADROS = `personaje:${ANCHO}x${ALTO}:4bpp`;

const VARS_ENTORNO_WIN = [
  'SystemRoot',
  'windir',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'LOCALAPPDATA',
  'APPDATA',
  'PATH',
];

const texto = (v) => (typeof v === 'string' ? v : '');

function nombreCortoModelo(modelo) {
  return texto(modelo).trim().replace(/^gemini-(?:4|pro)-/, '');
}

function msDeSesion(sesion) {
  if (typeof sesion?.actualizadoMs === 'number' && Number.isFinite(sesion.actualizadoMs)) {
    return sesion.actualizadoMs;
  }
  const valor = sesion?.statusUpdatedAt;
  if (typeof valor === 'number' && Number.isFinite(valor)) return valor;
  if (typeof valor === 'string' && valor.trim()) {
    const num = Number(valor);
    if (Number.isFinite(num)) return num;
    const ms = Date.parse(valor);
    if (!Number.isNaN(ms)) return ms;
  }
  return 0;
}

function nombreDeSesion(sesion) {
  const directo = texto(sesion?.nombre).trim() || texto(sesion?.name).trim();
  if (directo) return directo;
  const cwd = texto(sesion?.cwd).trim();
  if (cwd) {
    const base = path.basename(cwd);
    if (base) return base;
  }
  const id = texto(sesion?.sessionId || sesion?.id).trim();
  return id ? id.slice(0, 8) : '';
}

function normalizarPeticion(p) {
  return {
    id: texto(p.id),
    tipo: p.tipo === 'pregunta' ? 'pregunta' : 'permiso',
    cuerpo: texto(p.cuerpo),
    puedeAprobar: p.puedeAprobar !== false,
    preguntas: Array.isArray(p.preguntas) ? p.preguntas : [],
  };
}

export function datosVentanita(estado, extra = {}) {
  const pet = extra?.peticion && typeof extra.peticion === 'object' ? extra.peticion : null;
  if (pet) {
    return {
      animacion: 'esperando',
      titulo: texto(pet.titulo) || (pet.tipo === 'pregunta' ? 'Claude te pregunta' : '¿Le doy permiso?'),
      detalle: texto(pet.detalle),
      meta: texto(pet.meta),
      atencion: true,
      peticion: normalizarPeticion(pet),
      mensaje: null,
    };
  }

  const sesiones = (Array.isArray(extra?.sesiones) ? extra.sesiones : [])
    .filter((s) => s && typeof s === 'object')
    .sort((a, b) => msDeSesion(b) - msDeSesion(a) || texto(a.sessionId || a.id).localeCompare(texto(b.sessionId || b.id)));

  const sesionesIdle = sesiones.filter((s) => s.status === 'idle');
  const sesionesWaiting = sesiones.filter((s) => s.status === 'waiting');
  const sesionesBusy = sesiones.filter((s) => s.status === 'busy');

  const destinos = sesionesIdle
    .map((s) => ({ id: texto(s.sessionId || s.id).trim(), nombre: nombreDeSesion(s) }))
    .filter((d) => d.id);

  const m = estado?.mensaje && typeof estado.mensaje === 'object' ? estado.mensaje : null;
  const animacion = m ? (texto(m.animacion).trim() || 'reposo') : 'reposo';
  const atencion = animacion === 'esperando';
  const titulo = m ? texto(m.etiqueta) : '';

  const encargos = Array.isArray(estado?.encargos) ? estado.encargos : [];
  const proyectos = Array.isArray(estado?.proyectos) ? estado.proyectos : [];
  const job = typeof m?.encargo === 'string' && m.encargo
    ? encargos.find((e) => e?.id === m.encargo) || null
    : null;

  let sugerida = null;
  if (job && !job.vivo && animacion === 'esperando' && (job.estado === 'aprobado' || job.espera === 'integrar')) {
    const sesionJobId = texto(job.sesion?.id).trim();
    if (sesionJobId) {
      const destinoJob = destinos.find((d) => d.id.toLowerCase() === sesionJobId.toLowerCase());
      if (destinoJob) {
        sugerida = {
          sesion: destinoJob.id,
          boton: 'Sí, intégralo',
          texto: `Sí, integra el job ${job.id}.`,
        };
      }
    }
  }

  const mensajeSinSugerida = destinos.length > 0 ? { destinos, sugerida: null } : null;
  const mensajeConSugerida = destinos.length > 0 ? { destinos, sugerida } : null;

  if (sesionesWaiting.length > 0) {
    const ses = sesionesWaiting[0];
    const nombre = nombreDeSesion(ses);
    const meta = sesionesWaiting.length > 1
      ? [nombre, `${sesionesWaiting.length - 1} más esperando`].filter(Boolean).join(' · ')
      : nombre;
    return {
      animacion: 'esperando',
      titulo: 'Claude te necesita',
      detalle: 'Abre la terminal para contestarle.',
      meta,
      atencion: true,
      peticion: null,
      mensaje: mensajeSinSugerida,
    };
  }

  if (job?.vivo) {
    const proyectoNombre = texto(proyectos.find((p) => p?.id === job.proyecto)?.nombre) || texto(job.proyecto);
    const modelo = nombreCortoModelo(job.modeloActual || job.modeloInicial);
    const tiempo = formatearDuracion(job.segundos);
    return {
      animacion,
      titulo,
      detalle: texto(job.titulo),
      meta: [proyectoNombre, modelo, tiempo].filter(Boolean).join(' · '),
      atencion,
      peticion: null,
      mensaje: mensajeSinSugerida,
    };
  }

  if (m && (animacion === 'esperando' || animacion === 'mareado')) {
    return {
      animacion,
      titulo,
      detalle: texto(m.mensaje),
      meta: texto(m.enfoque),
      atencion,
      peticion: null,
      mensaje: mensajeConSugerida,
    };
  }

  if (sesionesBusy.length > 0) {
    const ses = sesionesBusy[0];
    const animOcupado = Object.hasOwn(ESTADOS, 'pensando') ? 'pensando' : 'trabajando';
    return {
      animacion: animOcupado,
      titulo: 'Claude está analizando',
      detalle: nombreDeSesion(ses),
      meta: sesionesBusy.length > 1 ? `${sesionesBusy.length - 1} más trabajando` : '',
      atencion: false,
      peticion: null,
      mensaje: mensajeSinSugerida,
    };
  }

  if (!m) {
    return {
      animacion: 'reposo',
      titulo: 'Todo bien por aquí',
      detalle: '',
      meta: '',
      atencion: false,
      peticion: null,
      mensaje: mensajeSinSugerida,
    };
  }

  return {
    animacion,
    titulo,
    detalle: texto(m.mensaje),
    meta: texto(m.enfoque),
    atencion,
    peticion: null,
    mensaje: mensajeSinSugerida,
  };
}

export function entornoVentanita(env = process.env) {
  const limpio = {};
  const mapa = new Map();
  for (const [k, v] of Object.entries(env || {})) {
    if (v !== undefined) mapa.set(k.toLowerCase(), [k, v]);
  }
  for (const nombre of VARS_ENTORNO_WIN) {
    const hallado = mapa.get(nombre.toLowerCase());
    if (hallado) limpio[nombre] = hallado[1];
  }
  return limpio;
}

export function rutaCsc() {
  const raiz = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  return path.join(raiz, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
}

function copiarSiCambio(origen, destino) {
  if (!fs.existsSync(origen)) return;
  const stOrig = fs.statSync(origen);
  if (fs.existsSync(destino)) {
    const stDest = fs.statSync(destino);
    if (stDest.size === stOrig.size && stDest.mtimeMs >= stOrig.mtimeMs) return;
  }
  fs.copyFileSync(origen, destino);
}

function cuadrosActualizados(dirCuadros, hashCuadros) {
  const fHash = path.join(dirCuadros, 'hash.txt');
  if (!fs.existsSync(fHash)) return false;
  if (fs.readFileSync(fHash, 'utf8').trim() !== hashCuadros) return false;
  for (const [id, info] of Object.entries(ESTADOS)) {
    const f = path.join(dirCuadros, `${id}.bin`);
    if (!fs.existsSync(f)) return false;
    if (fs.statSync(f).size !== info.n * BYTES_CUADRO) return false;
  }
  return true;
}

function generarCuadros(dirCuadros, hashCuadros) {
  fs.mkdirSync(dirCuadros, { recursive: true });
  for (const [id, info] of Object.entries(ESTADOS)) {
    const buf = Buffer.allocUnsafe(info.n * BYTES_CUADRO);
    for (let f = 0; f < info.n; f++) {
      const c = cuadro(id, f);
      const base = f * BYTES_CUADRO;
      for (let i = 0; i < BYTES_CUADRO; i++) {
        const p = i * 2;
        buf[base + i] = ((c[p] & 0x0f) << 4) | (c[p + 1] & 0x0f);
      }
    }
    fs.writeFileSync(path.join(dirCuadros, `${id}.bin`), buf);
  }
  fs.writeFileSync(path.join(dirCuadros, 'hash.txt'), `${hashCuadros}\n`, 'utf8');
}

export function prepararVentanita({ casa = rutaCasa() } = {}) {
  try {
    if (process.platform !== 'win32') {
      return { ok: false, exe: null, recursos: null, motivo: 'La ventanita solo está disponible en Windows.' };
    }
    const csc = rutaCsc();
    if (!fs.existsSync(csc)) {
      return { ok: false, exe: null, recursos: null, motivo: `No se encontró el compilador de .NET (${csc}).` };
    }
    if (!fs.existsSync(FUENTE_CS)) {
      return { ok: false, exe: null, recursos: null, motivo: `No se encontró ${FUENTE_CS}.` };
    }

    const dir = path.join(casa, 'ventanita');
    fs.mkdirSync(dir, { recursive: true });

    const hashCs = crypto.createHash('sha256').update(fs.readFileSync(FUENTE_CS)).digest('hex').slice(0, 12);
    const nombreExe = `ventanita-${hashCs}.exe`;
    const exe = path.join(dir, nombreExe);

    if (!fs.existsSync(exe)) {
      const wpf = path.join(path.dirname(csc), 'WPF');
      const r = spawnSync(csc, [
        '/nologo',
        '/target:winexe',
        '/codepage:65001',
        `/out:${exe}`,
        `/lib:${wpf}`,
        '/r:PresentationFramework.dll',
        '/r:PresentationCore.dll',
        '/r:WindowsBase.dll',
        '/r:System.Xaml.dll',
        '/r:System.Web.Extensions.dll',
        FUENTE_CS,
      ], {
        windowsHide: true,
        encoding: 'utf8',
        timeout: 60_000,
        env: entornoVentanita(),
      });
      if (r.error || r.status !== 0 || !fs.existsSync(exe)) {
        try { fs.rmSync(exe, { force: true }); } catch { /* ignorar */ }
        const detalle = (r.error?.message || r.stdout || r.stderr || 'falló csc.exe').trim().split(/\r?\n/)[0];
        return { ok: false, exe: null, recursos: dir, motivo: `No se pudo compilar la ventanita: ${detalle}` };
      }
    }

    // Borra los ejecutables viejos que no estén bloqueados.
    for (const entrada of fs.readdirSync(dir)) {
      if (entrada !== nombreExe && /^ventanita-[a-f0-9]+\.exe$/i.test(entrada)) {
        try { fs.rmSync(path.join(dir, entrada), { force: true }); } catch { /* en uso */ }
      }
    }

    const hashCuadros = crypto
      .createHash('sha256')
      .update(FORMATO_CUADROS)
      .update('\n')
      .update(fs.readFileSync(FUENTE_PERSONAJE))
      .digest('hex')
      .slice(0, 12);
    const dirCuadros = path.join(dir, 'cuadros');
    if (!cuadrosActualizados(dirCuadros, hashCuadros)) {
      generarCuadros(dirCuadros, hashCuadros);
    }

    copiarSiCambio(FUENTE_LETRA, path.join(dir, 'jersey-10.ttf'));
    copiarSiCambio(FUENTE_OFL, path.join(dir, 'OFL.txt'));

    return { ok: true, exe, recursos: dir, motivo: null };
  } catch (err) {
    return { ok: false, exe: null, recursos: null, motivo: err?.message || 'Error al preparar la ventanita.' };
  }
}

export function rutaAjustesVentanita(casa = rutaCasa()) {
  return path.join(casa, 'ventanita', 'ajustes.json');
}

export function leerAjustesVentanita(casa = rutaCasa()) {
  try {
    const a = leerJson(rutaAjustesVentanita(casa), null);
    if (a && typeof a === 'object' && !Array.isArray(a)) {
      return { activa: a.activa !== false };
    }
  } catch { /* usar valor por defecto */ }
  return { activa: true };
}

export function guardarAjustesVentanita(casa, cambios) {
  const actual = leerAjustesVentanita(casa);
  const nuevo = { ...actual, ...cambios };
  guardarJson(rutaAjustesVentanita(casa), nuevo);
  return nuevo;
}

function encontrarExeExistente(casa) {
  const dir = path.join(casa, 'ventanita');
  if (!fs.existsSync(dir)) return null;
  const exes = fs.readdirSync(dir)
    .filter((n) => /^ventanita-[a-f0-9]+\.exe$/i.test(n))
    .map((n) => {
      const f = path.join(dir, n);
      try { return { f, mtime: fs.statSync(f).mtimeMs }; } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => b.mtime - a.mtime);
  return exes[0]?.f || null;
}

export function cerrarVentanita({ casa = rutaCasa(), puerto = 4777, exe = null } = {}) {
  if (process.platform !== 'win32') return false;
  const binario = exe || encontrarExeExistente(casa);
  if (!binario || !fs.existsSync(binario)) return false;
  try {
    const r = spawnSync(binario, ['--cerrar', '--puerto', String(puerto)], {
      windowsHide: true,
      stdio: 'ignore',
      timeout: 5000,
      env: entornoVentanita(),
    });
    return r.status === 0;
  } catch {
    return false;
  }
}

export function abrirVentanita({ casa = rutaCasa(), puerto = 4777 } = {}) {
  const prep = prepararVentanita({ casa });
  if (!prep.ok) return prep;
  cerrarVentanita({ casa, puerto, exe: prep.exe });
  try {
    const hijo = spawn(prep.exe, ['--puerto', String(puerto), '--recursos', prep.recursos], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: entornoVentanita(),
    });
    hijo.unref();
    return prep;
  } catch (err) {
    return { ok: false, exe: prep.exe, recursos: prep.recursos, motivo: err?.message || 'No se pudo abrir la ventanita.' };
  }
}

// Ejecuta ventanita.exe --escribir <pid> --salida <archivo.json> enviando el texto por stdin.
export function escribirEnConsola({ pid, texto: mensaje, casa = rutaCasa(), timeoutMs = 10_000 } = {}) {
  return new Promise((resolve) => {
    if (!Number.isInteger(pid) || pid <= 0 || typeof mensaje !== 'string') {
      return resolve({ ok: false, motivo: 'sin-consola' });
    }
    const prep = prepararVentanita({ casa });
    if (!prep.ok || !prep.exe) {
      return resolve({ ok: false, motivo: 'sin-consola' });
    }
    const salida = path.join(os.tmpdir(), `link-escribir-${process.pid}-${crypto.randomUUID()}.json`);
    let terminado = false;
    let timer = null;
    let hijo = null;

    const concluir = (resultado) => {
      if (terminado) return;
      terminado = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      try { fs.rmSync(salida, { force: true }); } catch { /* ignorar */ }
      resolve(resultado);
    };

    try {
      hijo = spawn(prep.exe, ['--escribir', String(pid), '--salida', salida], {
        stdio: ['pipe', 'ignore', 'ignore'],
        windowsHide: true,
        env: entornoVentanita(),
      });
    } catch {
      return concluir({ ok: false, motivo: 'sin-consola' });
    }

    timer = setTimeout(() => {
      try { hijo.kill(); } catch { /* ignorar */ }
      concluir({ ok: false, motivo: 'ocupada' });
    }, timeoutMs);
    timer.unref?.();

    hijo.on('error', () => concluir({ ok: false, motivo: 'sin-consola' }));

    hijo.on('close', () => {
      let res = null;
      try {
        if (fs.existsSync(salida)) {
          res = JSON.parse(fs.readFileSync(salida, 'utf8').replace(/^\uFEFF/, ''));
        }
      } catch {
        res = null;
      }
      if (res && typeof res === 'object' && res.ok === true) {
        return concluir({ ok: true, motivo: null });
      }
      const motivo = typeof res?.motivo === 'string' ? res.motivo : 'sin-consola';
      concluir({ ok: false, motivo });
    });

    hijo.stdin.on('error', () => { /* el hijo cerró antes de leer stdin */ });
    hijo.stdin.end(mensaje, 'utf8');
  });
}
