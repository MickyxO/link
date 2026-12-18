import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { datosVentanita, prepararVentanita, entornoVentanita, rutaCsc } from '../panel/ventanita.mjs';
import { crearServidor, mensajeDeLink } from '../panel/servidor.mjs';
import { ANCHO, ALTO, ESTADOS, cuadro } from '../panel/web/personaje.js';

const DIR_PRUEBAS = path.dirname(fileURLToPath(import.meta.url));
const LINK_SCRIPT = path.resolve(DIR_PRUEBAS, '..', 'scripts', 'link.mjs');

function pedirHttp(puerto, ruta, { host } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: puerto,
      path: ruta,
      method: 'GET',
      headers: host ? { Host: host } : undefined,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const texto = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(texto); } catch { /* no json */ }
        resolve({ status: res.statusCode, headers: res.headers, texto, json });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function puertoLibre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

test('datosVentanita: job vivo, esperando, bitácora, enfoque nulo, mensaje nulo y orchestrator', () => {
  // Job vivo (busca por encargo id, no por título)
  const vivo = datosVentanita({
    proyectos: [{ id: 'link', nombre: 'Link' }],
    encargos: [
      { id: 'link-010', proyecto: 'link', titulo: 'Otro', modeloActual: 'gemini-4-neon-high', vivo: false, segundos: 10 },
      { id: 'link-011', proyecto: 'link', titulo: 'Límite gastado por modelo', modeloActual: 'gemini-4-neon-low', vivo: true, segundos: 219 },
    ],
    mensaje: {
      encargo: 'link-011',
      mensaje: 'Gemini ya está con «Límite gastado por modelo»...',
      enfoque: 'Link · Límite gastado por modelo',
      automatico: true,
      animacion: 'trabajando',
      etiqueta: 'Gemini está chambeando',
    },
  });
  assert.deepEqual(vivo, {
    animacion: 'trabajando',
    titulo: 'Gemini está chambeando',
    detalle: 'Límite gastado por modelo',
    meta: 'Link · neon-low · 3 min 39 s',
    atencion: false,
    peticion: null,
    mensaje: null,
  });

  // Modelo orchestrator (quita gemini-pro-)
  const orch = datosVentanita({
    proyectos: [{ id: 'app', nombre: 'Mi App' }],
    encargos: [
      { id: 'app-005', proyecto: 'app', titulo: 'Flujo completo', modeloActual: 'gemini-pro-orchestrator-neon', vivo: true, segundos: 45 },
    ],
    mensaje: {
      encargo: 'app-005',
      mensaje: 'Trabajando',
      enfoque: 'Mi App · Flujo completo',
      automatico: true,
      animacion: 'trabajando',
      etiqueta: 'Gemini está chambeando',
    },
  });
  assert.equal(orch.meta, 'Mi App · orchestrator-neon · 45 s');
  assert.equal(orch.atencion, false);

  // Esperando (atencion: true, job no vivo)
  const esperando = datosVentanita({
    proyectos: [{ id: 'link', nombre: 'Link' }],
    encargos: [
      { id: 'link-011', proyecto: 'link', titulo: 'Límite gastado por modelo', modeloActual: 'gemini-4-neon-low', vivo: false, segundos: 219 },
    ],
    mensaje: {
      encargo: 'link-011',
      mensaje: 'Ya revisé «Límite gastado por modelo» de Link y quedó bien. ¿Lo paso a tu proyecto?',
      enfoque: 'Link · Límite gastado por modelo',
      automatico: true,
      animacion: 'esperando',
      etiqueta: 'Ya quedó, ¿lo integro?',
    },
  });
  assert.deepEqual(esperando, {
    animacion: 'esperando',
    titulo: 'Ya quedó, ¿lo integro?',
    detalle: 'Ya revisé «Límite gastado por modelo» de Link y quedó bien. ¿Lo paso a tu proyecto?',
    meta: 'Link · Límite gastado por modelo',
    atencion: true,
    peticion: null,
    mensaje: null,
  });

  // Bitácora normal
  const bitacora = datosVentanita({
    proyectos: [],
    encargos: [],
    mensaje: {
      mensaje: 'Quedamos pendientes de revisar el diseño.',
      enfoque: 'Link · Ventanita',
      automatico: false,
      animacion: 'reposo',
      etiqueta: 'Todo bien por aquí',
    },
  });
  assert.deepEqual(bitacora, {
    animacion: 'reposo',
    titulo: 'Todo bien por aquí',
    detalle: 'Quedamos pendientes de revisar el diseño.',
    meta: 'Link · Ventanita',
    atencion: false,
    peticion: null,
    mensaje: null,
  });

  // Enfoque nulo -> meta cadena vacía
  const enfoqueNulo = datosVentanita({
    mensaje: {
      mensaje: 'Seguimos cuando quieras.',
      enfoque: null,
      automatico: false,
      animacion: 'dormido',
      etiqueta: 'Aquí ando si me necesitas',
    },
  });
  assert.deepEqual(enfoqueNulo, {
    animacion: 'dormido',
    titulo: 'Aquí ando si me necesitas',
    detalle: 'Seguimos cuando quieras.',
    meta: '',
    atencion: false,
    peticion: null,
    mensaje: null,
  });

  // Mensaje nulo -> reposo por defecto
  const sinMensaje = datosVentanita({ mensaje: null, proyectos: [], encargos: [] });
  assert.deepEqual(sinMensaje, {
    animacion: 'reposo',
    titulo: 'Todo bien por aquí',
    detalle: '',
    meta: '',
    atencion: false,
    peticion: null,
    mensaje: null,
  });
});

