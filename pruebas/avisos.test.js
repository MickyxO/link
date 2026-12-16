import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describirPeticion, escaparInvisibles } from '../panel/avisos.mjs';
import { leerSesionesVivas } from '../panel/sesiones-vivas.mjs';
import { datosVentanita } from '../panel/ventanita.mjs';
import { crearServidor } from '../panel/servidor.mjs';
import { guardarJson } from '../scripts/datos.mjs';

const DIR_PRUEBAS = path.dirname(fileURLToPath(import.meta.url));
const AVISO_SCRIPT = path.resolve(DIR_PRUEBAS, '..', 'scripts', 'aviso.mjs');
const LINK_SCRIPT = path.resolve(DIR_PRUEBAS, '..', 'scripts', 'link.mjs');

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

function obtenerPidMuerto() {
  const r = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { windowsHide: true });
  return r.pid;
}

function pedirHttp(puerto, { metodo = 'GET', ruta = '/', cabeceras = {}, cuerpo = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const buf = cuerpo === undefined
      ? null
      : (Buffer.isBuffer(cuerpo) ? cuerpo : Buffer.from(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), 'utf8'));
    const headers = {
      Host: `127.0.0.1:${puerto}`,
      ...(buf !== null ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length } : {}),
      ...cabeceras,
    };
    const req = http.request({
      hostname: '127.0.0.1',
      port: puerto,
      method: metodo,
      path: ruta,
      headers,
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
    if (buf !== null) req.write(buf);
    req.end();
  });
}

async function esperarHasta(condicion, topeMs = 3000) {
  const limite = Date.now() + topeMs;
  let ultimo = null;
  while (Date.now() < limite) {
    ultimo = await condicion();
    if (ultimo) return ultimo;
    await new Promise((r) => setTimeout(r, 20));
  }
  return ultimo;
}

