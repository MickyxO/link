import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { crearMapaVentanas } from '../panel/ventanas.mjs';
import { crearGestorAvisos } from '../panel/avisos.mjs';
import { datosDeSesion } from '../panel/ventanita.mjs';
import { crearServidor } from '../panel/servidor.mjs';
import { guardarJson } from '../scripts/datos.mjs';

const DIR_PRUEBAS = path.dirname(fileURLToPath(import.meta.url));
const LINK_SCRIPT = path.resolve(DIR_PRUEBAS, '..', 'scripts', 'link.mjs');

function pedirHttp(puerto, { metodo = 'GET', ruta = '/', cabeceras = {}, cuerpo = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const buf = cuerpo === undefined
      ? null
      : Buffer.from(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), 'utf8');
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

function esperarMicrotareas() {
  return new Promise((r) => setImmediate(r));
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

test('crearMapaVentanas: caché, vigencia, pid nuevo, fallo, olvido y una consulta a la vez', async () => {
  let tiempo = 10_000;
  let llamadas = 0;
  let resolverPendiente = null;
  let modo = 'ok';
  let respuestas = { 101: '526534' };

  const mapa = crearMapaVentanas({
    ahora: () => tiempo,
    vigenciaMs: 15_000,
    preguntar: (pids) => {
      llamadas++;
      if (modo === 'fallar') return Promise.reject(new Error('fallo'));
      if (modo === 'pendiente') {
        return new Promise((resolve) => {
          resolverPendiente = () => resolve({ ...respuestas });
        });
      }
      const res = {};
      for (const p of pids) {
        if (Object.hasOwn(respuestas, p)) res[String(p)] = respuestas[p];
        else res[String(p)] = null;
      }
      return Promise.resolve(res);
    },
  });

  // Al inicio no conoce nada y responde al instante con null
  assert.equal(mapa.ventanaDe(101), null);
  mapa.actualizar([101]);
  assert.equal(mapa.ventanaDe(101), null);
  assert.equal(llamadas, 1);

  await esperarMicrotareas();
  assert.equal(mapa.ventanaDe(101), '526534');

  // Mientras está vigente no vuelve a preguntar
  tiempo += 5_000;
  mapa.actualizar([101]);
  assert.equal(llamadas, 1);

  // Al aparecer un pid nuevo, pregunta (ya pasaron > 2 s)
  respuestas = { 101: '526534', 202: '888111' };
  mapa.actualizar([101, 202]);
  assert.equal(llamadas, 2);
  await esperarMicrotareas();
  assert.equal(mapa.ventanaDe(101), '526534');
  assert.equal(mapa.ventanaDe(202), '888111');

  // Respeta máximo una pregunta cada 2 s aunque aparezca pid nuevo enseguida
  tiempo += 500;
  mapa.actualizar([101, 202, 303]);
  assert.equal(llamadas, 2);

  // Pasados 2 s ya pregunta por el nuevo pid
  tiempo += 2_000;
  respuestas = { 101: '526534', 202: '888111', 303: null };
  mapa.actualizar([101, 202, 303]);
  assert.equal(llamadas, 3);
  await esperarMicrotareas();
  assert.equal(mapa.ventanaDe(303), null);

  // Olvida los pids que ya no están
  mapa.actualizar([101]);
  assert.equal(mapa.ventanaDe(101), '526534');
  assert.equal(mapa.ventanaDe(202), null);

  // Pasada la vigencia vuelve a preguntar y si falla conserva lo anterior
  tiempo += 16_000;
  modo = 'fallar';
  mapa.actualizar([101]);
  assert.equal(llamadas, 4);
  await esperarMicrotareas();
  assert.equal(mapa.ventanaDe(101), '526534');

  // Una sola pregunta a la vez
  tiempo += 3_000;
  modo = 'pendiente';
  respuestas = { 101: '999000' };
  mapa.actualizar([101]);
  assert.equal(llamadas, 5);
  tiempo += 5_000;
  mapa.actualizar([101]);
  assert.equal(llamadas, 5);

  resolverPendiente();
  await esperarMicrotareas();
  assert.equal(mapa.ventanaDe(101), '999000');
});

test('avisos por sesión: visibilidad aislada, soltar una sin soltar otra y peticionActual por sesión', async () => {
  let tiempo = 1_000;
  const sesiones = [
    { sessionId: 'Ses-A', nombre: 'Terminal A', status: 'waiting' },
    { sessionId: 'Ses-B', nombre: 'Terminal B', status: 'waiting' },
  ];
  const gestor = crearGestorAvisos({
    ahora: () => tiempo,
    leerSesiones: () => sesiones,
    intervaloRevisionMs: 60_000,
  });

  // Solo Ses-A visible (sin distinguir mayúsculas)
  gestor.marcarVisible(['ses-a']);
  assert.equal(gestor.ventanaVisible('SES-A'), true);
  assert.equal(gestor.ventanaVisible('ses-b'), false);

  const pregunta = (sid, texto) => ({
    session_id: sid,
    hook_event_name: 'PreToolUse',
    tool_name: 'AskUserQuestion',
    tool_input: { questions: [{ question: texto, options: [{ label: 'Sí' }] }] },
  });

  const pregA = gestor.recibirAviso(pregunta('SES-A', '¿Pregunta A?'));
  const pregB = gestor.recibirAviso(pregunta('ses-b', '¿Pregunta B?'));
  assert.equal(pregA.aceptado, true);
  assert.equal(pregB.aceptado, false);
  assert.equal(await pregB.promesa, null);

  // Ahora ambas visibles y llega pregunta para B
  gestor.marcarVisible(['ses-a', 'ses-b']);
  const pregB2 = gestor.recibirAviso(pregunta('SES-B', '¿Pregunta B2?'));
  assert.equal(pregB2.aceptado, true);

  // Soltar solo A suelta pregunta de A y deja de contar A visible, pero B sigue viva y visible
  gestor.soltarPreguntas(['SES-A']);
  assert.equal(await pregA.promesa, null);
  assert.equal(gestor.ventanaVisible('ses-a'), false);
  assert.equal(gestor.ventanaVisible('ses-b'), true);
  assert.equal(gestor.peticionActual(sesiones, 'ses-a'), null);
  assert.equal(gestor.peticionActual(sesiones, 'ses-b')?.id, pregB2.id);

  // Dos peticiones en B y una en A: peticionActual por sesión cuenta solo las suyas
  const permA = gestor.recibirAviso({
    session_id: 'ses-a',
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    tool_input: { command: 'echo a' },
  });
  const permB = gestor.recibirAviso({
    session_id: 'ses-b',
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    tool_input: { command: 'echo b' },
  });
  assert.equal(permA.aceptado, true);
  assert.equal(permB.aceptado, true);

  const actA = gestor.peticionActual(sesiones, 'SES-A');
  assert.equal(actA.id, permA.id);
  assert.equal(actA.meta.includes('más esperando'), false);

  const actB = gestor.peticionActual(sesiones, 'ses-b');
  assert.equal(actB.id, pregB2.id);
  assert.equal(actB.meta.includes('1 más esperando'), true);

  gestor.cerrar();
});

test('datosDeSesion: aísla jobs, mensajes, destinos y sugerida, y no repite nombre', () => {
  const proyectos = [
    { id: 'link', nombre: 'Link', ruta: 'C:/trabajo/link' },
    { id: 'web', nombre: 'Mi Web', ruta: 'C:/trabajo/web' },
  ];
  const estado = {
    proyectos,
    encargos: [
      { id: 'link-001', proyecto: 'link', titulo: 'Job de A', estado: 'aprobado', espera: 'integrar', vivo: false, sesion: { id: 'ses-a' } },
      { id: 'web-002', proyecto: 'web', titulo: 'Job de B', estado: 'trabajando', vivo: true, modeloActual: 'gemini-4-neon-low', segundos: 75, sesion: { id: 'ses-b' } },
    ],
    mensaje: {
      encargo: 'web-002',
      mensaje: 'Trabajando en B',
      enfoque: 'Mi Web · Job de B',
      animacion: 'trabajando',
      etiqueta: 'Gemini está chambeando',
    },
  };

  const sesA = { sessionId: 'ses-a', name: 'Sesión A', status: 'idle', cwd: 'C:/trabajo/link/panel' };
  const sesB = { sessionId: 'ses-b', name: 'Sesión B', status: 'busy', cwd: 'C:/trabajo/web/src' };

  // Sesión A con su mensaje de aprobado: tiene solo su destino y sugerida "Sí, intégralo"
  const msgA = {
    encargo: 'link-001',
    mensaje: 'Ya quedó Job de A',
    enfoque: 'Link · Job de A',
    animacion: 'esperando',
    etiqueta: 'Ya quedó, ¿lo integro?',
  };
  const dA = datosDeSesion(estado, sesA, { mensaje: msgA });
  assert.equal(dA.nombre, 'Sesión A');
  assert.equal(dA.titulo, 'Ya quedó, ¿lo integro?');
  assert.deepEqual(dA.mensaje, {
    destinos: [{ id: 'ses-a', nombre: 'Sesión A' }],
    sugerida: { sesion: 'ses-a', boton: 'Sí, intégralo', texto: 'Sí, integra el job link-001.' },
  });

  // Sesión A NO hereda el job ni el mensaje de B cuando no se pasa mensaje propio
  const dASinMsg = datosDeSesion(estado, sesA);
  assert.equal(dASinMsg.titulo, 'Todo bien por aquí');
  assert.deepEqual(dASinMsg.mensaje, {
    destinos: [{ id: 'ses-a', nombre: 'Sesión A' }],
    sugerida: null,
  });

  // Sesión B con job vivo propio muestra su job vivo, sin destinos por estar busy
  const dB = datosDeSesion(estado, sesB, { mensaje: estado.mensaje });
  assert.equal(dB.nombre, 'Sesión B');
  assert.equal(dB.titulo, 'Gemini está chambeando');
  assert.equal(dB.detalle, 'Job de B');
  assert.equal(dB.meta, 'Mi Web · neon-low · 1 min 15 s');
  assert.equal(dB.mensaje, null);

  // Sesión busy sin job vivo: «Claude está analizando» con nombre del proyecto del cwd en detalle (y sin repetir nombre)
  const dBusyProy = datosDeSesion({ proyectos, encargos: [] }, sesB, { mensaje: null });
  assert.equal(dBusyProy.titulo, 'Claude está analizando');
  assert.equal(dBusyProy.detalle, 'Mi Web');
  assert.equal(dBusyProy.meta, '');
  assert.equal(dBusyProy.nombre, 'Sesión B');

  // Sesión busy fuera de proyectos registrados: detalle vacío
  const dBusyFuera = datosDeSesion({ proyectos, encargos: [] }, { ...sesB, cwd: 'C:/otra-carpeta' }, { mensaje: null });
  assert.equal(dBusyFuera.titulo, 'Claude está analizando');
  assert.equal(dBusyFuera.detalle, '');
  assert.equal(dBusyFuera.meta, '');

  // Sesión waiting: no repite nombre en meta
  const dWait = datosDeSesion({ proyectos, encargos: [] }, { ...sesA, status: 'waiting' }, { mensaje: null });
  assert.equal(dWait.titulo, 'Claude te necesita');
  assert.equal(dWait.meta, '');
  assert.equal(dWait.nombre, 'Sesión A');

  // Petición: quita el nombre repetido de meta y conserva "1 más esperando"
  const dPet = datosDeSesion({ proyectos, encargos: [] }, sesA, {
    peticion: {
      id: 'p1',
      tipo: 'permiso',
      titulo: '¿Le doy permiso?',
      detalle: 'Quiere ejecutar un comando',
      meta: 'Sesión A · 1 más esperando',
      cuerpo: 'echo ok',
      puedeAprobar: true,
      preguntas: [],
    },
  });
  assert.equal(dPet.nombre, 'Sesión A');
  assert.equal(dPet.meta, '1 más esperando');
});

test('bitácora saludo.json: link.mjs saludo guarda/quita sesion y POST /api/claude/limites la conserva', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-saludo-sesion-'));
  const home = path.join(base, 'home');
  const fEntrada = path.join(base, 'entrada.json');
  const fSaludo = path.join(home, 'saludo.json');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(fEntrada, JSON.stringify({ mensaje: 'Hola desde sesión 1', enfoque: 'Prueba' }), 'utf8');

  const prevHome = process.env.LINK_HOME;
  process.env.LINK_HOME = home;
  t.after(() => {
    if (prevHome === undefined) delete process.env.LINK_HOME;
    else process.env.LINK_HOME = prevHome;
    fs.rmSync(base, { recursive: true, force: true });
  });

  // Con CLAUDE_CODE_SESSION_ID guarda sesion
  const r1 = spawnSync(process.execPath, [LINK_SCRIPT, 'saludo', '--archivo', fEntrada], {
    env: { ...process.env, LINK_HOME: home, CLAUDE_CODE_SESSION_ID: 'ses-uno-123' },
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(r1.status, 0, r1.stderr);
  assert.equal(JSON.parse(fs.readFileSync(fSaludo, 'utf8')).sesion, 'ses-uno-123');

  // POST /api/claude/limites conserva sesion
  const servidor = crearServidor({
    puerto: 0,
    autoMedir: false,
    autoCuota: false,
    sinLanzar: true,
    consultarLimites: async () => ({
      visto: '2026-12-17T12:00:00.000Z',
      ventanas: [{ nombre: '5h', usado: 12, reinicia: null }],
    }),
  });
  const puerto = await servidor.iniciar();
  try {
    const rLim = await pedirHttp(puerto, {
      metodo: 'POST',
      ruta: '/api/claude/limites',
      cabeceras: { 'X-Link': '1' },
    });
    assert.equal(rLim.status, 200);
    const trasLim = JSON.parse(fs.readFileSync(fSaludo, 'utf8'));
    assert.equal(trasLim.sesion, 'ses-uno-123');
    assert.equal(trasLim.claude.ventanas[0].usado, 12);
  } finally {
    await servidor.cerrar();
  }

  // Sin CLAUDE_CODE_SESSION_ID quita sesion
  const envSinSesion = { ...process.env, LINK_HOME: home };
  delete envSinSesion.CLAUDE_CODE_SESSION_ID;
  const r2 = spawnSync(process.execPath, [LINK_SCRIPT, 'saludo', '--archivo', fEntrada], {
    env: envSinSesion,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(r2.status, 0, r2.stderr);
  const sinSes = JSON.parse(fs.readFileSync(fSaludo, 'utf8'));
  assert.equal('sesion' in sinSes, false);
});

test('API /api/ventanita: orden fijo por startedAt, visibles válidos/inválidos, soltar parcial y bitácora por sesión', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-api-sesiones-'));
  const home = path.join(base, 'home');
  const sesionesDir = path.join(base, 'sesiones');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(sesionesDir, { recursive: true });

  const prevHome = process.env.LINK_HOME;
  const prevSes = process.env.LINK_SESIONES_DIR;
  process.env.LINK_HOME = home;
  process.env.LINK_SESIONES_DIR = sesionesDir;

  // Lanzamos dos procesos vivos dummy para tener dos PIDs distintos reales
  const p1 = process.pid;
  const child = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { windowsHide: true });
  // Para evitar depender de un segundo proceso vivo real, usamos un proceso hijo vivo de larga duración y lo cerramos en t.after
  const { spawn } = await import('node:child_process');
  const hijo = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], { windowsHide: true, stdio: 'ignore' });
  const p2 = hijo.pid;
  assert.ok(p2 && p2 !== p1 && child.pid !== p2);

  // p1 empezó ANTES (startedAt: 1000) pero tiene actividad más vieja (statusUpdatedAt: 2000)
  // p2 empezó DESPUÉS (startedAt: 5000) pero tiene actividad más nueva (statusUpdatedAt: 9000)
  guardarJson(path.join(sesionesDir, `${p1}.json`), {
    pid: p1,
    sessionId: 'ses-primera',
    name: 'Primera',
    cwd: 'C:/proyectos/uno',
    kind: 'interactive',
    entrypoint: 'cli',
    status: 'idle',
    startedAt: 1000,
    statusUpdatedAt: 2000,
  });
  guardarJson(path.join(sesionesDir, `${p2}.json`), {
    pid: p2,
    sessionId: 'ses-segunda',
    name: 'Segunda',
    cwd: 'C:/proyectos/dos',
    kind: 'interactive',
    entrypoint: 'cli',
    status: 'idle',
    startedAt: 5000,
    statusUpdatedAt: 9000,
  });

  // Bitácora solo de ses-primera
  guardarJson(path.join(home, 'saludo.json'), {
    fecha: new Date().toISOString(),
    sesion: 'ses-primera',
    mensaje: 'Resumen exclusivo de primera',
    enfoque: 'Uno',
    animacion: 'reposo',
  });

  const servidor = crearServidor({
    puerto: 0,
    autoMedir: false,
    autoCuota: false,
    sinLanzar: true,
    avisosOpciones: { intervaloRevisionMs: 100 },
    ventanasOpciones: {
      preguntar: async (pids) => Object.fromEntries(pids.map((p) => [String(p), p === p1 ? '526534' : null])),
    },
  });

  t.after(async () => {
    try { hijo.kill(); } catch { /* ignorar */ }
    await servidor.cerrar();
    if (prevHome === undefined) delete process.env.LINK_HOME;
    else process.env.LINK_HOME = prevHome;
    if (prevSes === undefined) delete process.env.LINK_SESIONES_DIR;
    else process.env.LINK_SESIONES_DIR = prevSes;
    fs.rmSync(base, { recursive: true, force: true });
  });

  const puerto = await servidor.iniciar();

  // 1) Sin visibles ni visible=1 -> no marca nada visible y devuelve sesiones en orden fijo por startedAt
  const r0 = await pedirHttp(puerto, { ruta: '/api/ventanita' });
  assert.equal(r0.status, 200);
  assert.deepEqual(r0.json.sesiones.map((s) => s.id), ['ses-primera', 'ses-segunda']);
  assert.equal(r0.json.sesiones[0].datos.detalle, 'Resumen exclusivo de primera');
  assert.equal(r0.json.sesiones[1].datos.titulo, 'Todo bien por aquí');
  assert.equal(r0.json.sesiones[1].datos.detalle, '');

  // Esperar que el mapa de ventanas resuelva en segundo plano y comprobar ventana
  const rConVentana = await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita' });
    return r.json.sesiones[0].ventana === '526534' ? r.json : null;
  });
  assert.equal(rConVentana.sesiones[0].ventana, '526534');
  assert.equal(rConVentana.sesiones[1].ventana, null);

  // Pregunta sin visibles -> salida: null enseguida
  const pregSinVis = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: {
      session_id: 'ses-primera',
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [{ question: '¿Sin visible?', options: [{ label: 'Sí' }] }] },
    },
  });
  assert.deepEqual(pregSinVis.json, { salida: null });

  // 2) visibles con mezcla de válidos e inválidos (y > 20 ids)
  const muchos = Array.from({ length: 22 }, (_, i) => `id-${i}`).join(',');
  const rVis = await pedirHttp(puerto, { ruta: `/api/ventanita?visibles=bad/id,${'x'.repeat(65)},ses-primera,${muchos}` });
  assert.equal(rVis.status, 200);

  // ses-primera sí retiene pregunta; ses-segunda no
  const pPreg1 = pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: {
      session_id: 'ses-primera',
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [{ question: '¿Primera?', options: [{ label: 'Sí' }] }] },
    },
  });
  const pPreg2 = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: {
      session_id: 'ses-segunda',
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [{ question: '¿Segunda?', options: [{ label: 'Sí' }] }] },
    },
  });
  assert.deepEqual(pPreg2.json, { salida: null });

  const conPreg1 = await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita?visibles=ses-primera,ses-segunda' });
    return r.json.sesiones[0].datos.peticion ? r.json : null;
  });
  assert.equal(conPreg1.sesiones[0].datos.peticion.tipo, 'pregunta');
  assert.equal(conPreg1.sesiones[1].datos.peticion, null);

  // Ahora ses-segunda también está visible y recibe una pregunta
  const pPreg2Ok = pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/aviso',
    cabeceras: { 'X-Link': '1' },
    cuerpo: {
      session_id: 'ses-segunda',
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [{ question: '¿Segunda ok?', options: [{ label: 'Sí' }] }] },
    },
  });
  await esperarHasta(async () => {
    const r = await pedirHttp(puerto, { ruta: '/api/ventanita' });
    return r.json.sesiones[1].datos.peticion !== null;
  });

  // Soltar solo ses-primera no suelta ses-segunda
  const rSoltar1 = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/soltar',
    cabeceras: { 'X-Link': '1' },
    cuerpo: { sesiones: ['ses-primera'] },
  });
  assert.equal(rSoltar1.status, 200);
  assert.deepEqual((await pPreg1).json, { salida: null });

  const trasSoltar1 = await pedirHttp(puerto, { ruta: '/api/ventanita' });
  assert.equal(trasSoltar1.json.sesiones[0].datos.peticion, null);
  assert.equal(trasSoltar1.json.sesiones[1].datos.peticion?.tipo, 'pregunta');

  // Soltar sin campo sesiones suelta todas (incluyendo ses-segunda)
  const rSoltarTodas = await pedirHttp(puerto, {
    metodo: 'POST',
    ruta: '/api/ventanita/soltar',
    cabeceras: { 'X-Link': '1' },
    cuerpo: {},
  });
  assert.equal(rSoltarTodas.status, 200);
  assert.deepEqual((await pPreg2Ok).json, { salida: null });
});