test('mensajeDeLink agrega encargo: <id> en mensajes automáticos', () => {
  const ahora = Date.parse('2026-12-16T12:00:00.000Z');
  const m = mensajeDeLink(
    [{
      crudo: {
        id: 'link-012',
        proyecto: 'link',
        titulo: 'Ventanita',
        estado: 'trabajando',
        modeloInicial: 'gemini-4-neon-medium',
        creado: '2026-12-16T11:58:00.000Z',
        ejecuciones: [],
      },
      vivo: true,
    }],
    [{ id: 'link', nombre: 'Link' }],
    null,
    ahora,
  );
  assert.equal(m.encargo, 'link-012');
  assert.equal(m.automatico, true);
});

test('entornoVentanita conserva solo las variables permitidas de Windows', () => {
  const limpio = entornoVentanita({
    SystemRoot: 'C:\\Windows',
    TEMP: 'C:\\Temp',
    PATH: 'C:\\Windows\\System32',
    ANTHROPIC_API_KEY: 'secreto',
    LINK_HOME: 'C:\\tmp\\link',
  });
  assert.equal(limpio.SystemRoot, 'C:\\Windows');
  assert.equal(limpio.TEMP, 'C:\\Temp');
  assert.equal(limpio.PATH, 'C:\\Windows\\System32');
  assert.equal('ANTHROPIC_API_KEY' in limpio, false);
  assert.equal('LINK_HOME' in limpio, false);
});

test('GET /api/ventanita responde los campos esperados y rechaza Host ajeno con 403', async (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-http-'));
  const tmpSesiones = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-sesiones-'));
  const prevHome = process.env.LINK_HOME;
  const prevSesiones = process.env.LINK_SESIONES_DIR;
  process.env.LINK_HOME = tmpCasa;
  process.env.LINK_SESIONES_DIR = tmpSesiones;
  const servidor = crearServidor({ puerto: 0, autoMedir: false, autoCuota: false, sinLanzar: true });
  t.after(async () => {
    await servidor.cerrar();
    if (prevHome === undefined) delete process.env.LINK_HOME;
    else process.env.LINK_HOME = prevHome;
    if (prevSesiones === undefined) delete process.env.LINK_SESIONES_DIR;
    else process.env.LINK_SESIONES_DIR = prevSesiones;
    fs.rmSync(tmpCasa, { recursive: true, force: true });
    fs.rmSync(tmpSesiones, { recursive: true, force: true });
  });

  const puerto = await servidor.iniciar();

  const ok = await pedirHttp(puerto, '/api/ventanita');
  assert.equal(ok.status, 200);
  assert.deepEqual(Object.keys(ok.json).sort(), ['animacion', 'atencion', 'detalle', 'mensaje', 'meta', 'peticion', 'sesiones', 'titulo']);
  assert.equal(ok.json.animacion, 'reposo');
  assert.equal(ok.json.titulo, 'Todo bien por aquí');
  assert.equal(ok.json.detalle, '');
  assert.equal(ok.json.meta, '');
  assert.equal(ok.json.atencion, false);
  assert.equal(ok.json.peticion, null);
  assert.equal(ok.json.mensaje, null);
  assert.deepEqual(ok.json.sesiones, []);

  const ajeno = await pedirHttp(puerto, '/api/ventanita', { host: 'evil.example:4777' });
  assert.equal(ajeno.status, 403);
});