function ejecutarAvisoReal(puerto, payload) {
  return new Promise((resolve, reject) => {
    const inicio = Date.now();
    const hijo = spawn(process.execPath, [AVISO_SCRIPT], {
      env: { ...process.env, LINK_PUERTO: String(puerto) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    hijo.stdout.setEncoding('utf8');
    hijo.stderr.setEncoding('utf8');
    hijo.stdout.on('data', (t) => { stdout += t; });
    hijo.stderr.on('data', (t) => { stderr += t; });
    hijo.on('error', reject);
    hijo.on('close', (codigo) => {
      resolve({ codigo, stdout, stderr, ms: Date.now() - inicio });
    });
    hijo.stdin.end(typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8');
  });
}

function escribirSesion(dir, datos) {
  const pid = datos.pid ?? process.pid;
  guardarJson(path.join(dir, `${pid}.json`), {
    pid,
    sessionId: '11111111-1111-4111-8111-111111111111',
    cwd: 'C:/proyectos/demo',
    name: 'Sesión Demo',
    kind: 'interactive',
    entrypoint: 'cli',
    status: 'waiting',
    waitingFor: 'permission prompt',
    statusUpdatedAt: Date.now(),
    ...datos,
  });
}

async function crearEntornoServidor(t, opcionesServidor = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-avisos-test-'));
  const home = path.join(base, 'home');
  const sesiones = path.join(base, 'sesiones');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(sesiones, { recursive: true });

  const prevHome = process.env.LINK_HOME;
  const prevSes = process.env.LINK_SESIONES_DIR;
  process.env.LINK_HOME = home;
  process.env.LINK_SESIONES_DIR = sesiones;

  const servidor = crearServidor({
    puerto: 0,
    autoMedir: false,
    autoCuota: false,
    sinLanzar: true,
    ...opcionesServidor,
  });

  t.after(async () => {
    await servidor.cerrar();
    if (prevHome === undefined) delete process.env.LINK_HOME;
    else process.env.LINK_HOME = prevHome;
    if (prevSes === undefined) delete process.env.LINK_SESIONES_DIR;
    else process.env.LINK_SESIONES_DIR = prevSes;
    fs.rmSync(base, { recursive: true, force: true });
  });

  const puerto = await servidor.iniciar();
  return { base, home, sesiones, servidor, puerto };
}

test('describirPeticion: herramientas, caracteres de dirección/control/invisibles y tope de 6000', { timeout: 30000 }, () => {
  // Bash con caracteres de dirección (RLO U+202E), invisibles (U+200B, U+FEFF), control (\r, \x07) y conserva \n y \t
  const bidi = describirPeticion('Bash', {
    command: 'echo \u202Ehola\u2066mundo\u200B\uFEFF\r\x07\n\tlínea2',
    description: 'Prueba \u202Esegura',
  });
  assert.equal(bidi.tipo, 'permiso');
  assert.equal(bidi.titulo, '¿Le doy permiso?');
  assert.equal(bidi.puedeAprobar, true);
  assert.deepEqual(bidi.preguntas, []);
  assert.equal(bidi.cuerpo, 'echo \\u202ehola\\u2066mundo\\u200b\\ufeff\\u000d\\u0007\n\tlínea2');
  assert.equal(bidi.detalle, 'Quiere ejecutar un comando: Prueba \\u202esegura');

  // PowerShell (ignora timeout; muestra datos extra debajo con escape y tope)
  const ps = describirPeticion('PowerShell', { command: 'Get-Date', timeout: 5000 });
  assert.equal(ps.detalle, 'Quiere ejecutar un comando');
  assert.equal(ps.cuerpo, 'Get-Date');

  const bashExtras = describirPeticion('Bash', {
    command: 'npm test',
    description: 'Correr pruebas',
    timeout: 120000,
    run_in_background: true,
    dangerouslyDisableSandbox: true,
    opciones: { modo: 'a\u202eb' },
  });
  assert.equal(
    bashExtras.cuerpo,
    'npm test\n\nrun_in_background: true\ndangerouslyDisableSandbox: true\nopciones: {"modo":"a\\u202eb"}',
  );
  assert.equal(bashExtras.puedeAprobar, true);

  const bashExtraLargo = describirPeticion('Bash', {
    command: 'echo ok',
    extra: 'q'.repeat(6100),
  });
  assert.equal(bashExtraLargo.puedeAprobar, false);
  assert.ok(bashExtraLargo.cuerpo.length <= 6000);
  assert.ok(bashExtraLargo.cuerpo.includes('Es muy largo: revísalo en la terminal.'));

  // Write
  const write = describirPeticion('Write', { file_path: 'src/a.js', content: 'export const x = 1;' });
  assert.equal(write.detalle, 'Quiere crear un archivo');
  assert.equal(write.cuerpo, 'src/a.js\n\nexport const x = 1;');

  // Edit con - y +
  const edit = describirPeticion('Edit', {
    file_path: 'src/a.js',
    old_string: 'const a = 1;\nconst b = 2;',
    new_string: 'const a = 10;\nconst b = 20;',
  });
  assert.equal(edit.detalle, 'Quiere cambiar un archivo');
  assert.equal(edit.cuerpo, 'src/a.js\n- const a = 1;\n- const b = 2;\n+ const a = 10;\n+ const b = 20;');

  // WebFetch
  const web = describirPeticion('WebFetch', { url: 'https://ejemplo.com/doc' });
  assert.equal(web.detalle, 'Quiere abrir una página');
  assert.equal(web.cuerpo, 'https://ejemplo.com/doc');

  // Otra herramienta -> nombre y JSON con sangría
  const otra = describirPeticion('MiHerramienta', { clave: 'valor' });
  assert.equal(otra.detalle, 'Quiere usar MiHerramienta');
  assert.equal(otra.cuerpo, 'MiHerramienta\n{\n  "clave": "valor"\n}');

  // AskUserQuestion
  const preg = describirPeticion('AskUserQuestion', {
    questions: [{
      question: '¿Qué color?',
      options: [{ label: 'Rojo', description: 'Color vivo' }],
      multiSelect: true,
    }],
  });
  assert.equal(preg.tipo, 'pregunta');
  assert.equal(preg.titulo, 'Claude te pregunta');
  assert.equal(preg.cuerpo, '');
  assert.deepEqual(preg.preguntas, [{
    pregunta: '¿Qué color?',
    opciones: [{ etiqueta: 'Rojo', descripcion: 'Color vivo' }],
    varias: true,
  }]);

  // Más de 6000 caracteres -> se corta, avisa y puedeAprobar: false
  const largo = describirPeticion('Bash', { command: 'x'.repeat(6500) });
  assert.equal(largo.puedeAprobar, false);
  assert.ok(largo.cuerpo.length <= 6000);
  assert.ok(largo.cuerpo.includes('Es muy largo: revísalo en la terminal.'));

  // Exactamente 6000 caracteres -> puedeAprobar: true
  const exacto = describirPeticion('Bash', { command: 'y'.repeat(6000) });
  assert.equal(exacto.puedeAprobar, true);
  assert.equal(exacto.cuerpo.length, 6000);

  // escaparInvisibles conserva \n y \t
  assert.equal(escaparInvisibles('a\tb\nc\u202ed'), 'a\tb\nc\\u202ed');
});

test('leerSesionesVivas filtra interactivas CLI vivas, ignora dañadas/muertas y nunca lee .key', { timeout: 30000 }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-sesiones-vivas-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const pidMuerto = obtenerPidMuerto();

  // Sesión viva más vieja
  fs.writeFileSync(path.join(dir, '1001.json'), JSON.stringify({
    pid: 1001,
    sessionId: 'aaaa1111-1111-4111-8111-111111111111',
    cwd: 'C:/proj/vieja',
    name: 'Vieja',
    kind: 'interactive',
    entrypoint: 'cli',
    status: 'idle',
    statusUpdatedAt: 1000,
  }));

  // Sesión viva más nueva (ISO string)
  fs.writeFileSync(path.join(dir, '1002.json'), JSON.stringify({
    pid: 1002,
    sessionId: 'bbbb2222-2222-4222-8222-222222222222',
    cwd: 'C:/proj/nueva',
    name: 'Nueva',
    kind: 'interactive',
    entrypoint: 'cli',
    status: 'idle',
    statusUpdatedAt: new Date(5000).toISOString(),
  }));

  // Sesión con proceso muerto
  fs.writeFileSync(path.join(dir, `${pidMuerto}.json`), JSON.stringify({
    pid: pidMuerto,
    sessionId: 'cccc3333-3333-4333-8333-333333333333',
    name: 'Muerta',
    kind: 'interactive',
    entrypoint: 'cli',
    status: 'idle',
    statusUpdatedAt: 9000,
  }));

  // Sesión no interactiva y otra con entrypoint distinto
  fs.writeFileSync(path.join(dir, '1003.json'), JSON.stringify({
    pid: 1003,
    sessionId: 'dddd4444-4444-4444-8444-444444444444',
    kind: 'background',
    entrypoint: 'cli',
    status: 'busy',
  }));
  fs.writeFileSync(path.join(dir, '1004.json'), JSON.stringify({
    pid: 1004,
    sessionId: 'eeee5555-5555-4555-8555-555555555555',
    kind: 'interactive',
    entrypoint: 'ide',
    status: 'idle',
  }));

  // Archivo dañado y archivo .key (nunca debe leerse)
  fs.writeFileSync(path.join(dir, '1005.json'), '{ roto');
  fs.writeFileSync(path.join(dir, '1002.key'), 'SECRETO_QUE_NO_SE_DEBE_LEER');

  const vivos = new Set([1001, 1002, 1003, 1004, 1005]);
  const sesiones = leerSesionesVivas({ dir, estaVivo: (pid) => vivos.has(pid) });
  assert.deepEqual(sesiones.map((s) => s.nombre), ['Nueva', 'Vieja']);

  // Con process.kill real: proceso muerto se descarta y process.pid pasa
  fs.writeFileSync(path.join(dir, `${process.pid}.json`), JSON.stringify({
    pid: process.pid,
    sessionId: 'ffff6666-6666-4666-8666-666666666666',
    name: 'Actual',
    kind: 'interactive',
    entrypoint: 'cli',
    status: 'busy',
    statusUpdatedAt: 8000,
  }));
  const reales = leerSesionesVivas({ dir });
  assert.ok(reales.some((s) => s.pid === process.pid));
  assert.equal(reales.some((s) => s.pid === pidMuerto), false);
});

test('datosVentanita: prioridades, destinos ordenados y sugerida solo si el job aprobado está idle', { timeout: 30000 }, () => {
  const sesIdleVieja = { sessionId: 's-vieja', name: 'Vieja', status: 'idle', statusUpdatedAt: 1000 };
  const sesIdleNueva = { sessionId: 's-nueva', name: 'Nueva', status: 'idle', statusUpdatedAt: 5000 };
  const sesBusy = { sessionId: 's-busy', name: 'Ocupada', status: 'busy', statusUpdatedAt: 4000 };
  const sesWait = { sessionId: 's-wait', name: 'Esperando', status: 'waiting', statusUpdatedAt: 3000 };

  const estadoAprobado = {
    proyectos: [{ id: 'link', nombre: 'Link' }],
    encargos: [{ id: 'link-015', proyecto: 'link', titulo: 'Avisos', estado: 'aprobado', espera: 'integrar', vivo: false, sesion: { id: 's-vieja' } }],
    mensaje: {
      encargo: 'link-015',
      mensaje: 'Ya revisé «Avisos». ¿Lo paso a tu proyecto?',
      enfoque: 'Link · Avisos',
      animacion: 'esperando',
      etiqueta: 'Ya quedó, ¿lo integro?',
    },
  };

  // Aprobado + sesión creadora idle -> sugerida exacta y destinos con la más reciente primero
  const conSugerida = datosVentanita(estadoAprobado, { sesiones: [sesIdleVieja, sesIdleNueva, sesBusy] });
  assert.equal(conSugerida.animacion, 'esperando');
  assert.equal(conSugerida.titulo, 'Ya quedó, ¿lo integro?');
  assert.equal(conSugerida.peticion, null);
  assert.deepEqual(conSugerida.mensaje, {
    destinos: [
      { id: 's-nueva', nombre: 'Nueva' },
      { id: 's-vieja', nombre: 'Vieja' },
    ],
    sugerida: {
      sesion: 's-vieja',
      boton: 'Sí, intégralo',
      texto: 'Sí, integra el job link-015.',
    },
  });

  // Si la sesión del job está busy, sugerida es null aunque haya otra idle
  const sinSugerida = datosVentanita(estadoAprobado, {
    sesiones: [{ ...sesIdleVieja, status: 'busy' }, sesIdleNueva],
  });
  assert.equal(sinSugerida.mensaje.sugerida, null);

  // Sesión waiting sin petición gana sobre job vivo o aprobado y deja sugerida en null
  const esperaSinPet = datosVentanita(estadoAprobado, { sesiones: [sesWait, sesIdleVieja, sesIdleNueva] });
  assert.equal(esperaSinPet.animacion, 'esperando');
  assert.equal(esperaSinPet.titulo, 'Claude te necesita');
  assert.equal(esperaSinPet.detalle, 'Abre la terminal para contestarle.');
  assert.equal(esperaSinPet.atencion, true);
  assert.equal(esperaSinPet.peticion, null);
  assert.equal(esperaSinPet.mensaje.destinos.length, 2);
  assert.equal(esperaSinPet.mensaje.sugerida, null);

  // Job vivo -> sugerida es null aunque haya un job aprobado cuya sesión esté idle
  const conJobVivo = datosVentanita({
    proyectos: [{ id: 'link', nombre: 'Link' }],
    encargos: [
      { id: 'link-015', proyecto: 'link', titulo: 'Avisos', estado: 'aprobado', espera: 'integrar', vivo: false, sesion: { id: 's-vieja' } },
      { id: 'link-016', proyecto: 'link', titulo: 'Otro', estado: 'trabajando', vivo: true, modeloActual: 'gemini-4-neon-low', segundos: 30, sesion: { id: 's-vieja' } },
    ],
    mensaje: {
      encargo: 'link-016',
      mensaje: 'Gemini trabajando',
      enfoque: 'Link · Otro',
      animacion: 'trabajando',
      etiqueta: 'Gemini está chambeando',
    },
  }, { sesiones: [sesIdleVieja] });
  assert.equal(conJobVivo.titulo, 'Gemini está chambeando');
  assert.equal(conJobVivo.mensaje.sugerida, null);

  // Claude está analizando -> sugerida es null aunque haya sesión idle
  const ocupadoConIdle = datosVentanita({
    proyectos: [{ id: 'link', nombre: 'Link' }],
    encargos: [{ id: 'link-015', proyecto: 'link', titulo: 'Avisos', estado: 'aprobado', espera: 'integrar', vivo: false, sesion: { id: 's-vieja' } }],
    mensaje: {
      encargo: 'link-015',
      mensaje: 'Todo tranquilo',
      enfoque: 'Link',
      animacion: 'reposo',
      etiqueta: 'Todo bien por aquí',
    },
  }, { sesiones: [sesBusy, sesIdleVieja] });
  assert.equal(ocupadoConIdle.titulo, 'Claude está analizando');
  assert.equal(ocupadoConIdle.mensaje.sugerida, null);

  // Petición gana sobre todo y deja mensaje en null
  const conPeticion = datosVentanita(estadoAprobado, {
    sesiones: [sesWait, sesIdleNueva],
    peticion: {
      id: 'uuid-1',
      tipo: 'permiso',
      titulo: '¿Le doy permiso?',
      detalle: 'Quiere ejecutar un comando',
      meta: 'Esperando',
      cuerpo: 'mkdir x',
      puedeAprobar: true,
      preguntas: [],
    },
  });
  assert.equal(conPeticion.animacion, 'esperando');
  assert.equal(conPeticion.titulo, '¿Le doy permiso?');
  assert.equal(conPeticion.mensaje, null);
  assert.deepEqual(conPeticion.peticion, {
    id: 'uuid-1',
    tipo: 'permiso',
    cuerpo: 'mkdir x',
    puedeAprobar: true,
    preguntas: [],
  });

  // Sesión busy gana sobre reposo, pero no sobre error (mareado)
  const ocupado = datosVentanita({ mensaje: null, proyectos: [], encargos: [] }, { sesiones: [sesBusy] });
  assert.equal(ocupado.titulo, 'Claude está analizando');
  assert.equal(ocupado.detalle, 'Ocupada');
  assert.ok(['pensando', 'trabajando'].includes(ocupado.animacion));
  assert.equal(ocupado.mensaje, null);

  const errorLink = datosVentanita({
    mensaje: { animacion: 'mareado', etiqueta: 'Algo se atoró, ¿lo vemos?', mensaje: 'Falló', enfoque: 'Link' },
    proyectos: [],
    encargos: [],
  }, { sesiones: [sesBusy] });
  assert.equal(errorLink.animacion, 'mareado');
  assert.equal(errorLink.titulo, 'Algo se atoró, ¿lo vemos?');
});

test('aviso.mjs como proceso real: sí, no, pregunta y panel apagado (< 2 s, código 0, sin salida)', { timeout: 30000 }, async (t) => {
  // 1) Panel apagado -> termina en menos de 2 s, código 0, sin salida
  const puertoApagado = await puertoLibre();
  const apagado = await ejecutarAvisoReal(puertoApagado, {
    session_id: 'sess-apagado',
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    tool_input: { command: 'echo hola' },
  });
  assert.equal(apagado.codigo, 0);
  assert.equal(apagado.stdout, '');
  assert.ok(apagado.ms < 2000, `Tardó ${apagado.ms} ms, debía ser < 2000 ms`);

  // 2) Con panel encendido: sí, no y pregunta
  const { puerto, sesiones } = await crearEntornoServidor(t);
  const sid = '11111111-1111-4111-8111-111111111111';
  escribirSesion(sesiones, { sessionId: sid, name: 'Link', status: 'waiting' });

  // Sí
  const pSi = ejecutarAvisoReal(puerto, {
    session_id: sid,
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    tool_input: { command: 'mkdir x' },
  });
  const vSi = await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita?visible=1' });
    return r.json?.peticion ? r.json : null;
  });
  assert.ok(vSi?.peticion);
  assert.equal(vSi.peticion.tipo, 'permiso');
  assert.equal(vSi.peticion.cuerpo, 'mkdir x');
  assert.equal(vSi.peticion.puedeAprobar, true);

  const rSi = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: vSi.peticion.id, decision: 'si' },
  });
  assert.equal(rSi.status, 200);
  assert.deepEqual(rSi.json, { ok: true });

  const outSi = await pSi;
  assert.equal(outSi.codigo, 0);
  assert.deepEqual(JSON.parse(outSi.stdout), {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'allow' },
    },
  });

  // No
  const pNo = ejecutarAvisoReal(puerto, {
    session_id: sid,
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    tool_input: { command: 'rm -rf temp' },
  });
  const vNo = await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita?visible=1' });
    return r.json?.peticion ? r.json : null;
  });
  const rNo = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: vNo.peticion.id, decision: 'no' },
  });
  assert.equal(rNo.status, 200);

  const outNo = await pNo;
  assert.equal(outNo.codigo, 0);
  assert.deepEqual(JSON.parse(outNo.stdout), {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: {
        behavior: 'deny',
        message: 'El usuario dijo que no desde la ventanita. Espera sus indicaciones.',
        interrupt: true,
      },
    },
  });

  // Pregunta (PreToolUse de AskUserQuestion con ventana visible)
  await pedirHttp(puerto, { ruta: '/api/ventanita?visible=1' });
  const toolInputPregunta = {
    questions: [
      {
        question: '¿Qué color?',
        header: 'Color',
        options: [
          { label: 'Rojo', description: 'Intenso' },
          { label: 'Azul', description: 'Sereno' },
        ],
        multiSelect: true,
      },
    ],
  };
  const pPreg = ejecutarAvisoReal(puerto, {
    session_id: sid,
    hook_event_name: 'PreToolUse',
    tool_name: 'AskUserQuestion',
    tool_input: toolInputPregunta,
  });
  const vPreg = await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita?visible=1' });
    return r.json?.peticion ? r.json : null;
  });
  assert.equal(vPreg.peticion.tipo, 'pregunta');
  assert.equal(vPreg.peticion.cuerpo, '');
  assert.equal(vPreg.peticion.preguntas.length, 1);

  const rPreg = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: vPreg.peticion.id, decision: 'si' },
  });
  assert.equal(rPreg.status, 400);

  const rPregVacia = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: vPreg.peticion.id, respuestas: { '¿Qué color?': '   ' } },
  });
  assert.equal(rPregVacia.status, 400);

  const rPregExtra = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: vPreg.peticion.id, respuestas: { '¿Qué color?': 'Rojo', Otra: 'x' } },
  });
  assert.equal(rPregExtra.status, 400);

  const rPregLarga = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: vPreg.peticion.id, respuestas: { '¿Qué color?': 'a'.repeat(2001) } },
  });
  assert.equal(rPregLarga.status, 400);

  const rPregOk = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: vPreg.peticion.id, respuestas: { '¿Qué color?': 'Rojo, Azul' } },
  });
  assert.equal(rPregOk.status, 200);

  const outPreg = await pPreg;
  assert.equal(outPreg.codigo, 0);
  assert.deepEqual(JSON.parse(outPreg.stdout), {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      updatedInput: {
        ...toolInputPregunta,
        answers: { '¿Qué color?': 'Rojo, Azul' },
      },
    },
  });
});

