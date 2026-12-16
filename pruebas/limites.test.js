import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { guardarJson, leerJson } from '../scripts/datos.mjs';
import { parsearUsoClaude } from '../panel/limites.mjs';
import { crearServidor } from '../panel/servidor.mjs';

function peticion({ puerto, metodo = 'POST', ruta = '/api/claude/limites', cabeceras = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: puerto,
      method: metodo,
      path: ruta,
      headers: { Host: `127.0.0.1:${puerto}`, ...cabeceras },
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

describe('parsearUsoClaude', () => {
  it('parsea el ejemplo real de claude -p /usage con fechas en la zona indicada', () => {
    const ejemplo = [
      'You are currently using your subscription to power your Claude Code usage',
      '',
      'Current session: 20% used · 36m of 5h · resets Dec 15, 5:10pm (America/Mexico_City)',
      'Current week (all models): 19% used · day 2 of 7 · resets Dec 21, 12pm (America/Mexico_City)',
      'Current week (Sonnet): 8% used · resets Dec 21, 12pm (America/Mexico_City)',
      '',
      "What's contributing to your usage?",
      'Last 24h · 383 requests · 5 sessions',
      '  93%  Start fresh when you switch tasks',
    ].join('\n');

    const ahoraMs = Date.parse('2026-12-15T18:00:00.000Z'); // 12:00pm en America/Mexico_City
    const ventanas = parsearUsoClaude(ejemplo, ahoraMs);

    assert.deepEqual(ventanas, [
      { nombre: '5-hour limit', usado: 20, reinicia: '2026-12-15T23:10:00.000Z' },
      { nombre: 'Weekly · all models', usado: 19, reinicia: '2026-12-21T18:00:00.000Z' },
      { nombre: 'Weekly · Sonnet', usado: 8, reinicia: '2026-12-21T18:00:00.000Z' },
    ]);
  });

  it('interpreta solo hora (hoy más tarde y mañana si ya pasó)', () => {
    const texto = 'Current session: 45% used · resets 5:10pm (America/Mexico_City)';

    // A las 12:00pm hora local (18:00Z), 5:10pm ocurre hoy (23:10Z).
    const antes = parsearUsoClaude(texto, Date.parse('2026-12-15T18:00:00.000Z'));
    assert.deepEqual(antes, [{ nombre: '5-hour limit', usado: 45, reinicia: '2026-12-15T23:10:00.000Z' }]);

    // A las 6:00pm hora local (00:00Z del 16), 5:10pm ya pasó hoy -> ocurre mañana 16 (23:10Z del 16).
    const despues = parsearUsoClaude(texto, Date.parse('2026-12-16T00:00:00.000Z'));
    assert.deepEqual(despues, [{ nombre: '5-hour limit', usado: 45, reinicia: '2026-12-16T23:10:00.000Z' }]);
  });

  it('resuelve el cambio de año eligiendo el futuro más cercano', () => {
    const texto = 'Current week (all models): 12% used · resets Jan 2, 10:30am (America/Mexico_City)';
    const ahoraMs = Date.parse('2026-12-29T18:00:00.000Z');
    const ventanas = parsearUsoClaude(texto, ahoraMs);
    assert.deepEqual(ventanas, [{ nombre: 'Weekly · all models', usado: 12, reinicia: '2027-01-02T16:30:00.000Z' }]);
  });

  it('interpreta correctamente 12am (medianoche) y 12pm (mediodía)', () => {
    const texto = [
      'Current session: 10% used · resets Dec 16, 12am (UTC)',
      'Current week (all models): 25% used · resets Dec 16, 12pm (UTC)',
    ].join('\n');
    const ahoraMs = Date.parse('2026-12-15T15:00:00.000Z');
    const ventanas = parsearUsoClaude(texto, ahoraMs);
    assert.deepEqual(ventanas, [
      { nombre: '5-hour limit', usado: 10, reinicia: '2026-12-16T00:00:00.000Z' },
      { nombre: 'Weekly · all models', usado: 25, reinicia: '2026-12-16T12:00:00.000Z' },
    ]);
  });

  it('conserva el porcentaje con reinicia: null si la fecha no se entiende y devuelve [] sin límites', () => {
    const sinFechaValida = parsearUsoClaude(
      'Current session: 64% used · resets pronto (Zona/Invalida)',
      Date.parse('2026-12-15T18:00:00.000Z'),
    );
    assert.deepEqual(sinFechaValida, [{ nombre: '5-hour limit', usado: 64, reinicia: null }]);

    assert.deepEqual(parsearUsoClaude('Last 24h · 383 requests\n  93%  Start fresh'), []);
    assert.deepEqual(parsearUsoClaude(''), []);
  });
});

describe('POST /api/claude/limites', () => {
  let base;
  let home;
  let fakeExe;
  const origEnv = {
    LINK_HOME: process.env.LINK_HOME,
    LINK_CLAUDE: process.env.LINK_CLAUDE,
    LINK_AGY: process.env.LINK_AGY,
  };

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-limites-'));
    home = path.join(base, 'home');
    fakeExe = path.join(base, 'claude.exe');
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(fakeExe, '');
    process.env.LINK_HOME = home;
    process.env.LINK_CLAUDE = fakeExe;
    process.env.LINK_AGY = path.join(base, 'agy-inexistente.exe');
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('rechaza origen ajeno y peticiones sin cabecera X-Link, y devuelve 409 sin Claude Code', async () => {
    let llamadas = 0;
    const instancia = crearServidor({
      puerto: 0, autoMedir: false, autoCuota: false, sinLanzar: true,
      consultarLimites: async () => { llamadas++; return { visto: '2026-12-15T18:00:00.000Z', ventanas: [] }; },
    });
    const puerto = await instancia.iniciar();
    try {
      const sinCab = await peticion({ puerto });
      assert.equal(sinCab.status, 403);

      const ajeno = await peticion({ puerto, cabeceras: { 'X-Link': '1', Origin: 'https://sitio-ajeno.example' } });
      assert.equal(ajeno.status, 403);

      process.env.LINK_CLAUDE = '';
      const sinClaude = await peticion({ puerto, cabeceras: { 'X-Link': '1' } });
      assert.equal(sinClaude.status, 409);
      assert.equal(llamadas, 0);
    } finally {
      await instancia.cerrar();
    }
  });

  it('actualiza solo el campo claude, conserva plan, fecha y mensaje y relee antes de escribir', async () => {
    const fSaludo = path.join(home, 'saludo.json');
    guardarJson(fSaludo, {
      fecha: '2026-12-15T10:00:00.000Z',
      mensaje: 'Mensaje original de Link.',
      enfoque: 'Panel',
      pendientes: ['A'],
      sugerencias: ['B'],
      claude: { plan: 'Pro', visto: '2026-12-15T07:00:00.000Z', ventanas: [] },
    });

    const ventanasNuevas = [
      { nombre: '5-hour limit', usado: 20, reinicia: '2026-12-15T23:10:00.000Z' },
      { nombre: 'Weekly · all models', usado: 19, reinicia: '2026-12-21T18:00:00.000Z' },
    ];
    const instancia = crearServidor({
      puerto: 0, autoMedir: false, autoCuota: false, sinLanzar: true,
      consultarLimites: async () => {
        // Simula una actualización externa mientras Claude respondía: debe conservarse al releer.
        const actual = leerJson(fSaludo);
        guardarJson(fSaludo, { ...actual, pendientes: ['A', 'Nueva pendiente'] });
        return { visto: '2026-12-15T18:05:00.000Z', ventanas: ventanasNuevas };
      },
    });
    const puerto = await instancia.iniciar();
    try {
      const r = await peticion({ puerto, cabeceras: { 'X-Link': '1', Origin: `http://127.0.0.1:${puerto}` } });
      assert.equal(r.status, 200);
      assert.deepEqual(r.json, {
        ok: true,
        claude: { visto: '2026-12-15T18:05:00.000Z', plan: 'Pro', ventanas: ventanasNuevas },
      });

      const guardado = leerJson(fSaludo);
      assert.equal(guardado.fecha, '2026-12-15T10:00:00.000Z');
      assert.equal(guardado.mensaje, 'Mensaje original de Link.');
      assert.equal(guardado.enfoque, 'Panel');
      assert.deepEqual(guardado.pendientes, ['A', 'Nueva pendiente']);
      assert.deepEqual(guardado.claude, r.json.claude);
    } finally {
      await instancia.cerrar();
    }
  });

  it('crea saludo.json solo con claude si no existía', async () => {
    const fSaludo = path.join(home, 'saludo.json');
    const ventanas = [{ nombre: '5-hour limit', usado: 5, reinicia: '2026-12-15T23:10:00.000Z' }];
    const instancia = crearServidor({
      puerto: 0, autoMedir: false, autoCuota: false, sinLanzar: true,
      consultarLimites: async () => ({ visto: '2026-12-15T18:10:00.000Z', ventanas }),
    });
    const puerto = await instancia.iniciar();
    try {
      const r = await peticion({ puerto, cabeceras: { 'X-Link': '1' } });
      assert.equal(r.status, 200);
      const guardado = leerJson(fSaludo);
      assert.deepEqual(Object.keys(guardado), ['claude']);
      assert.deepEqual(guardado.claude, { visto: '2026-12-15T18:10:00.000Z', ventanas });
    } finally {
      await instancia.cerrar();
    }
  });

  it('si saludo.json existe pero está dañado no lo sobrescribe y devuelve 502', async () => {
    const fSaludo = path.join(home, 'saludo.json');
    const contenidoRoto = '{ "mensaje": "no borrar", roto';
    fs.writeFileSync(fSaludo, contenidoRoto, 'utf8');

    const ventanas = [{ nombre: '5-hour limit', usado: 15, reinicia: '2026-12-15T23:10:00.000Z' }];
    const instancia = crearServidor({
      puerto: 0, autoMedir: false, autoCuota: false, sinLanzar: true,
      consultarLimites: async () => ({ visto: '2026-12-15T18:15:00.000Z', ventanas }),
    });
    const puerto = await instancia.iniciar();
    try {
      const r = await peticion({ puerto, cabeceras: { 'X-Link': '1' } });
      assert.equal(r.status, 502);
      assert.equal(fs.readFileSync(fSaludo, 'utf8'), contenidoRoto);

      // También protege si el archivo existe con un valor JSON que no es un objeto.
      fs.writeFileSync(fSaludo, '[]', 'utf8');
      const rArr = await peticion({ puerto, cabeceras: { 'X-Link': '1' } });
      assert.equal(rArr.status, 502);
      assert.equal(fs.readFileSync(fSaludo, 'utf8'), '[]');
    } finally {
      await instancia.cerrar();
    }
  });

  it('si falla devuelve 502 con mensaje sencillo sin exponer salida ni alterar saludo.json', async () => {
    const fSaludo = path.join(home, 'saludo.json');
    const previo = {
      fecha: '2026-12-15T10:00:00.000Z',
      mensaje: 'Intacto',
      claude: { plan: 'Pro', visto: '2026-12-15T07:00:00.000Z', ventanas: [{ nombre: '5-hour limit', usado: 34, reinicia: null }] },
    };
    guardarJson(fSaludo, previo);

    const salidaSensible = 'STDERR_SECRETO_INTERNO_12345';
    const instancia = crearServidor({
      puerto: 0, autoMedir: false, autoCuota: false, sinLanzar: true,
      consultarLimites: async () => { throw new Error(salidaSensible); },
    });
    const puerto = await instancia.iniciar();
    try {
      const r = await peticion({ puerto, cabeceras: { 'X-Link': '1' } });
      assert.equal(r.status, 502);
      assert.equal(typeof r.json.error, 'string');
      assert.equal(r.texto.includes(salidaSensible), false);
      assert.deepEqual(leerJson(fSaludo), previo);
    } finally {
      await instancia.cerrar();
    }
  });

  it('comparte una sola consulta cuando llegan dos pedidos a la vez', async () => {
    let llamadas = 0;
    let resolver;
    const instancia = crearServidor({
      puerto: 0, autoMedir: false, autoCuota: false, sinLanzar: true,
      consultarLimites: () => {
        llamadas++;
        return new Promise((res) => { resolver = res; });
      },
    });
    const puerto = await instancia.iniciar();
    const ventanas = [{ nombre: '5-hour limit', usado: 11, reinicia: '2026-12-15T23:10:00.000Z' }];
    let p1;
    let p2;
    try {
      const dosPedidos = new Promise((resolve, reject) => {
        let recibidos = 0;
        const tope = setTimeout(() => {
          instancia.server.off('request', alRecibir);
          reject(new Error(`Solo llegaron ${recibidos} de 2 pedidos en 5 s`));
        }, 5000);
        const alRecibir = () => {
          recibidos++;
          if (recibidos === 2) {
            clearTimeout(tope);
            instancia.server.off('request', alRecibir);
            setImmediate(resolve);
          }
        };
        instancia.server.on('request', alRecibir);
      });

      p1 = peticion({ puerto, cabeceras: { 'X-Link': '1' } });
      p2 = peticion({ puerto, cabeceras: { 'X-Link': '1' } });
      await dosPedidos;
      assert.equal(llamadas, 1);

      resolver({ visto: '2026-12-15T18:20:00.000Z', ventanas });
      resolver = null;

      const [r1, r2] = await Promise.all([p1, p2]);
      assert.equal(llamadas, 1);
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.deepEqual(r1.json, r2.json);
    } finally {
      if (resolver) resolver({ visto: '2026-12-15T18:20:00.000Z', ventanas });
      await Promise.allSettled([p1, p2]);
      await instancia.cerrar();
    }
  });
});