const hayCsc = process.platform === 'win32' && fs.existsSync(rutaCsc());

test('prepararVentanita compila, genera los 12 cuadros y no recompila la segunda vez; --captura genera PNG válido', { skip: !hayCsc }, (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-build-'));
  t.after(() => {
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const r1 = prepararVentanita({ casa: tmpCasa });
  assert.equal(r1.ok, true, r1.motivo || 'prepararVentanita falló');
  assert.ok(r1.exe && fs.existsSync(r1.exe));
  assert.ok(r1.recursos && fs.existsSync(r1.recursos));

  const mtime1 = fs.statSync(r1.exe).mtimeMs;

  // Verifica los 12 archivos de cuadros (incluido pensando.bin) con tamaño n * 11040 (2 píxeles por byte)
  const bytesCuadro = (ANCHO * ALTO) / 2;
  assert.equal(bytesCuadro, 11040);
  const dirCuadros = path.join(r1.recursos, 'cuadros');
  const ids = Object.keys(ESTADOS);
  assert.equal(ids.length, 12);
  assert.ok(ids.includes('pensando'), 'pensando debe estar en ESTADOS');
  for (const id of ids) {
    const f = path.join(dirCuadros, `${id}.bin`);
    assert.ok(fs.existsSync(f), `Falta ${id}.bin`);
    const tam = fs.statSync(f).size;
    assert.ok(tam > 0 && tam % bytesCuadro === 0, `${id}.bin tamaño inválido: ${tam}`);
    assert.equal(tam, ESTADOS[id].n * bytesCuadro);
  }

  // Al desempacar un cuadro de trabajando sale igual que cuadro('trabajando', f)
  const fPrueba = 20 % ESTADOS.trabajando.n;
  const binTrabajando = fs.readFileSync(path.join(dirCuadros, 'trabajando.bin'));
  const desempacado = new Uint8Array(ANCHO * ALTO);
  const base = fPrueba * bytesCuadro;
  for (let i = 0; i < bytesCuadro; i++) {
    const b = binTrabajando[base + i];
    desempacado[i * 2] = b >> 4;
    desempacado[i * 2 + 1] = b & 0x0f;
  }
  assert.deepEqual(desempacado, cuadro('trabajando', fPrueba));

  // Verifica que prepararVentanita copia el icono de Link
  const iconoOrigen = path.resolve(DIR_PRUEBAS, '..', 'panel', 'web', 'icono-192.png');
  const iconoCopiado = path.join(r1.recursos, 'icono-192.png');
  assert.ok(fs.existsSync(iconoCopiado), 'prepararVentanita debe copiar icono-192.png');
  assert.deepEqual(fs.readFileSync(iconoCopiado), fs.readFileSync(iconoOrigen));

  // La segunda vez no recompila
  const r2 = prepararVentanita({ casa: tmpCasa });
  assert.equal(r2.ok, true);
  assert.equal(r2.exe, r1.exe);
  assert.equal(fs.statSync(r2.exe).mtimeMs, mtime1);

  // --captura con título y detalle largos produce un PNG válido de 260 px de ancho
  const fDatos = path.join(tmpCasa, 'datos.json');
  const fPng = path.join(tmpCasa, 'captura.png');
  fs.writeFileSync(fDatos, JSON.stringify({
    animacion: 'esperando',
    titulo: '¿Integro este cambio tan largo que necesita partirse en varias líneas sin quedar debajo de la equis?',
    detalle: 'Aquí va una descripción larga de prueba para comprobar que el texto se envuelve correctamente en varias líneas y la tarjeta crece en alto sin cortarse.',
    meta: 'Link · orchestrator-neon · 12 min 04 s',
    atencion: true,
  }), 'utf8');

  const cap = spawnSync(r1.exe, ['--captura', fPng, fDatos, '--recursos', r1.recursos], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 15_000,
    env: entornoVentanita(),
  });
  assert.equal(cap.status, 0, cap.stderr || cap.stdout || 'falló --captura');
  assert.ok(fs.existsSync(fPng), 'No se generó el PNG');

  const png = fs.readFileSync(fPng);
  assert.ok(png.length > 100);
  assert.deepEqual(png.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  const ancho = png.readUInt32BE(16);
  const alto = png.readUInt32BE(20);
  assert.equal(ancho, 260, `Ancho esperado 260, obtenido ${ancho}`);
  assert.ok(alto > 232, `Alto esperado > 232 (incluye barra de 32 px), obtenido ${alto}`);
});

test('ventanita --ajustar mantiene la ventana dentro del área de trabajo', { skip: !hayCsc }, (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-ajustar-'));
  t.after(() => {
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const prep = prepararVentanita({ casa: tmpCasa });
  assert.equal(prep.ok, true, prep.motivo || 'prepararVentanita falló');

  const salida = path.join(tmpCasa, 'resultado.json');
  const ajustar = (ventana, area) => {
    const r = spawnSync(prep.exe, ['--ajustar', ventana.join(','), area.join(','), '--salida', salida], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15_000,
      env: entornoVentanita(),
    });
    assert.equal(r.status, 0, r.stderr || r.stdout || 'falló --ajustar');
    return JSON.parse(fs.readFileSync(salida, 'utf8'));
  };

  const area = [0, 0, 1536, 824];

  // Dentro del área no cambia (incluye decimales con punto)
  assert.deepEqual(ajustar([120.5, 80.25, 340, 180], area), { x: 120.5, y: 80.25 });

  // Se corrige al salirse por cada lado
  assert.deepEqual(ajustar([-50, 100, 340, 180], area), { x: 0, y: 100 });
  assert.deepEqual(ajustar([1400, 100, 340, 180], area), { x: 1196, y: 100 });
  assert.deepEqual(ajustar([100, -40, 340, 180], area), { x: 100, y: 0 });
  assert.deepEqual(ajustar([100, 700, 340, 180], area), { x: 100, y: 644 });

  // Área con coordenadas negativas (monitor a la izquierda)
  const areaIzq = [-1920, 0, 1920, 1040];
  assert.deepEqual(ajustar([-1000, 200, 340, 180], areaIzq), { x: -1000, y: 200 });
  assert.deepEqual(ajustar([-2100, 200, 340, 180], areaIzq), { x: -1920, y: 200 });
  assert.deepEqual(ajustar([-100, 200, 340, 180], areaIzq), { x: -340, y: 200 });

  // Ventana más alta que el área: se respeta el borde superior
  const areaBaja = [0, 50, 1536, 600];
  assert.deepEqual(ajustar([100, 200, 340, 900], areaBaja), { x: 100, y: 50 });
  assert.deepEqual(ajustar([100, -100, 340, 900], areaBaja), { x: 100, y: 50 });
});

test('panel con LINK_HOME no lanza ni prepara la ventanita', async (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-panel-no-ventanita-'));
  const puerto = await puertoLibre();
  const env = { ...process.env, LINK_HOME: tmpCasa };

  t.after(() => {
    spawnSync(process.execPath, [LINK_SCRIPT, 'panel', '--detener'], {
      env,
      windowsHide: true,
      timeout: 10_000,
    });
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const inicio = spawnSync(process.execPath, [LINK_SCRIPT, 'panel', '--puerto', String(puerto), '--sin-abrir'], {
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15_000,
  });
  assert.equal(inicio.status, 0, inicio.stderr || inicio.stdout);
  assert.equal(fs.existsSync(path.join(tmpCasa, 'ventanita')), false, 'No debía crear ni lanzar la ventanita con LINK_HOME');
});

test('ventanita --ventanas con un pid inexistente responde null', { skip: !hayCsc }, (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-ventanas-'));
  t.after(() => {
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const prep = prepararVentanita({ casa: tmpCasa });
  assert.equal(prep.ok, true, prep.motivo || 'prepararVentanita falló');

  const muerto = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { windowsHide: true });
  const pidInexistente = muerto.pid || 99999999;
  const salida = path.join(tmpCasa, 'ventanas.json');

  const r = spawnSync(prep.exe, ['--ventanas', `${pidInexistente},99999999`, '--salida', salida], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 15_000,
    env: entornoVentanita(),
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || 'falló --ventanas');
  assert.ok(fs.existsSync(salida), 'No se creó el archivo de salida');
  const json = JSON.parse(fs.readFileSync(salida, 'utf8'));
  assert.equal(json[String(pidInexistente)], null);
  assert.equal(json['99999999'], null);
});

test('ventanita --repartir acomoda 1, 2 y varias, fila nueva, ancla a la izquierda y sin espacio', { skip: !hayCsc }, (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-repartir-'));
  t.after(() => {
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const prep = prepararVentanita({ casa: tmpCasa });
  assert.equal(prep.ok, true, prep.motivo || 'prepararVentanita falló');

  const salida = path.join(tmpCasa, 'repartir.json');
  const repartir = (tamanos, ancla, area) => {
    const r = spawnSync(prep.exe, [
      '--repartir', tamanos,
      '--ancla', ancla.join(','),
      '--area', area.join(','),
      '--salida', salida,
    ], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15_000,
      env: entornoVentanita(),
    });
    assert.equal(r.status, 0, r.stderr || r.stdout || 'falló --repartir');
    return JSON.parse(fs.readFileSync(salida, 'utf8'));
  };

  const area = [0, 0, 1920, 1040];

  // 1 ventana
  assert.deepEqual(repartir('260x220', [1900, 1000], area), [
    { x: 1640, y: 780 },
  ]);

  // 2 ventanas con ancla a la derecha: 12 px hacia la izquierda, alineadas por abajo
  assert.deepEqual(repartir('260x220,260x300', [1900, 1000], area), [
    { x: 1640, y: 780 },
    { x: 1368, y: 700 },
  ]);

  // Ancla en la mitad izquierda: reparte hacia la derecha, alineadas por abajo
  assert.deepEqual(repartir('260x220,260x300', [300, 1000], area), [
    { x: 40, y: 780 },
    { x: 312, y: 700 },
  ]);

  // Varias con fila nueva arriba de la más alta de la fila (300 px -> top 700 -> siguiente fila bottom 688)
  const filaArriba = repartir('260x220,260x300,260x200', [600, 1000], [0, 0, 620, 1040]);
  assert.deepEqual(filaArriba, [
    { x: 340, y: 780 },
    { x: 68, y: 700 },
    { x: 340, y: 488 },
  ]);

  // Si no cabe arriba, abre nueva fila abajo
  const filaAbajo = repartir('260x220,260x220', [270, 240], [0, 0, 300, 800]);
  assert.deepEqual(filaAbajo, [
    { x: 10, y: 20 },
    { x: 10, y: 252 },
  ]);

  // Sin espacio: permite encimar desde el inicio con 24 px de desfase sin salir del área
  const sinEspacio = repartir('260x220,260x220,260x220', [290, 260], [0, 0, 300, 270]);
  assert.equal(sinEspacio.length, 3);
  assert.deepEqual(sinEspacio[0], { x: 30, y: 40 });
  assert.deepEqual(sinEspacio[1], { x: 6, y: 16 });
  for (const p of sinEspacio) {
    assert.ok(p.x >= 0 && p.x + 260 <= 300, `Fuera en X: ${JSON.stringify(p)}`);
    assert.ok(p.y >= 0 && p.y + 220 <= 270, `Fuera en Y: ${JSON.stringify(p)}`);
  }
});

test('ventanita --reglas verifica visibilidad por ventana y elección de sesión con y sin borrador', { skip: !hayCsc }, (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-reglas-'));
  t.after(() => {
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const prep = prepararVentanita({ casa: tmpCasa });
  assert.equal(prep.ok, true, prep.motivo || 'prepararVentanita falló');

  const entrada = path.join(tmpCasa, 'reglas-in.json');
  const salida = path.join(tmpCasa, 'reglas-out.json');
  const evaluar = (datos) => {
    fs.writeFileSync(entrada, JSON.stringify(datos), 'utf8');
    const r = spawnSync(prep.exe, ['--reglas', entrada, '--salida', salida], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15_000,
      env: entornoVentanita(),
    });
    assert.equal(r.status, 0, r.stderr || r.stdout || 'falló --reglas');
    return JSON.parse(fs.readFileSync(salida, 'utf8'));
  };

  // Visibilidad por ventana:
  // Minimizada con Claude -> se muestra (sin importar otras terminales abiertas)
  assert.deepEqual(evaluar({ modo: 'visibilidad', minimizada: true, tieneClaude: true, ocultada: false }), {
    mostrar: true,
    limpiarOcultamiento: false,
  });
  // Terminal sin Claude -> no se muestra
  assert.deepEqual(evaluar({ modo: 'visibilidad', minimizada: true, tieneClaude: false, ocultada: false }), {
    mostrar: false,
    limpiarOcultamiento: false,
  });
  // Oculta por el usuario mientras sigue minimizada -> sigue oculta
  assert.deepEqual(evaluar({ modo: 'visibilidad', minimizada: true, tieneClaude: true, ocultada: true }), {
    mostrar: false,
    limpiarOcultamiento: false,
  });
  // Reabierta -> limpia el ocultamiento
  assert.deepEqual(evaluar({ modo: 'visibilidad', minimizada: false, tieneClaude: true, ocultada: true }), {
    mostrar: false,
    limpiarOcultamiento: true,
  });

  // Elección de sesión en pestañas de la misma ventana:
  const sesReposo = {
    id: 's-1',
    nombre: 'Uno',
    ventana: '526534',
    datos: { animacion: 'reposo', titulo: 'Todo bien', detalle: '', meta: 'Link', atencion: false, peticion: null },
  };
  const sesTrabajando = {
    id: 's-2',
    nombre: 'Dos',
    ventana: '526534',
    datos: { animacion: 'trabajando', titulo: 'Chambeando', detalle: '', meta: 'Link', atencion: false, peticion: null },
  };
  const sesAtencion = {
    id: 's-3',
    nombre: 'Tres',
    ventana: '526534',
    datos: { animacion: 'esperando', titulo: '¿Lo integro?', detalle: '', meta: '', atencion: true, peticion: null },
  };
  const sesPeticion = {
    id: 's-4',
    nombre: 'Cuatro',
    ventana: '526534',
    datos: {
      animacion: 'esperando',
      titulo: '¿Le doy permiso?',
      detalle: '',
      meta: '',
      atencion: true,
      peticion: { id: 'p-1', tipo: 'permiso', cuerpo: 'echo ok', puedeAprobar: true, preguntas: [] },
    },
  };

  // Sin bloqueo: gana petición > atención > trabajando > primera, y agrega conteo a meta
  const rPet = evaluar({ modo: 'sesion', sesiones: [sesReposo, sesTrabajando, sesAtencion, sesPeticion], actual: 's-1', bloqueada: false });
  assert.equal(rPet.id, 's-4');
  assert.equal(rPet.meta, '4 sesiones en esta ventana');

  const rAt = evaluar({ modo: 'sesion', sesiones: [sesReposo, sesTrabajando, sesAtencion], actual: 's-1', bloqueada: false });
  assert.equal(rAt.id, 's-3');
  assert.equal(rAt.meta, '3 sesiones en esta ventana');

  const rTrab = evaluar({ modo: 'sesion', sesiones: [sesReposo, sesTrabajando], actual: 's-1', bloqueada: false });
  assert.equal(rTrab.id, 's-2');
  assert.equal(rTrab.meta, 'Link · 2 sesiones en esta ventana');

  // EsAnimacionActiva("pensando") es verdadero: pensando gana a reposo
  const sesPensando = {
    id: 's-5',
    nombre: 'Cinco',
    ventana: '526534',
    datos: { animacion: 'pensando', titulo: 'Claude está analizando', detalle: '', meta: 'Link', atencion: false, peticion: null },
  };
  const rPens = evaluar({ modo: 'sesion', sesiones: [sesReposo, sesPensando], actual: 's-1', bloqueada: false });
  assert.equal(rPens.id, 's-5');
  assert.equal(rPens.meta, 'Link · 2 sesiones en esta ventana');

  // Con borrador / escribiendo (bloqueada: true): NO cambia de sesión aunque otra tenga petición
  const rBloq = evaluar({ modo: 'sesion', sesiones: [sesReposo, sesPeticion], actual: 's-1', bloqueada: true });
  assert.equal(rBloq.id, 's-1');
  assert.equal(rBloq.meta, 'Link · 2 sesiones en esta ventana');

  // Reglas de ventanita encogida: solo se abre sola con petición nueva (permiso o pregunta con id no visto)
  const rPermNuevo = evaluar({
    modo: 'compacta',
    compacta: true,
    vistas: [],
    peticion: { id: 'p-1', tipo: 'permiso', cuerpo: 'echo ok', puedeAprobar: true, preguntas: [] },
  });
  assert.deepEqual(rPermNuevo, { abrir: true, compacta: false, vistas: ['p-1'] });

  const rPermVisto = evaluar({
    modo: 'compacta',
    compacta: true,
    vistas: ['p-1'],
    peticion: { id: 'p-1', tipo: 'permiso', cuerpo: 'echo ok', puedeAprobar: true, preguntas: [] },
  });
  assert.deepEqual(rPermVisto, { abrir: false, compacta: true, vistas: ['p-1'] });

  const rPregNueva = evaluar({
    modo: 'compacta',
    compacta: true,
    vistas: ['p-1'],
    peticion: {
      id: 'q-1',
      tipo: 'pregunta',
      cuerpo: '',
      puedeAprobar: true,
      preguntas: [{ pregunta: '¿Seguimos?', varias: false, opciones: [{ etiqueta: 'Sí', descripcion: '' }] }],
    },
  });
  assert.deepEqual(rPregNueva, { abrir: true, compacta: false, vistas: ['p-1', 'q-1'] });

  const rSoloAtencion = evaluar({
    modo: 'compacta',
    compacta: true,
    vistas: ['p-1'],
    atencion: true,
    peticion: null,
  });
  assert.deepEqual(rSoloAtencion, { abrir: false, compacta: true, vistas: ['p-1'] });

  const rAbiertaRegistra = evaluar({
    modo: 'compacta',
    compacta: false,
    vistas: [],
    peticion: { id: 'p-2', tipo: 'permiso', cuerpo: 'git status', puedeAprobar: true, preguntas: [] },
  });
  assert.deepEqual(rAbiertaRegistra, { abrir: false, compacta: false, vistas: ['p-2'] });
});

test('ventanita --captura muestra nombre arriba del título y sin nombre no ocupa espacio', { skip: !hayCsc }, (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-nombre-'));
  t.after(() => {
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const prep = prepararVentanita({ casa: tmpCasa });
  assert.equal(prep.ok, true, prep.motivo || 'prepararVentanita falló');

  const capturar = (nombreArchivo, datos) => {
    const fDatos = path.join(tmpCasa, `${nombreArchivo}.json`);
    const fPng = path.join(tmpCasa, `${nombreArchivo}.png`);
    fs.writeFileSync(fDatos, JSON.stringify(datos), 'utf8');
    const r = spawnSync(prep.exe, ['--captura', fPng, fDatos, '--recursos', prep.recursos], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15_000,
      env: entornoVentanita(),
    });
    assert.equal(r.status, 0, r.stderr || r.stdout || `falló --captura (${nombreArchivo})`);
    const png = fs.readFileSync(fPng);
    return { ancho: png.readUInt32BE(16), alto: png.readUInt32BE(20) };
  };

  const sinNombre = capturar('sin-nombre', {
    animacion: 'reposo',
    nombre: '',
    titulo: 'Todo bien por aquí',
    detalle: 'Sin tareas.',
    meta: '',
    atencion: false,
  });
  const conNombre = capturar('con-nombre', {
    animacion: 'reposo',
    nombre: 'Sesión principal de trabajo',
    titulo: 'Todo bien por aquí',
    detalle: 'Sin tareas.',
    meta: '',
    atencion: false,
  });

  assert.equal(sinNombre.ancho, 260);
  assert.equal(conNombre.ancho, 260);
  assert.ok(conNombre.alto > sinNombre.alto, `Con nombre debería ser más alta (${conNombre.alto} <= ${sinNombre.alto})`);
});

test('ventanita --captura con compacta:true mide solo barra + borde (260x36), tolera falta de icono y ya no existe la X vieja', { skip: !hayCsc }, (t) => {
  const fuenteCs = fs.readFileSync(path.resolve(DIR_PRUEBAS, '..', 'ventanita', 'Ventanita.cs'), 'utf8');
  assert.equal(/\bBotonCerrar\b/.test(fuenteCs), false, 'La X vieja (BotonCerrar) no debe existir en Ventanita.cs');
  assert.equal(/\biconoCerrar\b/.test(fuenteCs), false, 'El icono viejo (iconoCerrar) no debe existir en Ventanita.cs');

  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-compacta-'));
  t.after(() => {
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const prep = prepararVentanita({ casa: tmpCasa });
  assert.equal(prep.ok, true, prep.motivo || 'prepararVentanita falló');

  const capturar = (nombreArchivo, datos, dirRecursos) => {
    const fDatos = path.join(tmpCasa, `${nombreArchivo}.json`);
    const fPng = path.join(tmpCasa, `${nombreArchivo}.png`);
    fs.writeFileSync(fDatos, JSON.stringify(datos), 'utf8');
    const r = spawnSync(prep.exe, ['--captura', fPng, fDatos, '--recursos', dirRecursos], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15_000,
      env: entornoVentanita(),
    });
    assert.equal(r.status, 0, r.stderr || r.stdout || `falló --captura (${nombreArchivo})`);
    const png = fs.readFileSync(fPng);
    assert.deepEqual(png.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    return { ancho: png.readUInt32BE(16), alto: png.readUInt32BE(20) };
  };

  const baseDatos = {
    animacion: 'trabajando',
    nombre: 'Sesión de prueba',
    titulo: 'Gemini está chambeando',
    detalle: 'Probando la barra superior.',
    meta: 'Link · neon-medium · 1 min',
    atencion: false,
  };

  const normal = capturar('normal', baseDatos, prep.recursos);
  const compacta = capturar('compacta', { ...baseDatos, compacta: true }, prep.recursos);

  assert.equal(normal.ancho, 260);
  assert.equal(compacta.ancho, 260);
  assert.equal(compacta.alto, 36, `Alto compacto esperado 36 (32 barra + 4 borde), obtenido ${compacta.alto}`);
  assert.ok(normal.alto > compacta.alto + 160, `La captura normal (${normal.alto}) debe ser mucho más alta que la compacta (${compacta.alto})`);

  // Sin icono-192.png en la carpeta de recursos, la barra se dibuja sin error
  const dirSinIcono = path.join(tmpCasa, 'recursos-sin-icono');
  fs.mkdirSync(dirSinIcono, { recursive: true });
  const sinIcono = capturar('compacta-sin-icono', { ...baseDatos, compacta: true }, dirSinIcono);
  assert.equal(sinIcono.ancho, 260);
  assert.equal(sinIcono.alto, 36);
});