test('seguridad, validaciones, doble respuesta, id ajeno, puedeAprobar:false y dos peticiones sin cruzarse', { timeout: 30000 }, async (t) => {
  const { puerto, sesiones } = await crearEntornoServidor(t);
  const sid = '22222222-2222-4222-8222-222222222222';
  escribirSesion(sesiones, { sessionId: sid, name: 'Sesión A', status: 'waiting' });

  // Sin X-Link y con origen ajeno -> 403 en todas las rutas POST nuevas
  for (const ruta of ['/api/ventanita/aviso', '/api/ventanita/respuesta', '/api/ventanita/soltar', '/api/ventanita/mensaje']) {
    const sinHeader = await pedirHttp(puerto, { metodo: 'POST', ruta, cuerpo: {} });
    assert.equal(sinHeader.status, 403, `debe rechazar sin X-Link en ${ruta}`);

    const origenAjeno = await pedirHttp(puerto, {
      metodo: 'POST',
      ruta,
      cabeceras: { 'X-Link': '1', Origin: 'https://evil.example' },
      cuerpo: {},
    });
    assert.equal(origenAjeno.status, 403, `debe rechazar Origin ajeno en ${ruta}`);
  }

  // id ajeno -> 409
  const ajeno = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: '00000000-0000-4000-8000-000000000000', decision: 'si' },
  });
  assert.equal(ajeno.status, 409);
  assert.equal(ajeno.json.error, 'Eso ya se contestó o ya no está esperando.');

  // PermissionRequest de AskUserQuestion y ExitPlanMode -> salida: null enseguida
  for (const tool of ['AskUserQuestion', 'ExitPlanMode']) {
    const r = await pedirHttp(puerto, {
      metodo: 'POST',
      ruta: '/api/ventanita/aviso',
      cabeceras: { 'X-Link': '1' },
      cuerpo: { session_id: sid, hook_event_name: 'PermissionRequest', tool_name: tool, tool_input: {} },
    });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { salida: null });
  }

  // Cuerpo mayor a 1 MB en aviso -> salida: null
  const gigante = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: JSON.stringify({ session_id: sid, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'a'.repeat(1024 * 1024 + 500) } }),
  });
  assert.equal(gigante.status, 200);
  assert.deepEqual(gigante.json, { salida: null });

  // Dos peticiones a la vez sin cruzarse + contestar dos veces
  const req1 = pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { session_id: sid, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'echo uno' } },
  });
  const vista1 = await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita' });
    return r.json?.peticion ? r.json : null;
  });
  const id1 = vista1.peticion.id;

  const req2 = pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { session_id: sid, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'echo dos' } },
  });
  const vistaConDos = await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita' });
    return r.json?.meta?.includes('1 más esperando') ? r.json : null;
  });
  // Se muestra primero la más vieja
  assert.equal(vistaConDos.peticion.id, id1);
  assert.equal(vistaConDos.peticion.cuerpo, 'echo uno');

  // Tipo o valor inválido -> 400 y NO resuelve la petición
  const badDec = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: id1, decision: 'talvez' },
  });
  assert.equal(badDec.status, 400);

  const badTipo = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: id1, respuestas: { a: 'b' } },
  });
  assert.equal(badTipo.status, 400);

  // Contestar la primera con sí
  const ok1 = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: id1, decision: 'si' },
  });
  assert.equal(ok1.status, 200);

  // Contestar la primera por segunda vez -> 409 y NO se aplica a la segunda
  const doble = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: id1, decision: 'no' },
  });
  assert.equal(doble.status, 409);
  assert.equal(doble.json.error, 'Eso ya se contestó o ya no está esperando.');

  // Ahora la activa es la segunda
  const vista2 = await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita' });
    return r.json?.peticion?.cuerpo === 'echo dos' ? r.json : null;
  });
  assert.notEqual(vista2.peticion.id, id1);

  // Contestar la segunda con no
  const ok2 = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: vista2.peticion.id, decision: 'no' },
  });
  assert.equal(ok2.status, 200);

  const [res1, res2] = await Promise.all([req1, req2]);
  assert.equal(res1.json.salida.hookSpecificOutput.decision.behavior, 'allow');
  assert.equal(res2.json.salida.hookSpecificOutput.decision.behavior, 'deny');

  // puedeAprobar: false (> 6000 chars) -> sí da 409 y sigue viva hasta rechazarla con no
  const reqLargo = pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { session_id: sid, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'z'.repeat(6200) } },
  });
  const vistaLargo = await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita' });
    return r.json?.peticion ? r.json : null;
  });
  assert.equal(vistaLargo.peticion.puedeAprobar, false);

  const intentoSi = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: vistaLargo.peticion.id, decision: 'si' },
  });
  assert.equal(intentoSi.status, 409);

  const rechazoLargo = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/respuesta',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { id: vistaLargo.peticion.id, decision: 'no' },
  });
  assert.equal(rechazoLargo.status, 200);
  const resLargo = await reqLargo;
  assert.equal(resLargo.json.salida.hookSpecificOutput.decision.behavior, 'deny');
});

