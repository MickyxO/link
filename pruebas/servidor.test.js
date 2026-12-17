import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { guardarJson } from '../scripts/datos.mjs';
import { crearServidor, parsearCuota, mensajeDeLink } from '../panel/servidor.mjs';

function peticion({ puerto, metodo = 'GET', ruta = '/', host, cabeceras = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: puerto,
      method: metodo,
      path: ruta,
      headers: { Host: host ?? `127.0.0.1:${puerto}`, ...cabeceras },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const texto = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(texto); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, texto, json });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function obtenerPidMuerto() {
  const r = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { windowsHide: true });
  return r.pid;
}

describe('servidor local del panel de Link', () => {
  let base;
  let home;
  let claude;
  let instancia;
  let puerto;

  const origEnv = {
    LINK_HOME: process.env.LINK_HOME,
    LINK_CLAUDE_DIR: process.env.LINK_CLAUDE_DIR,
    LINK_AGY: process.env.LINK_AGY,
    LINK_SESIONES_DIR: process.env.LINK_SESIONES_DIR,
  };

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-panel-'));
    home = path.join(base, 'home');
    claude = path.join(base, 'claude');
    const sesionesDir = path.join(base, 'sesiones');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(claude, { recursive: true });
    fs.mkdirSync(sesionesDir, { recursive: true });

    process.env.LINK_HOME = home;
    process.env.LINK_CLAUDE_DIR = claude;
    process.env.LINK_AGY = path.join(base, 'agy-inexistente.exe');
    process.env.LINK_SESIONES_DIR = sesionesDir;

    guardarJson(path.join(home, 'proyectos', 'demo', 'proyecto.json'), {
      id: 'demo',
      nombre: 'Demo',
      ruta: path.join(base, 'repos', 'demo'),
      verificaciones: [{ nombre: 'pruebas', comando: 'node --test' }],
      enlaces: [],
      instalar: [],
      permitidos: [],
    });

    instancia = crearServidor({ puerto: 0, autoMedir: false, autoCuota: true });
    puerto = await instancia.iniciar();
  });

  afterEach(async () => {
    if (instancia) await instancia.cerrar();
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('valida Host, método, cabeceras de seguridad, sin CORS y estáticos seguros', async () => {
    const salud = await peticion({ puerto, ruta: '/api/salud' });
    assert.equal(salud.status, 200);
    assert.equal(salud.json.app, 'link');
    assert.equal(salud.json.pid, process.pid);
    assert.equal(salud.headers['x-content-type-options'], 'nosniff');
    assert.equal(salud.headers['cache-control'], 'no-store');
    assert.match(salud.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(salud.headers['access-control-allow-origin'], undefined);

    const localhostOk = await peticion({ puerto, ruta: '/api/salud', host: `localhost:${puerto}` });
    assert.equal(localhostOk.status, 200);

    const hostAjeno = await peticion({ puerto, ruta: '/api/salud', host: 'evil.example:4777' });
    assert.equal(hostAjeno.status, 403);
    assert.equal(hostAjeno.headers['x-content-type-options'], 'nosniff');

    const hostOtroPuerto = await peticion({ puerto, ruta: '/api/salud', host: '127.0.0.1:9999' });
    assert.equal(hostOtroPuerto.status, 403);

    const post = await peticion({ puerto, metodo: 'POST', ruta: '/api/salud' });
    assert.equal(post.status, 405);
    assert.equal(post.headers['cache-control'], 'no-store');

    const head = await peticion({ puerto, metodo: 'HEAD', ruta: '/api/salud' });
    assert.equal(head.status, 200);
    assert.equal(head.texto, '');

    // Estáticos válidos.
    const index = await peticion({ puerto, ruta: '/' });
    assert.equal(index.status, 200);
    assert.match(index.headers['content-type'], /text\/html/);
    assert.match(index.texto, /Link/);

    const appJs = await peticion({ puerto, ruta: '/app.js' });
    assert.equal(appJs.status, 200);
    assert.match(appJs.headers['content-type'], /text\/javascript/);

    const fuente = await peticion({ puerto, ruta: '/jersey-10.woff2' });
    assert.equal(fuente.status, 200);
    assert.equal(fuente.headers['content-type'], 'font/woff2');
    assert.ok(Number(fuente.headers['content-length']) > 0);
    assert.match(fuente.headers['content-security-policy'], /font-src 'self'/);

    // Intentos de salir de panel/web/.
    for (const ataque of ['/../servidor.mjs', '/%2e%2e/servidor.mjs', '/%5c..%5cservidor.mjs', '/a/../../servidor.mjs']) {
      const r = await peticion({ puerto, ruta: ataque });
      assert.equal(r.status, 403, `debe rechazar ${ataque}`);
    }
  });

  it('devuelve 404 para encargo inexistente, tolera un JSON dañado en /api/estado y responde 500 sin caer', async () => {
    const noExiste = await peticion({ puerto, ruta: '/api/encargos/demo-999' });
    assert.equal(noExiste.status, 404);

    const invalido = await peticion({ puerto, ruta: '/api/encargos/no-valido' });
    assert.equal(invalido.status, 400);

    // Un encargo sano y uno con JSON dañado.
    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-001', 'encargo.json'), {
      id: 'demo-001',
      proyecto: 'demo',
      titulo: 'Sano',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-10T10:00:00.000Z',
      estado: 'aprobado',
      correcciones: 0,
      ejecuciones: [],
    });
    const dDanado = path.join(home, 'proyectos', 'demo', 'encargos', 'demo-002');
    fs.mkdirSync(dDanado, { recursive: true });
    fs.writeFileSync(path.join(dDanado, 'encargo.json'), '{ json roto');

    const estado = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(estado.status, 200);
    assert.equal(estado.json.encargos.length, 1);
    assert.equal(estado.json.encargos[0].id, 'demo-001');
    assert.equal(estado.json.cuota.disponible, false);
    assert.deepEqual(estado.json.cuota.limites, []);
    assert.equal(estado.json.rendimiento.jobs, 1);
    assert.equal(estado.json.modelos, undefined);

    // Pedir directamente el encargo dañado da 500 JSON y el servidor sigue vivo.
    const roto = await peticion({ puerto, ruta: '/api/encargos/demo-002' });
    assert.equal(roto.status, 500);
    assert.equal(typeof roto.json.error, 'string');

    const sigueVivo = await peticion({ puerto, ruta: '/api/salud' });
    assert.equal(sigueVivo.status, 200);
  });

  it('reporta vivo y espera con pid muerto y vivo, y suma ejecuciones sin usar usoAcumulado', async () => {
    const pidMuerto = obtenerPidMuerto();

    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-001', 'encargo.json'), {
      id: 'demo-001',
      proyecto: 'demo',
      titulo: 'Con pid muerto',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-10T10:00:00.000Z',
      estado: 'trabajando',
      pid: pidMuerto,
      correcciones: 0,
      usoAcumulado: { input_tokens: 99999, output_tokens: 99999, thinking_tokens: 99999, cache_read_tokens: 99999 },
      ejecuciones: [
        { n: 1, modelo: 'gemini-4-neon-high', segundos: 10, uso: { input_tokens: 100, output_tokens: 40, thinking_tokens: 5, cache_read_tokens: 20 } },
        { n: 2, modelo: 'gemini-4-carbon-high', segundos: 15, uso: { input_tokens: 50, output_tokens: 30, thinking_tokens: 0, cache_read_tokens: 10 } },
      ],
    });

    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-002', 'encargo.json'), {
      id: 'demo-002',
      proyecto: 'demo',
      titulo: 'Con pid vivo',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-11T10:00:00.000Z',
      estado: 'trabajando',
      pid: process.pid,
      correcciones: 0,
      ejecuciones: [],
    });

    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-003', 'encargo.json'), {
      id: 'demo-003',
      proyecto: 'demo',
      titulo: 'Esperando integrar',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T10:00:00.000Z',
      estado: 'aprobado',
      correcciones: 0,
      ejecuciones: [],
    });

    const estado = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(estado.status, 200);
    // Ordenados del más nuevo al más viejo.
    assert.deepEqual(estado.json.encargos.map((e) => e.id), ['demo-003', 'demo-002', 'demo-001']);

    const eMuerto = estado.json.encargos.find((e) => e.id === 'demo-001');
    assert.equal(eMuerto.vivo, false);
    assert.equal(eMuerto.espera, 'continuar');
    assert.equal(eMuerto.modeloActual, 'gemini-4-carbon-high');
    assert.equal(eMuerto.segundos, 25);
    assert.deepEqual(eMuerto.uso, { input_tokens: 150, output_tokens: 70, thinking_tokens: 5, cache_read_tokens: 30 });

    const eVivo = estado.json.encargos.find((e) => e.id === 'demo-002');
    assert.equal(eVivo.vivo, true);
    assert.equal(eVivo.espera, null);

    const eAprobado = estado.json.encargos.find((e) => e.id === 'demo-003');
    assert.equal(eAprobado.espera, 'integrar');
    assert.equal(eAprobado.integrado, null);
  });

  it('expone la fecha integrado en /api/estado para jobs integrados', async () => {
    const fechaIntegrado = '2026-12-16T17:55:00.000Z';
    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-030', 'encargo.json'), {
      id: 'demo-030',
      proyecto: 'demo',
      titulo: 'Integrado reciente',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-16T17:40:00.000Z',
      cerrado: '2026-12-16T17:50:00.000Z',
      integrado: fechaIntegrado,
      estado: 'integrado',
      correcciones: 0,
      ejecuciones: [],
    });

    const estado = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(estado.status, 200);
    const enc = estado.json.encargos.find((e) => e.id === 'demo-030');
    assert.equal(enc.integrado, fechaIntegrado);
  });

  it('entrega registro con formato real de agy, desde, orden numérico, línea incompleta y sin exponer output', async () => {
    const dEnc = path.join(home, 'proyectos', 'demo', 'encargos', 'demo-005');
    const copia = path.join(home, 'trabajo', 'demo-005');
    guardarJson(path.join(dEnc, 'encargo.json'), {
      id: 'demo-005',
      proyecto: 'demo',
      titulo: 'Registro',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T10:00:00.000Z',
      copia,
      estado: 'por-revisar',
      correcciones: 0,
      ejecuciones: [{ n: 1, modelo: 'gemini-4-neon-high', segundos: 9 }],
    });

    const secreto = 'SECRETO_SUPER_PRIVADO_NO_EXPONER_98765';
    const errorLargo = `No existe ${path.join(copia, 'src', 'falta.js')}: ${'detalle '.repeat(40)}\nsegunda linea ignorada`;
    fs.writeFileSync(path.join(dEnc, 'agy-1.jsonl'), [
      JSON.stringify({ event: 'init', conversation_id: 'c1', init: { model: 'gemini-4-neon-high', cwd: copia } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 5, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: path.join(copia, '.env') } } } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 5, state: 'DONE', step_type: 'tool', tool_name: 'read_file', duration_seconds: 1.24, tool_info: { name: 'read_file', parameters: { Path: path.join(copia, 'src', 'a.js') }, output: secreto } } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 6, state: 'ERROR', step_type: 'tool', tool_name: 'read_file', duration_seconds: 0.6291532, tool_info: { name: 'read_file', parameters: { Path: path.join(copia, 'src', 'falta.js') }, output: secreto, error: { type: 'TOOL_ERROR', message: errorLargo } } } }),
      JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: secreto, duration_seconds: 48.7, num_turns: 1, usage: {} } }),
    ].join('\n') + '\n');

    fs.writeFileSync(path.join(dEnc, 'agy-2.jsonl'), [
      JSON.stringify({ event: 'init', conversation_id: 'c1', init: { model: 'gemini-4-carbon-high', cwd: copia } }),
      '{"event":"step_update","step_update":{"step_index":1,"state":"DO', // última línea incompleta
    ].join('\n'));

    fs.writeFileSync(path.join(dEnc, 'agy-10.jsonl'), [
      JSON.stringify({ event: 'init', conversation_id: 'c1', init: { model: 'gemini-4-neon-medium', cwd: copia } }),
    ].join('\n') + '\n');

    const todo = await peticion({ puerto, ruta: '/api/encargos/demo-005/registro?desde=0' });
    assert.equal(todo.status, 200);
    assert.equal(todo.texto.includes(secreto), false, 'nunca debe incluir output ni response con secretos');
    assert.equal(todo.json.siguiente, 6);
    assert.equal(todo.json.actual, null);
    assert.deepEqual(todo.json.eventos.map((ev) => [ev.i, ev.ejecucion, ev.clase, ev.herramienta]), [
      [0, 1, 'inicio', null],
      [1, 1, 'herramienta', 'read_file'],
      [2, 1, 'herramienta', 'read_file'],
      [3, 1, 'fin', null],
      [4, 2, 'inicio', null],
      [5, 10, 'inicio', null],
    ]);
    assert.equal(todo.json.eventos[0].objetivo, 'gemini-4-neon-high');
    assert.equal(todo.json.eventos[1].objetivo, `.${path.sep}src${path.sep}a.js`);
    assert.equal(todo.json.eventos[1].segundos, 1.2);
    assert.equal(todo.json.eventos[1].error, null);
    assert.equal(todo.json.eventos[2].segundos, 0.6);
    assert.ok(todo.json.eventos[2].error.startsWith(`No existe .${path.sep}src${path.sep}falta.js:`));
    assert.equal(todo.json.eventos[2].error.includes('\n'), false);
    assert.equal(todo.json.eventos[2].error.length, 200);
    // En fin, segundos viene de encargo.json (9), no del acumulado duration_seconds (48.7).
    assert.equal(todo.json.eventos[3].segundos, 9);

    const desde2 = await peticion({ puerto, ruta: '/api/encargos/demo-005/registro?desde=2' });
    assert.equal(desde2.status, 200);
    assert.equal(desde2.json.siguiente, 6);
    assert.deepEqual(desde2.json.eventos.map((ev) => ev.i), [2, 3, 4, 5]);
  });

  it('devuelve actual con el último paso ACTIVE abierto de la última ejecución solo si el encargo está vivo', async () => {
    const dEnc = path.join(home, 'proyectos', 'demo', 'encargos', 'demo-006');
    const copia = path.join(home, 'trabajo', 'demo-006');
    const fEnc = path.join(dEnc, 'encargo.json');

    guardarJson(fEnc, {
      id: 'demo-006',
      proyecto: 'demo',
      titulo: 'En curso',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T11:00:00.000Z',
      copia,
      estado: 'trabajando',
      pid: process.pid,
      correcciones: 0,
      ejecuciones: [],
    });

    // Ejecución 1 tiene un paso ACTIVE viejo sin cerrar: no debe afectar a la ejecución 2.
    fs.writeFileSync(path.join(dEnc, 'agy-1.jsonl'), [
      JSON.stringify({ event: 'init', conversation_id: 'c2', init: { model: 'gemini-4-neon-high', cwd: copia } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: path.join(copia, 'viejo.js') } } } }),
    ].join('\n') + '\n');

    // Ejecución 2: paso 5 abierto y cerrado, paso 6 y 7 abiertos (el último es 7).
    fs.writeFileSync(path.join(dEnc, 'agy-2.jsonl'), [
      JSON.stringify({ event: 'init', conversation_id: 'c2', init: { model: 'gemini-4-neon-high', cwd: copia } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 5, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: path.join(copia, 'a.js') } } } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 5, state: 'DONE', step_type: 'tool', tool_name: 'read_file', duration_seconds: 0.3, tool_info: { name: 'read_file', parameters: { Path: path.join(copia, 'a.js') } } } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 6, state: 'ACTIVE', step_type: 'tool', tool_name: 'edit_file', tool_info: { name: 'edit_file', parameters: { Path: path.join(copia, 'b.js') } } } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 7, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'node --test' } } } }),
    ].join('\n') + '\n');

    const vivo = await peticion({ puerto, ruta: '/api/encargos/demo-006/registro?desde=0' });
    assert.equal(vivo.status, 200);
    assert.deepEqual(vivo.json.actual, { herramienta: 'run_command', objetivo: 'node --test' });

    // Si el paso 7 cierra con ERROR, el último ACTIVE todavía abierto pasa a ser el 6.
    fs.appendFileSync(path.join(dEnc, 'agy-2.jsonl'),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 7, state: 'ERROR', step_type: 'tool', tool_name: 'run_command', duration_seconds: 1.5, tool_info: { name: 'run_command', parameters: { CommandLine: 'node --test' }, error: { type: 'TOOL_ERROR', message: 'fallo' } } } }) + '\n');
    const paso6 = await peticion({ puerto, ruta: '/api/encargos/demo-006/registro?desde=0' });
    assert.deepEqual(paso6.json.actual, { herramienta: 'edit_file', objetivo: `.${path.sep}b.js` });

    // Si el encargo deja de estar vivo (pid muerto), actual debe ser null aunque queden ACTIVE abiertos.
    guardarJson(fEnc, {
      id: 'demo-006',
      proyecto: 'demo',
      titulo: 'En curso',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T11:00:00.000Z',
      copia,
      estado: 'trabajando',
      pid: obtenerPidMuerto(),
      correcciones: 0,
      ejecuciones: [],
    });
    const muerto = await peticion({ puerto, ruta: '/api/encargos/demo-006/registro?desde=0' });
    assert.equal(muerto.status, 200);
    assert.equal(muerto.json.actual, null);

    // Si vuelve a estar vivo y cierra también el paso 6, actual es null.
    guardarJson(fEnc, {
      id: 'demo-006',
      proyecto: 'demo',
      titulo: 'En curso',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T11:00:00.000Z',
      copia,
      estado: 'trabajando',
      pid: process.pid,
      correcciones: 0,
      ejecuciones: [],
    });
    fs.appendFileSync(path.join(dEnc, 'agy-2.jsonl'),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 6, state: 'DONE', step_type: 'tool', tool_name: 'edit_file', duration_seconds: 0.2, tool_info: { name: 'edit_file', parameters: { Path: path.join(copia, 'b.js') } } } }) + '\n');
    const cerrado = await peticion({ puerto, ruta: '/api/encargos/demo-006/registro?desde=0' });
    assert.equal(cerrado.json.actual, null);
  });

  it('devuelve detalle de encargo (con recorte de diff > 400 KB) y notas en Markdown crudo', async () => {
    const dEnc = path.join(home, 'proyectos', 'demo', 'encargos', 'demo-010');
    guardarJson(path.join(dEnc, 'encargo.json'), {
      id: 'demo-010',
      proyecto: 'demo',
      titulo: 'Detalle',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T10:00:00.000Z',
      estado: 'revisado',
      correcciones: 2,
      ejecuciones: [],
    });
    fs.writeFileSync(path.join(dEnc, 'encargo.md'), '# Encargo 10');
    fs.writeFileSync(path.join(dEnc, 'correccion-2.md'), 'Corr 2');
    fs.writeFileSync(path.join(dEnc, 'correccion-1.md'), 'Corr 1');
    fs.writeFileSync(path.join(dEnc, 'cambios.diff'), 'a'.repeat(410 * 1024));

    const det = await peticion({ puerto, ruta: '/api/encargos/demo-010' });
    assert.equal(det.status, 200);
    assert.equal(det.json.instrucciones, '# Encargo 10');
    assert.deepEqual(det.json.textosCorreccion, ['Corr 1', 'Corr 2']);
    assert.equal(det.json.diffRecortado, true);
    assert.equal(Buffer.byteLength(det.json.diff, 'utf8'), 400 * 1024);

    fs.writeFileSync(path.join(home, 'lecciones.md'), '# Lecciones globales');
    fs.writeFileSync(path.join(home, 'decisiones-link.md'), '# Decisiones globales');
    fs.writeFileSync(path.join(home, 'modelos.md'), '# Modelos');
    fs.writeFileSync(path.join(home, 'proyectos', 'demo', 'contexto.md'), '# Contexto demo');

    const notas = await peticion({ puerto, ruta: '/api/notas' });
    assert.equal(notas.status, 200);
    assert.equal(notas.json.globales.lecciones, '# Lecciones globales');
    assert.equal(notas.json.globales.decisiones, '# Decisiones globales');
    assert.equal(notas.json.globales.modelos, '# Modelos');
    assert.equal(notas.json.proyectos.demo.contexto, '# Contexto demo');
    assert.equal(notas.json.proyectos.demo.lecciones, '');
  });

  it('parsea líneas de cuota separadas por tabulador con y sin fecha de reinicio', () => {
    const limites = parsearCuota([
      'Gemini Models\tWeekly Limit Remaining\t94%\t2026-12-18T21:57:21Z',
      'Other Models\tDaily Limit\t50%\t',
      'Encabezado sin tabs',
    ].join('\n'));
    assert.deepEqual(limites, [
      { grupo: 'Gemini Models', nombre: 'Weekly Limit Remaining', restante: 94, reinicia: '2026-12-18T21:57:21Z' },
      { grupo: 'Other Models', nombre: 'Daily Limit', restante: 50, reinicia: null },
    ]);
  });

  it('incluye mensaje calculado en /api/estado sin alterar bitacora', async () => {
    const vacio = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(vacio.status, 200);
    assert.equal(vacio.json.mensaje, null);

    const saludo = {
      fecha: '2026-12-15T01:00:00.000Z',
      mensaje: 'Seguimos con el panel.',
      enfoque: 'Panel',
      pendientes: ['Revisar estilos'],
      sugerencias: ['Agregar pruebas'],
      claude: null,
    };
    guardarJson(path.join(home, 'saludo.json'), saludo);

    const conBitacora = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(conBitacora.status, 200);
    assert.deepEqual(conBitacora.json.mensaje, {
      mensaje: 'Ando descansando. Lo último que hicimos: Seguimos con el panel.',
      enfoque: 'Panel',
      fecha: '2026-12-15T01:00:00.000Z',
      automatico: false,
      animacion: 'dormido',
      etiqueta: 'Aquí ando si me necesitas',
      otrosEnMarcha: 0,
    });
    assert.deepEqual(conBitacora.json.bitacora, saludo);

    // Sesión viva ocupada sin job en marcha -> /api/estado usa pensando sin cambiar el texto.
    guardarJson(path.join(process.env.LINK_SESIONES_DIR, `${process.pid}.json`), {
      pid: process.pid,
      sessionId: 'ses-ocupada-1',
      cwd: home,
      kind: 'interactive',
      entrypoint: 'cli',
      status: 'busy',
      startedAt: Date.now() - 10_000,
      statusUpdatedAt: Date.now(),
    });
    const conSesionBusy = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(conSesionBusy.status, 200);
    assert.equal(conSesionBusy.json.mensaje.animacion, 'pensando');
    assert.equal(conSesionBusy.json.mensaje.etiqueta, 'Claude está analizando');
    assert.equal(conSesionBusy.json.mensaje.mensaje, 'Seguimos con el panel.');

    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-020', 'encargo.json'), {
      id: 'demo-020',
      proyecto: 'demo',
      titulo: 'Botón nuevo',
      tipo: 'interfaz',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-15T00:30:00.000Z',
      estado: 'trabajando',
      pid: process.pid,
      correcciones: 0,
      ejecuciones: [],
      revisiones: [],
    });

    const conVivo = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(conVivo.status, 200);
    assert.deepEqual(conVivo.json.mensaje, {
      encargo: 'demo-020',
      mensaje: 'Gemini ya está con «Botón nuevo» de Demo, usando gemini-4-neon-high. Cuando acabe, lo reviso.',
      enfoque: 'Demo · Botón nuevo',
      fecha: '2026-12-15T00:30:00.000Z',
      automatico: true,
      animacion: 'trabajando',
      etiqueta: 'Gemini está chambeando',
      otrosEnMarcha: 0,
    });
    assert.deepEqual(conVivo.json.bitacora, saludo);
  });

  it('expone usuario.nombre desde usuario.json limpio y acotado, o null si falta o está dañado', async () => {
    const sinArchivo = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(sinArchivo.status, 200);
    assert.deepEqual(sinArchivo.json.usuario, { nombre: null });

    guardarJson(path.join(home, 'usuario.json'), {
      nombre: '  Alex\nConNombreMuyLargoParaProbarElLimiteDeTreinta  ',
    });
    const conNombre = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(conNombre.status, 200);
    assert.equal(conNombre.json.usuario.nombre, 'Alex ConNombreMuyLargoParaProb');
    assert.equal(conNombre.json.usuario.nombre.length <= 30, true);
    assert.equal(/[\r\n]/.test(conNombre.json.usuario.nombre), false);

    fs.writeFileSync(path.join(home, 'usuario.json'), '{ roto');
    const danado = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(danado.status, 200);
    assert.deepEqual(danado.json.usuario, { nombre: null });
  });
});