test('ventana no visible, soltar, contestado en la terminal y conexión cortada', { timeout: 30000 }, async (t) => {
  const { puerto, sesiones } = await crearEntornoServidor(t, {
    avisosOpciones: { intervaloRevisionMs: 50, esperaWaitingMs: 300, ventanaVisibleMs: 5000 },
  });
  const sid = '33333333-3333-4333-8333-333333333333';
  escribirSesion(sesiones, { sessionId: sid, name: 'Terminal', status: 'waiting' });

  // 1) Pregunta sin que la ventana haya pedido visible=1 -> salida: null enseguida
  const sinVisible = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: {
      session_id: sid,
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [{ question: '¿Sigues?', options: [{ label: 'Sí' }] }] },
    },
  });
  assert.equal(sinVisible.status, 200);
  assert.deepEqual(sinVisible.json, { salida: null });

  // 2) Con visible=1, soltar suelta preguntas pero NO permisos
  await pedirHttp(puerto, { ruta: '/api/ventanita?visible=1' });
  const pPermiso = pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { session_id: sid, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } },
  });
  const pPregunta = pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: {
      session_id: sid,
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [{ question: '¿Sigues?', options: [{ label: 'Sí' }] }] },
    },
  });

  await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita?visible=1' });
    return r.json?.meta?.includes('1 más esperando');
  });

  const rSoltar = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/soltar',
    cabeceras: { 'X-Link': '1' },
    cuerpo: {},
  });
  assert.equal(rSoltar.status, 200);
  assert.deepEqual(rSoltar.json, { ok: true });

  const resPregSoltada = await pPregunta;
  assert.deepEqual(resPregSoltada.json, { salida: null });

  // Tras soltar se olvida visible=1: una pregunta que llega enseguida sale con salida: null
  const pregTrasSoltar = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: {
      session_id: sid,
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [{ question: '¿Otra?', options: [{ label: 'Sí' }] }] },
    },
  });
  assert.equal(pregTrasSoltar.status, 200);
  assert.deepEqual(pregTrasSoltar.json, { salida: null });

  // El permiso sigue vivo; ahora el usuario contesta en la terminal (status pasa de waiting a busy)
  const siguePermiso = await pedirHttp(puerto, { ruta: '/api/ventanita' });
  assert.equal(siguePermiso.json.peticion?.tipo, 'permiso');

  escribirSesion(sesiones, { sessionId: sid, name: 'Terminal', status: 'busy' });
  const resContestadoTerminal = await pPermiso;
  assert.deepEqual(resContestadoTerminal.json, { salida: null });

  // 3) Permiso que nunca llega a waiting se suelta tras esperaWaitingMs
  const pNuncaWait = pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { session_id: sid, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'pwd' } },
  });
  const resNuncaWait = await pNuncaWait;
  assert.deepEqual(resNuncaWait.json, { salida: null });

  // 4) Conexión cortada libera la petición
  escribirSesion(sesiones, { sessionId: sid, name: 'Terminal', status: 'waiting' });
  const cuerpoCorte = Buffer.from(JSON.stringify({
    session_id: sid,
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    tool_input: { command: 'echo corte' },
  }));
  const reqCortada = http.request({
    hostname: '127.0.0.1',
    port: puerto,
    method: 'POST',
    path: '/api/ventanita/aviso',
    headers: {
      Host: `127.0.0.1:${puerto}`,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': cuerpoCorte.length,
      'X-Link': '1',
    },
  });
  reqCortada.on('error', () => { /* esperado al destruir */ });
  reqCortada.end(cuerpoCorte);

  const vistaCorte = await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita' });
    return r.json?.peticion?.cuerpo === 'echo corte' ? r.json : null;
  });
  assert.ok(vistaCorte?.peticion);

  reqCortada.destroy();
  const limpia = await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita' });
    return r.json?.peticion === null;
  });
  assert.equal(limpia, true);

  // 5) Si la sesión desaparece (se borra el archivo), la petición se suelta con salida: null
  const pDesaparece = pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { session_id: sid, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'echo adios' } },
  });
  await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita' });
    return r.json?.peticion?.cuerpo === 'echo adios';
  });
  fs.rmSync(path.join(sesiones, `${process.pid}.json`), { force: true });
  const resDesaparece = await pDesaparece;
  assert.deepEqual(resDesaparece.json, { salida: null });
});

test('POST /api/ventanita/mensaje: rechaza ocupada sin lanzar, valida texto, errores y confirmación', { timeout: 30000 }, async (t) => {
  const llamadas = [];
  let modo = 'ok';
  let liberarBloqueo = null;

  const { puerto, sesiones } = await crearEntornoServidor(t, {
    esperaConfirmacionMensajeMs: 300,
    escribirEnConsola: async ({ pid, texto }) => {
      llamadas.push({ pid, texto });
      if (modo === 'bloquear') {
        await new Promise((r) => { liberarBloqueo = r; });
        escribirSesion(sesiones, { sessionId: sidIdle, name: 'Libre', status: 'busy' });
        return { ok: true };
      }
      if (modo === 'borrador') return { ok: false, motivo: 'borrador' };
      if (modo === 'sin-consola') return { ok: false, motivo: 'sin-consola' };
      if (modo === 'no-confirma') return { ok: true };
      escribirSesion(sesiones, { sessionId: sidIdle, name: 'Libre', status: 'busy' });
      return { ok: true };
    },
  });

  const sidIdle = '44444444-4444-4444-8444-444444444444';
  escribirSesion(sesiones, { sessionId: sidIdle, name: 'Libre', status: 'busy' });

  // Sesión ocupada -> 409 sin lanzar nada
  const ocupada = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/mensaje',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { sesion: sidIdle, texto: 'Hola Claude' },
  });
  assert.equal(ocupada.status, 409);
  assert.equal(ocupada.json.error, 'Claude está ocupado. Inténtalo cuando termine.');
  assert.equal(llamadas.length, 0);

  // Ahora sesión idle: texto inválido (vacío o > 2000) -> 400
  escribirSesion(sesiones, { sessionId: sidIdle, name: 'Libre', status: 'idle' });
  const vacio = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/mensaje',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { sesion: sidIdle, texto: '\n\x07  ' },
  });
  assert.equal(vacio.status, 400);

  const muyLargo = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/mensaje',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { sesion: sidIdle, texto: 'a'.repeat(2001) },
  });
  assert.equal(muyLargo.status, 400);

  // Motivo borrador
  modo = 'borrador';
  const borrador = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/mensaje',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { sesion: sidIdle, texto: 'Hola\nmundo\x07!' },
  });
  assert.equal(borrador.status, 409);
  assert.equal(borrador.json.error, 'Dejaste algo escrito en la terminal. Ábrela para no mezclarlo.');
  assert.equal(llamadas.at(-1).texto, 'Hola mundo!');

  // Otros motivos
  modo = 'sin-consola';
  const otroMotivo = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/mensaje',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { sesion: sidIdle, texto: 'Prueba' },
  });
  assert.equal(otroMotivo.status, 409);
  assert.equal(otroMotivo.json.error, 'No pude escribirle. Abre la terminal.');

  // No confirma (sigue en idle)
  modo = 'no-confirma';
  const noConfirma = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/mensaje',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { sesion: sidIdle, texto: 'Prueba' },
  });
  assert.equal(noConfirma.status, 409);
  assert.equal(noConfirma.json.error, 'No pude confirmar que le llegó. Revisa la terminal.');

  // Un solo envío a la vez + éxito al salir de idle
  modo = 'bloquear';
  const pPrimero = pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/mensaje',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { sesion: sidIdle, texto: 'Primero' },
  });
  await esperarHasta(() => Boolean(liberarBloqueo));
  const segundoConcurrente = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/mensaje',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { sesion: sidIdle, texto: 'Segundo' },
  });
  assert.equal(segundoConcurrente.status, 409);

  liberarBloqueo();
  const resPrimero = await pPrimero;
  assert.equal(resPrimero.status, 200);
  assert.deepEqual(resPrimero.json, { ok: true });
});