describe('mensaje automático de Link', () => {
  const proyectos = [
    { id: 'link', nombre: 'Link' },
    { id: 'web', nombre: 'Mi Web' },
  ];
  const ahoraMs = Date.parse('2026-12-15T02:00:00.000Z');

  it('un encargo en marcha gana a una bitácora más nueva', () => {
    const bitacora = {
      fecha: '2026-12-15T01:55:00.000Z',
      mensaje: 'Nota reciente de Claude.',
      enfoque: 'Panel',
    };
    const encargos = [
      {
        vivo: true,
        crudo: {
          id: 'link-004',
          proyecto: 'link',
          titulo: 'Mensaje automático',
          modeloInicial: 'gemini-4-neon-high',
          creado: '2026-12-15T01:40:00.000Z',
          estado: 'trabajando',
          correcciones: 0,
          ejecuciones: [],
          revisiones: [],
        },
      },
      {
        vivo: false,
        crudo: {
          id: 'web-001',
          proyecto: 'web',
          titulo: 'Portada',
          modeloInicial: 'gemini-4-neon-medium',
          creado: '2026-12-15T01:50:00.000Z',
          estado: 'preparando',
          correcciones: 0,
          ejecuciones: [],
          revisiones: [],
        },
      },
    ];

    // Entre dos encargos en marcha gana el más reciente (preparando creado a las 01:50).
    assert.deepEqual(mensajeDeLink(encargos, proyectos, bitacora, ahoraMs), {
      encargo: 'web-001',
      mensaje: 'Estoy preparando una copia aparte de Mi Web para «Portada». Tu proyecto no se toca.',
      enfoque: 'Mi Web · Portada',
      fecha: '2026-12-15T01:50:00.000Z',
      automatico: true,
      animacion: 'preparando',
      etiqueta: 'Preparando todo',
      otrosEnMarcha: 1,
    });

    // Solo el vivo sin correcciones también gana a la bitácora más nueva.
    assert.deepEqual(mensajeDeLink([encargos[0]], proyectos, bitacora, ahoraMs), {
      encargo: 'link-004',
      mensaje: 'Gemini ya está con «Mensaje automático» de Link, usando gemini-4-neon-high. Cuando acabe, lo reviso.',
      enfoque: 'Link · Mensaje automático',
      fecha: '2026-12-15T01:40:00.000Z',
      automatico: true,
      animacion: 'trabajando',
      etiqueta: 'Gemini está chambeando',
      otrosEnMarcha: 0,
    });
  });

  it('reporta una corrección en marcha con la fecha del último hecho conocido', () => {
    const encargo = {
      vivo: true,
      crudo: {
        id: 'link-002',
        proyecto: 'link',
        titulo: 'Interfaz del panel',
        modeloInicial: 'gemini-4-neon-high',
        creado: '2026-12-15T00:00:00.000Z',
        estado: 'trabajando',
        correcciones: 1,
        ejecuciones: [
          { n: 1, fecha: '2026-12-15T00:10:00.000Z', modelo: 'gemini-4-carbon-high' },
        ],
        revisiones: [
          { n: 1, fecha: '2026-12-15T00:12:00.000Z', veredicto: 'rechazado' },
        ],
      },
    };
    const bitacora = { fecha: '2026-12-15T01:59:00.000Z', mensaje: 'Hola', enfoque: 'Otro' };

    assert.deepEqual(mensajeDeLink([encargo], proyectos, bitacora, ahoraMs), {
      encargo: 'link-002',
      mensaje: 'Le encontré unos detalles a «Interfaz del panel» de Link y Gemini ya los está arreglando (corrección 1).',
      enfoque: 'Link · Interfaz del panel',
      fecha: '2026-12-15T00:12:00.000Z',
      automatico: true,
      animacion: 'afinando',
      etiqueta: 'Gemini está afinando detalles',
      otrosEnMarcha: 0,
    });
  });

  it('un encargo terminado posterior a la bitácora gana y respeta texto, animación y etiqueta por cada estado', () => {
    const bitacora = { fecha: '2026-12-15T00:00:00.000Z', mensaje: 'Viejo', enfoque: 'Viejo' };

    const casos = [
      {
        crudo: {
          proyecto: 'link', titulo: 'Uno', estado: 'por-revisar', creado: '2026-12-14T23:00:00.000Z',
          ejecuciones: [{ n: 1, fecha: '2026-12-15T00:10:00.000Z', modelo: 'gemini-4-neon-high' }],
        },
        esperado: {
          mensaje: 'Gemini ya acabó «Uno» de Link. Ahora me toca revisarlo.',
          enfoque: 'Link · Uno',
          fecha: '2026-12-15T00:10:00.000Z',
          automatico: true,
          animacion: 'revisando',
          etiqueta: 'Le estoy echando un ojo',
        },
      },
      {
        crudo: {
          proyecto: 'link', titulo: 'Dos', estado: 'revisado', creado: '2026-12-14T23:00:00.000Z',
          revisiones: [{ n: 1, fecha: '2026-12-15T00:20:00.000Z' }],
        },
        esperado: {
          mensaje: '«Dos» de Link ya pasó las pruebas. Estoy leyendo los cambios con calma antes de aprobarlo.',
          enfoque: 'Link · Dos',
          fecha: '2026-12-15T00:20:00.000Z',
          automatico: true,
          animacion: 'revisando',
          etiqueta: 'Le estoy echando un ojo',
        },
      },
      {
        crudo: {
          proyecto: 'sin-registro', titulo: 'Tres', estado: 'interrumpido', creado: '2026-12-14T23:00:00.000Z',
          ejecuciones: [{ n: 1, fecha: '2026-12-15T00:30:00.000Z' }],
        },
        esperado: {
          mensaje: '«Tres» de sin-registro se quedó a la mitad. Si quieres, lo retomamos donde iba.',
          enfoque: 'sin-registro · Tres',
          fecha: '2026-12-15T00:30:00.000Z',
          automatico: true,
          animacion: 'mareado',
          etiqueta: 'Algo se atoró, ¿lo vemos?',
        },
      },
      {
        crudo: {
          proyecto: 'link', titulo: 'Cuatro', estado: 'trabajando', creado: '2026-12-14T23:00:00.000Z',
          ejecuciones: [{ n: 1, fecha: '2026-12-15T00:35:00.000Z' }],
        },
        esperado: {
          mensaje: '«Cuatro» de Link se quedó a la mitad. Si quieres, lo retomamos donde iba.',
          enfoque: 'Link · Cuatro',
          fecha: '2026-12-15T00:35:00.000Z',
          automatico: true,
          animacion: 'mareado',
          etiqueta: 'Algo se atoró, ¿lo vemos?',
        },
      },
      {
        crudo: {
          proyecto: 'link', titulo: 'Cinco', estado: 'claude', creado: '2026-12-14T23:00:00.000Z',
          revisiones: [{ n: 2, fecha: '2026-12-15T00:40:00.000Z' }],
        },
        esperado: {
          mensaje: 'A Gemini no le salió «Cinco» de Link, así que lo estoy terminando yo.',
          enfoque: 'Link · Cinco',
          fecha: '2026-12-15T00:40:00.000Z',
          automatico: true,
          animacion: 'preparando',
          etiqueta: 'Lo estoy terminando yo',
        },
      },
      {
        crudo: {
          proyecto: 'link', titulo: 'Seis', estado: 'aprobado', creado: '2026-12-14T23:00:00.000Z',
          cerrado: '2026-12-15T00:45:00.000Z',
        },
        esperado: {
          mensaje: 'Ya revisé «Seis» de Link y quedó bien. ¿Lo paso a tu proyecto?',
          enfoque: 'Link · Seis',
          fecha: '2026-12-15T00:45:00.000Z',
          automatico: true,
          animacion: 'esperando',
          etiqueta: 'Ya quedó, ¿lo integro?',
        },
      },
      {
        crudo: {
          proyecto: 'link', titulo: 'Siete', estado: 'descartado', creado: '2026-12-14T23:00:00.000Z',
          cerrado: '2026-12-15T00:50:00.000Z', motivo: 'No era necesario',
        },
        esperado: {
          mensaje: 'Dejamos «Siete» fuera de Link. Tu proyecto quedó igual.',
          enfoque: 'Link · Siete',
          fecha: '2026-12-15T00:50:00.000Z',
          automatico: true,
          animacion: 'reposo',
          etiqueta: 'Todo bien por aquí',
        },
      },
      {
        crudo: {
          proyecto: 'link', titulo: 'Ocho', estado: 'fallo-preparacion', creado: '2026-12-15T00:55:00.000Z',
        },
        esperado: {
          mensaje: 'No pude preparar la copia de Link para «Ocho». Tu proyecto quedó igual; si quieres, lo intentamos otra vez.',
          enfoque: 'Link · Ocho',
          fecha: '2026-12-15T00:55:00.000Z',
          automatico: true,
          animacion: 'mareado',
          etiqueta: 'No pude prepararlo',
        },
      },
      {
        crudo: {
          proyecto: 'link', titulo: 'Nueve', estado: 'integrado', correcciones: 0,
          creado: '2026-12-15T01:40:00.000Z', cerrado: '2026-12-15T01:58:00.000Z', integrado: '2026-12-15T01:59:00.000Z',
        },
        esperado: {
          mensaje: 'Listo, «Nueve» ya está en Link. Salió a la primera.',
          enfoque: 'Link · Nueve',
          fecha: '2026-12-15T01:59:00.000Z',
          automatico: true,
          animacion: 'festejando',
          etiqueta: '¡Listo, ya quedó!',
        },
      },
      {
        crudo: {
          proyecto: 'link', titulo: 'Diez', estado: 'integrado', correcciones: 0,
          creado: '2026-12-15T01:00:00.000Z', cerrado: '2026-12-15T01:40:00.000Z', integrado: '2026-12-15T01:50:00.000Z',
        },
        esperado: {
          mensaje: 'Listo, «Diez» ya está en Link. Salió a la primera.',
          enfoque: 'Link · Diez',
          fecha: '2026-12-15T01:50:00.000Z',
          automatico: true,
          animacion: 'reposo',
          etiqueta: 'Todo bien por aquí',
        },
      },
    ];

    for (const { crudo, esperado } of casos) {
      assert.deepEqual(mensajeDeLink([{ crudo, vivo: false }], proyectos, bitacora, ahoraMs), { ...esperado, otrosEnMarcha: 0 });
    }
  });

  it('cuando la bitácora es posterior a todo devuelve la bitácora con su animación y etiqueta', () => {
    const bitacora = {
      fecha: '2026-12-15T01:30:00.000Z',
      mensaje: 'Resumen dejado por Claude.',
      enfoque: 'Cierre del día',
    };
    const encargos = [
      {
        vivo: false,
        crudo: {
          proyecto: 'link',
          titulo: 'Ajuste',
          estado: 'integrado',
          correcciones: 0,
          creado: '2026-12-15T00:00:00.000Z',
          cerrado: '2026-12-15T00:20:00.000Z',
          integrado: '2026-12-15T00:25:00.000Z',
        },
      },
    ];

    assert.deepEqual(mensajeDeLink(encargos, proyectos, bitacora, ahoraMs), {
      mensaje: 'Resumen dejado por Claude.',
      enfoque: 'Cierre del día',
      fecha: '2026-12-15T01:30:00.000Z',
      automatico: false,
      animacion: 'reposo',
      etiqueta: 'Todo bien por aquí',
      otrosEnMarcha: 0,
    });

    // Con animacion válida en la bitácora usa esa animación; con entrada o inválida cae a reposo.
    assert.deepEqual(
      mensajeDeLink([], proyectos, { ...bitacora, animacion: 'esperando' }, ahoraMs),
      {
        mensaje: 'Resumen dejado por Claude.',
        enfoque: 'Cierre del día',
        fecha: '2026-12-15T01:30:00.000Z',
        automatico: false,
        animacion: 'esperando',
        etiqueta: '¿Qué dices?',
        otrosEnMarcha: 0,
      },
    );
    assert.equal(mensajeDeLink([], proyectos, { ...bitacora, animacion: 'entrada' }, ahoraMs).animacion, 'reposo');
    assert.equal(mensajeDeLink([], proyectos, { ...bitacora, animacion: 'invalida' }, ahoraMs).animacion, 'reposo');

    // Bitácora con festejando: solo festeja durante 3 minutos desde su fecha.
    const bitFestejoReciente = { ...bitacora, fecha: '2026-12-15T01:58:00.000Z', animacion: 'festejando' };
    assert.deepEqual(
      mensajeDeLink([], proyectos, bitFestejoReciente, ahoraMs),
      {
        mensaje: 'Resumen dejado por Claude.',
        enfoque: 'Cierre del día',
        fecha: '2026-12-15T01:58:00.000Z',
        automatico: false,
        animacion: 'festejando',
        etiqueta: '¡Listo, ya quedó!',
        otrosEnMarcha: 0,
      },
    );
    const bitFestejoExpirado = { ...bitacora, fecha: '2026-12-15T01:57:00.000Z', animacion: 'festejando' };
    assert.equal(mensajeDeLink([], proyectos, bitFestejoExpirado, ahoraMs).animacion, 'reposo');
  });

  it('respeta el límite exacto de 3 minutos para el festejo de integración', () => {
    const hacerIntegrado = (ms) => ({
      vivo: false,
      crudo: {
        proyecto: 'link',
        titulo: 'Exacto',
        estado: 'integrado',
        correcciones: 0,
        creado: '2026-12-15T01:00:00.000Z',
        cerrado: '2026-12-15T01:50:00.000Z',
        integrado: new Date(ms).toISOString(),
      },
    });

    // Hace 2 min 59 s: todavía festeja.
    const a2m59s = mensajeDeLink([hacerIntegrado(ahoraMs - 179_000)], proyectos, null, ahoraMs);
    assert.equal(a2m59s.animacion, 'festejando');
    assert.equal(a2m59s.etiqueta, '¡Listo, ya quedó!');

    // Hace exactamente 3 min: pasa a reposo.
    const a3m = mensajeDeLink([hacerIntegrado(ahoraMs - 180_000)], proyectos, null, ahoraMs);
    assert.equal(a3m.animacion, 'reposo');
    assert.equal(a3m.etiqueta, 'Todo bien por aquí');
  });

  it('integrado hace menos de 3 min gana a una bitácora más nueva, y a los 4 min gana la bitácora', () => {
    const tIntegrado = Date.parse('2026-12-15T01:56:00.000Z');
    const tBitacora = Date.parse('2026-12-15T01:56:20.000Z');
    const encargos = [{
      vivo: false,
      crudo: {
        proyecto: 'link',
        titulo: 'Festejo protegido',
        estado: 'integrado',
        correcciones: 0,
        creado: '2026-12-15T01:40:00.000Z',
        cerrado: '2026-12-15T01:55:00.000Z',
        integrado: new Date(tIntegrado).toISOString(),
      },
    }];
    const bitacora = {
      fecha: new Date(tBitacora).toISOString(),
      mensaje: 'Cerramos la sesión tras integrar.',
      enfoque: 'Link',
      animacion: 'reposo',
    };

    // 1 min después de integrar: gana el festejo aunque la bitácora sea 20 s más nueva.
    const alMinuto = mensajeDeLink(encargos, proyectos, bitacora, tIntegrado + 60_000);
    assert.equal(alMinuto.automatico, true);
    assert.equal(alMinuto.animacion, 'festejando');
    assert.equal(alMinuto.etiqueta, '¡Listo, ya quedó!');
    assert.match(alMinuto.mensaje, /Festejo protegido/);

    // 4 min después de integrar: ya terminó el festejo y gana la bitácora más nueva.
    const aLosCuatroMin = mensajeDeLink(encargos, proyectos, bitacora, tIntegrado + 4 * 60_000);
    assert.equal(aLosCuatroMin.automatico, false);
    assert.equal(aLosCuatroMin.animacion, 'reposo');
    assert.equal(aLosCuatroMin.mensaje, 'Cerramos la sesión tras integrar.');
  });

  it('un aprobado viejo no tapa un hecho más reciente ni cambia la animación del mensaje elegido', () => {
    const encargos = [
      {
        vivo: false,
        crudo: {
          id: 'link-001',
          proyecto: 'link',
          titulo: 'Aprobado viejo',
          estado: 'aprobado',
          creado: '2026-12-14T10:00:00.000Z',
          cerrado: '2026-12-14T11:00:00.000Z',
        },
      },
      {
        vivo: false,
        crudo: {
          id: 'web-002',
          proyecto: 'web',
          titulo: 'Cambio reciente',
          estado: 'por-revisar',
          creado: '2026-12-15T00:00:00.000Z',
          ejecuciones: [{ n: 1, fecha: '2026-12-15T01:00:00.000Z', modelo: 'gemini-4-neon-high' }],
        },
      },
    ];

    assert.deepEqual(mensajeDeLink(encargos, proyectos, null, ahoraMs), {
      encargo: 'web-002',
      mensaje: 'Gemini ya acabó «Cambio reciente» de Mi Web. Ahora me toca revisarlo.',
      enfoque: 'Mi Web · Cambio reciente',
      fecha: '2026-12-15T01:00:00.000Z',
      automatico: true,
      animacion: 'revisando',
      etiqueta: 'Le estoy echando un ojo',
      otrosEnMarcha: 0,
    });

    // Tampoco cambia a esperando si el más reciente es un integrado que ya pasó a reposo.
    const conIntegradoMasNuevo = [
      encargos[0],
      {
        vivo: false,
        crudo: {
          id: 'web-003',
          proyecto: 'web',
          titulo: 'Ya integrado',
          estado: 'integrado',
          correcciones: 0,
          creado: '2026-12-15T01:00:00.000Z',
          cerrado: '2026-12-15T01:40:00.000Z',
          integrado: '2026-12-15T01:50:00.000Z',
        },
      },
    ];
    const elegido = mensajeDeLink(conIntegradoMasNuevo, proyectos, null, ahoraMs);
    assert.equal(elegido.animacion, 'reposo');
    assert.equal(elegido.etiqueta, 'Todo bien por aquí');
    assert.match(elegido.mensaje, /Ya integrado/);
  });

  it('pasa a dormido tras más de 2 h solo desde reposo; un aprobado de hace 3 días sigue en esperando', () => {
    const integradoHace3h = [{
      vivo: false,
      crudo: {
        proyecto: 'link',
        titulo: 'Viejo integrado',
        estado: 'integrado',
        correcciones: 0,
        creado: '2026-12-14T22:00:00.000Z',
        cerrado: '2026-12-14T22:50:00.000Z',
        integrado: '2026-12-14T22:55:00.000Z',
      },
    }];
    assert.deepEqual(mensajeDeLink(integradoHace3h, proyectos, null, ahoraMs), {
      mensaje: 'Ando descansando. Lo último que hicimos: Listo, «Viejo integrado» ya está en Link. Salió a la primera.',
      enfoque: 'Link · Viejo integrado',
      fecha: '2026-12-14T22:55:00.000Z',
      automatico: true,
      animacion: 'dormido',
      etiqueta: 'Aquí ando si me necesitas',
      otrosEnMarcha: 0,
    });

    const aprobadoHace3Dias = [{
      vivo: false,
      crudo: {
        proyecto: 'link',
        titulo: 'Espera decisión',
        estado: 'aprobado',
        creado: '2026-12-12T01:00:00.000Z',
        cerrado: '2026-12-12T02:00:00.000Z',
      },
    }];
    const resAprobado = mensajeDeLink(aprobadoHace3Dias, proyectos, null, ahoraMs);
    assert.equal(resAprobado.animacion, 'esperando');
    assert.equal(resAprobado.etiqueta, 'Ya quedó, ¿lo integro?');
    assert.doesNotMatch(resAprobado.mensaje, /^Ando descansando/);

    // Bitácora con esperando de hace 5 horas tampoco se duerme.
    const bitEsperando = {
      fecha: '2026-12-14T20:00:00.000Z',
      mensaje: '¿Seguimos con la fase 2?',
      enfoque: 'Link',
      animacion: 'esperando',
    };
    const resBit = mensajeDeLink([], proyectos, bitEsperando, ahoraMs);
    assert.equal(resBit.animacion, 'esperando');
    assert.equal(resBit.mensaje, '¿Seguimos con la fase 2?');
  });

  it('un preparando de hace más de 30 minutos no cuenta como en marcha', () => {
    const bitacora = {
      fecha: '2026-12-15T01:50:00.000Z',
      mensaje: 'Bitácora actual.',
      enfoque: 'Actual',
    };
    const preparandoViejo = {
      vivo: false,
      crudo: {
        id: 'link-005',
        proyecto: 'link',
        titulo: 'Colgado al preparar',
        estado: 'preparando',
        creado: '2026-12-15T01:20:00.000Z', // 40 min antes de ahoraMs
      },
    };

    assert.deepEqual(mensajeDeLink([preparandoViejo], proyectos, bitacora, ahoraMs), {
      mensaje: 'Bitácora actual.',
      enfoque: 'Actual',
      fecha: '2026-12-15T01:50:00.000Z',
      automatico: false,
      animacion: 'reposo',
      etiqueta: 'Todo bien por aquí',
      otrosEnMarcha: 0,
    });
  });

  it('devuelve null sin datos o si los encargos no tienen ninguna fecha válida', () => {
    assert.equal(mensajeDeLink([], proyectos, null, ahoraMs), null);
    assert.equal(mensajeDeLink([
      { vivo: false, crudo: { proyecto: 'link', titulo: 'Sin fecha', estado: 'aprobado' } },
      { vivo: true, crudo: { proyecto: 'link', titulo: 'Fecha mala', estado: 'trabajando', creado: 'no-es-fecha' } },
    ], proyectos, null, ahoraMs), null);
  });

  it('genera el texto exacto de integrado con 0, 1 y 2 correcciones y terminado por Claude', () => {
    const base = {
      proyecto: 'link',
      titulo: 'Panel',
      estado: 'integrado',
      creado: '2026-12-15T00:00:00.000Z',
      cerrado: '2026-12-15T00:10:00.000Z',
      integrado: '2026-12-15T00:11:00.000Z',
    };

    assert.equal(
      mensajeDeLink([{ vivo: false, crudo: { ...base, correcciones: 0, resueltoPor: 'gemini' } }], proyectos, null, ahoraMs).mensaje,
      'Listo, «Panel» ya está en Link. Salió a la primera.',
    );
    assert.equal(
      mensajeDeLink([{ vivo: false, crudo: { ...base, correcciones: 1, resueltoPor: 'gemini' } }], proyectos, null, ahoraMs).mensaje,
      'Listo, «Panel» ya está en Link. Le hicimos 1 corrección.',
    );
    assert.equal(
      mensajeDeLink([{ vivo: false, crudo: { ...base, correcciones: 2, resueltoPor: 'gemini' } }], proyectos, null, ahoraMs).mensaje,
      'Listo, «Panel» ya está en Link. Le hicimos 2 correcciones.',
    );
    assert.equal(
      mensajeDeLink([{ vivo: false, crudo: { ...base, correcciones: 2, resueltoPor: 'claude' } }], proyectos, null, ahoraMs).mensaje,
      'Listo, «Panel» ya está en Link. Lo terminé yo.',
    );
  });

  it('devuelve otrosEnMarcha correcto con 0, 1 y 3 jobs en marcha', () => {
    const bitacora = { fecha: '2026-12-15T01:50:00.000Z', mensaje: 'En calma.', enfoque: 'Link' };
    const hacerVivo = (id, minuto) => ({
      vivo: true,
      crudo: {
        id,
        proyecto: 'link',
        titulo: `Job ${id}`,
        modeloInicial: 'gemini-4-neon-medium',
        creado: `2026-12-15T01:${String(minuto).padStart(2, '0')}:00.000Z`,
        estado: 'trabajando',
        correcciones: 0,
        ejecuciones: [],
      },
    });

    // 0 jobs en marcha
    assert.equal(mensajeDeLink([], proyectos, bitacora, ahoraMs).otrosEnMarcha, 0);
    // 1 job en marcha
    assert.equal(mensajeDeLink([hacerVivo('link-001', 40)], proyectos, bitacora, ahoraMs).otrosEnMarcha, 0);
    // 3 jobs en marcha -> elige el más reciente y otrosEnMarcha = 2
    const conTres = mensajeDeLink(
      [hacerVivo('link-001', 40), hacerVivo('link-002', 55), hacerVivo('link-003', 48)],
      proyectos,
      bitacora,
      ahoraMs,
    );
    assert.equal(conTres.encargo, 'link-002');
    assert.equal(conTres.otrosEnMarcha, 2);
  });

  it('usa pensando cuando hay sesión ocupada sin job en marcha, y gana el job cuando sí hay uno en marcha', () => {
    const bitacora = { fecha: '2026-12-15T01:50:00.000Z', mensaje: 'Revisando cambios.', enfoque: 'Link' };
    const sesionesBusy = [{ sessionId: 's-1', status: 'busy' }];
    const sesionesIdle = [{ sessionId: 's-1', status: 'idle' }];

    // Sin job en marcha + sesión ocupada -> pensando, etiqueta Claude está analizando, mismo texto
    const conBusy = mensajeDeLink([], proyectos, bitacora, ahoraMs, { sesiones: sesionesBusy });
    assert.equal(conBusy.animacion, 'pensando');
    assert.equal(conBusy.etiqueta, 'Claude está analizando');
    assert.equal(conBusy.mensaje, 'Revisando cambios.');
    assert.equal(conBusy.otrosEnMarcha, 0);

    // Sin job en marcha + sesión idle -> se queda en reposo
    const conIdle = mensajeDeLink([], proyectos, bitacora, ahoraMs, { sesiones: sesionesIdle });
    assert.equal(conIdle.animacion, 'reposo');

    // Con job en marcha + sesión ocupada -> gana la animación del job
    const jobVivo = {
      vivo: true,
      crudo: {
        id: 'link-010',
        proyecto: 'link',
        titulo: 'Animación',
        modeloInicial: 'gemini-4-neon-medium',
        creado: '2026-12-15T01:55:00.000Z',
        estado: 'trabajando',
        correcciones: 0,
        ejecuciones: [],
      },
    };
    const conJobYBusy = mensajeDeLink([jobVivo], proyectos, bitacora, ahoraMs, { sesiones: sesionesBusy });
    assert.equal(conJobYBusy.animacion, 'trabajando');
    assert.equal(conJobYBusy.etiqueta, 'Gemini está chambeando');

    // Bitácora puede pedir pensando explícitamente
    const bitPensando = mensajeDeLink([], proyectos, { ...bitacora, animacion: 'pensando' }, ahoraMs);
    assert.equal(bitPensando.animacion, 'pensando');
    assert.equal(bitPensando.etiqueta, 'Claude está analizando');

    // Con sesión ocupada, avisos importantes no se tapan con pensando
    const aprobado = {
      vivo: false,
      crudo: {
        id: 'link-011',
        proyecto: 'link',
        titulo: 'Listo para integrar',
        estado: 'aprobado',
        creado: '2026-12-15T01:00:00.000Z',
        cerrado: '2026-12-15T01:55:00.000Z',
      },
    };
    assert.equal(mensajeDeLink([aprobado], proyectos, null, ahoraMs, { sesiones: sesionesBusy }).animacion, 'esperando');

    const interrumpido = {
      vivo: false,
      crudo: {
        id: 'link-012',
        proyecto: 'link',
        titulo: 'Cortado',
        estado: 'interrumpido',
        creado: '2026-12-15T01:00:00.000Z',
        ejecuciones: [{ n: 1, fecha: '2026-12-15T01:55:00.000Z' }],
      },
    };
    assert.equal(mensajeDeLink([interrumpido], proyectos, null, ahoraMs, { sesiones: sesionesBusy }).animacion, 'mareado');

    const integradoReciente = {
      vivo: false,
      crudo: {
        id: 'link-013',
        proyecto: 'link',
        titulo: 'Recién integrado',
        estado: 'integrado',
        correcciones: 0,
        creado: '2026-12-15T01:40:00.000Z',
        cerrado: '2026-12-15T01:58:00.000Z',
        integrado: '2026-12-15T01:59:00.000Z',
      },
    };
    assert.equal(mensajeDeLink([integradoReciente], proyectos, null, ahoraMs, { sesiones: sesionesBusy }).animacion, 'festejando');

    // Mensaje de hace 3 horas con sesión ocupada pasa a pensando (no dormido) sin prefijo de descanso
    const bitVieja = { fecha: '2026-12-14T23:00:00.000Z', mensaje: 'Cierre anterior.', enfoque: 'Link' };
    const conViejaYBusy = mensajeDeLink([], proyectos, bitVieja, ahoraMs, { sesiones: sesionesBusy });
    assert.equal(conViejaYBusy.animacion, 'pensando');
    assert.equal(conViejaYBusy.etiqueta, 'Claude está analizando');
    assert.equal(conViejaYBusy.mensaje, 'Cierre anterior.');

    // Bitácora con trabajando y sesión ocupada pasa a pensando
    const bitTrabajando = { ...bitacora, animacion: 'trabajando' };
    const conBitTrabajando = mensajeDeLink([], proyectos, bitTrabajando, ahoraMs, { sesiones: sesionesBusy });
    assert.equal(conBitTrabajando.animacion, 'pensando');
    assert.equal(conBitTrabajando.etiqueta, 'Claude está analizando');
  });
});