test('link.mjs avisos: --activar dos veces no duplica, conserva hooks ajenos, --quitar restaura y JSON dañado queda intacto', { timeout: 30000 }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-avisos-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const fAjustes = path.join(dir, 'settings.json');
  const fRespaldo = `${fAjustes}.link-respaldo`;
  const env = { ...process.env, LINK_HOME: path.join(dir, 'home'), LINK_AJUSTES_CLAUDE: fAjustes };

  const correr = (args) => spawnSync(process.execPath, [LINK_SCRIPT, 'avisos', ...args], {
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10_000,
  });

  const inicial = {
    theme: 'dark',
    hooks: {
      PreToolUse: [
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo ajeno' }] },
      ],
      Stop: [
        { hooks: [{ type: 'command', command: 'echo fin' }] },
      ],
    },
  };
  fs.writeFileSync(fAjustes, JSON.stringify(inicial, null, 2), 'utf8');

  // Estado inicial
  const est0 = correr([]);
  assert.equal(est0.status, 0);
  assert.match(est0.stdout, /desactivados/i);

  // Activar primera vez
  const act1 = correr(['--activar']);
  assert.equal(act1.status, 0, act1.stderr);
  assert.ok(fs.existsSync(fRespaldo), 'Debe guardar settings.json.link-respaldo');
  assert.deepEqual(JSON.parse(fs.readFileSync(fRespaldo, 'utf8')), inicial);

  const despues1 = JSON.parse(fs.readFileSync(fAjustes, 'utf8'));
  const rutaEsperada = `node "${AVISO_SCRIPT.replaceAll('\\', '/')}"`;
  assert.equal(despues1.theme, 'dark');
  assert.deepEqual(despues1.hooks.Stop, inicial.hooks.Stop);
  assert.equal(despues1.hooks.PermissionRequest.length, 1);
  assert.equal(despues1.hooks.PermissionRequest[0].matcher, undefined);
  assert.deepEqual(despues1.hooks.PermissionRequest[0].hooks, [{ type: 'command', command: rutaEsperada, timeout: 3600 }]);
  assert.equal(despues1.hooks.PreToolUse.length, 2);
  assert.deepEqual(despues1.hooks.PreToolUse[0], inicial.hooks.PreToolUse[0]);
  assert.equal(despues1.hooks.PreToolUse[1].matcher, 'AskUserQuestion');
  assert.deepEqual(despues1.hooks.PreToolUse[1].hooks, [{ type: 'command', command: rutaEsperada, timeout: 330 }]);

  // Activar segunda vez no duplica
  const act2 = correr(['--activar']);
  assert.equal(act2.status, 0, act2.stderr);
  const despues2 = JSON.parse(fs.readFileSync(fAjustes, 'utf8'));
  assert.deepEqual(despues2, despues1);

  // Estado activo
  const est1 = correr([]);
  assert.equal(est1.status, 0);
  assert.match(est1.stdout, /activados/i);

  // Quitar deja el archivo como estaba
  const quitar = correr(['--quitar']);
  assert.equal(quitar.status, 0, quitar.stderr);
  const trasQuitar = JSON.parse(fs.readFileSync(fAjustes, 'utf8'));
  assert.deepEqual(trasQuitar, inicial);

  // También deja igual un archivo sin clave hooks previa
  const fSinHooks = path.join(dir, 'sin-hooks.json');
  fs.writeFileSync(fSinHooks, JSON.stringify({ theme: 'light' }, null, 2), 'utf8');
  const envSinHooks = { ...env, LINK_AJUSTES_CLAUDE: fSinHooks };
  assert.equal(spawnSync(process.execPath, [LINK_SCRIPT, 'avisos', '--activar'], { env: envSinHooks, windowsHide: true }).status, 0);
  assert.equal(spawnSync(process.execPath, [LINK_SCRIPT, 'avisos', '--quitar'], { env: envSinHooks, windowsHide: true }).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(fSinHooks, 'utf8')), { theme: 'light' });

  // JSON dañado queda intacto y devuelve error
  const fDanado = path.join(dir, 'danado.json');
  const contenidoDanado = '{ "hooks": [ roto ';
  fs.writeFileSync(fDanado, contenidoDanado, 'utf8');
  const resDanado = spawnSync(process.execPath, [LINK_SCRIPT, 'avisos', '--activar'], {
    env: { ...env, LINK_AJUSTES_CLAUDE: fDanado },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10_000,
  });
  assert.notEqual(resDanado.status, 0);
  assert.match(resDanado.stderr, /no se tocó nada/i);
  assert.equal(fs.readFileSync(fDanado, 'utf8'), contenidoDanado);
  assert.equal(fs.existsSync(`${fDanado}.link-respaldo`), false);
});