describe('avisos automáticos del inicio', async () => {
  const { avisosAutomaticos } = await import('../panel/servidor.mjs');
  it('anota lo que espera revisión, integración o quedó cortado', () => {
    const a = avisosAutomaticos([
      { id: 'p-001', proyecto: 'p', titulo: 'Uno', espera: 'revisar' },
      { id: 'p-002', proyecto: 'p', titulo: 'Dos', espera: 'integrar' },
      { id: 'p-003', proyecto: 'p', titulo: 'Tres', espera: 'continuar' },
      { id: 'p-004', proyecto: 'p', titulo: 'Cuatro', espera: null, vivo: true },
      { id: 'p-005', proyecto: 'p', titulo: 'Cinco', espera: null },
    ], [{ id: 'p', nombre: 'Proyecto' }]);
    assert.deepEqual(a.map((x) => x.tipo), ['revisar', 'integrar', 'continuar', 'trabajando']);
    assert.equal(a[0].proyecto, 'Proyecto');
  });
});

describe('continuar un encargo en Claude', async () => {
  const { planContinuar, comandoVisible } = await import('../panel/continuar.mjs');
  it('retoma la sesión en una copia si existe y si no abre una nueva en el proyecto', () => {
    const e = { id: 'p-001', sesion: { id: '11111111-2222-3333-4444-555555555555' } };
    const con = planContinuar(e, 'C:/p', { ubicar: () => ({ cwd: 'C:/s' }) });
    assert.deepEqual([con.modo, con.cwd, con.args], ['retomar', 'C:/s', ['--resume', e.sesion.id, '--fork-session']]);
    const sin = planContinuar({ id: 'p-001' }, 'C:/p', { ubicar: () => null });
    assert.equal(sin.modo, 'nueva');
    assert.equal(sin.cwd, 'C:/p');
    assert.doesNotMatch(sin.args[0], /[;"]/);
    assert.match(comandoVisible('C:/a b/claude.exe', con), /^cd C:\/s; "C:\/a b\/claude.exe" --resume/);
  });

  it('solo acepta la acción desde el propio panel', async () => {
    const s = crearServidor({ puerto: 0, autoMedir: false, autoCuota: false, sinLanzar: true });
    const puerto = await s.iniciar();
    try {
      const sinCabecera = await peticion({ puerto, metodo: 'POST', ruta: '/api/encargos/x-001/continuar' });
      assert.equal(sinCabecera.status, 403);
      const ajeno = await peticion({ puerto, metodo: 'POST', ruta: '/api/encargos/x-001/continuar', cabeceras: { 'X-Link': '1', Origin: 'https://malo.example' } });
      assert.equal(ajeno.status, 403);
      const noExiste = await peticion({ puerto, metodo: 'POST', ruta: '/api/encargos/zzz-999/continuar', cabeceras: { 'X-Link': '1' } });
      assert.equal(noExiste.status, 404);
    } finally {
      await s.cerrar();
    }
  });
});
