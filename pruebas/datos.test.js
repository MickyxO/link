import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  guardarJson,
  leerJson,
  medirUsoClaude,
  usoClaude,
  consumo,
  consumoPorDia,
  fechaLocal,
} from '../scripts/datos.mjs';

const DATOS_URL = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'datos.mjs')).href;

function crearEntorno() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-datos-'));
  const home = path.join(base, 'home');
  const claude = path.join(base, 'claude');
  const repo = path.join(base, 'repos', 'mi-app');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(claude, { recursive: true });
  fs.mkdirSync(repo, { recursive: true });

  process.env.LINK_HOME = home;
  process.env.LINK_CLAUDE_DIR = claude;
  process.env.LINK_AGY = path.join(base, 'no-existe-agy.exe');

  guardarJson(path.join(home, 'proyectos', 'mi-app', 'proyecto.json'), {
    id: 'mi-app',
    nombre: 'Mi App',
    ruta: repo,
    verificaciones: [],
    enlaces: [],
    instalar: [],
    permitidos: [],
  });

  return { base, home, claude, repo };
}

function lineaUso({ id, cwd, modelo = 'claude-opus-4-6', timestamp, entrada = 0, salida = 0, cacheLeida = 0, cacheEscrita = 0 }) {
  return JSON.stringify({
    cwd,
    timestamp,
    message: {
      id,
      model: modelo,
      usage: {
        input_tokens: entrada,
        output_tokens: salida,
        cache_read_input_tokens: cacheLeida,
        cache_creation_input_tokens: cacheEscrita,
      },
    },
  });
}

describe('medición incremental de Claude y consumo por día', () => {
  let env;
  const origEnv = {
    LINK_HOME: process.env.LINK_HOME,
    LINK_CLAUDE_DIR: process.env.LINK_CLAUDE_DIR,
    LINK_AGY: process.env.LINK_AGY,
  };

  beforeEach(() => {
    env = crearEntorno();
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(env.base, { recursive: true, force: true });
  });

  it('mide por día en hora local, compara rutas en Windows e incluye ejecuciones de agy', () => {
    const tsDia1 = new Date(2026, 4, 10, 14, 30, 0).toISOString();
    const tsDia2 = new Date(2026, 4, 11, 9, 15, 0).toISOString();
    const cwdMayusYBarras = env.repo.toUpperCase().replaceAll('\\', '/');
    const cwdCopia = path.join(env.home, 'trabajo', 'mi-app-001');

    const archivo = path.join(env.claude, 'sesion-1.jsonl');
    fs.writeFileSync(archivo, [
      lineaUso({ id: 'm1', cwd: cwdMayusYBarras, timestamp: tsDia1, entrada: 100, salida: 40, cacheLeida: 20, cacheEscrita: 10 }),
      lineaUso({ id: 'm2', cwd: cwdCopia, timestamp: tsDia2, entrada: 50, salida: 25 }),
      lineaUso({ id: 'm3', cwd: path.join(env.base, 'ajeno'), timestamp: tsDia1, entrada: 10, salida: 5 }),
      lineaUso({ id: 'm4', cwd: env.repo, modelo: '<synthetic>', timestamp: tsDia1, entrada: 999, salida: 999 }),
    ].join('\n') + '\n');

    guardarJson(path.join(env.home, 'proyectos', 'mi-app', 'encargos', 'mi-app-001', 'encargo.json'), {
      id: 'mi-app-001',
      proyecto: 'mi-app',
      titulo: 'Prueba',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: tsDia1,
      estado: 'integrado',
      correcciones: 0,
      usoAcumulado: { input_tokens: 99999, output_tokens: 99999, thinking_tokens: 0, cache_read_tokens: 0 },
      ejecuciones: [
        {
          n: 1,
          fecha: tsDia1,
          modelo: 'gemini-4-neon-high',
          segundos: 12,
          uso: { input_tokens: 200, output_tokens: 80, thinking_tokens: 10, cache_read_tokens: 30 },
        },
        {
          n: 2,
          fecha: tsDia2,
          modelo: 'gemini-pro-orchestrator-neon',
          segundos: 20,
          uso: { input_tokens: 300, output_tokens: 120, thinking_tokens: 0, cache_read_tokens: 40 },
        },
      ],
    });

    const totales = usoClaude();
    assert.deepEqual(totales['mi-app|claude-opus-4-6'], [150, 65, 20, 10]);
    assert.deepEqual(totales['(no registrados)|claude-opus-4-6'], [10, 5, 0, 0]);

    const guardado = leerJson(path.join(env.home, 'uso-claude.json'));
    assert.equal(guardado.version, 2);
    assert.ok(guardado.archivos['sesion-1.jsonl']);
    assert.equal(typeof guardado.archivos['sesion-1.jsonl'].tam, 'number');
    assert.equal(typeof guardado.archivos['sesion-1.jsonl'].mtime, 'number');

    const porDia = consumoPorDia();
    const d1 = fechaLocal(tsDia1);
    const d2 = fechaLocal(tsDia2);

    const claudeD1 = porDia.find((f) => f.fecha === d1 && f.proyecto === 'mi-app' && f.modelo === 'claude-opus-4-6');
    assert.deepEqual(claudeD1, {
      fecha: d1,
      proyecto: 'mi-app',
      modelo: 'claude-opus-4-6',
      proveedor: 'claude',
      entrada: 100,
      salida: 40,
      cacheLeida: 20,
      cacheEscrita: 10,
    });

    const claudeD2 = porDia.find((f) => f.fecha === d2 && f.proyecto === 'mi-app' && f.modelo === 'claude-opus-4-6');
    assert.equal(claudeD2.entrada, 50);
    assert.equal(claudeD2.salida, 25);
    assert.equal(claudeD2.proveedor, 'claude');

    const agyD1 = porDia.find((f) => f.fecha === d1 && f.proyecto === 'mi-app' && f.modelo === 'gemini-4-neon-high');
    assert.deepEqual(agyD1, {
      fecha: d1,
      proyecto: 'mi-app',
      modelo: 'gemini-4-neon-high',
      proveedor: 'antigravity',
      entrada: 200,
      salida: 80,
      cacheLeida: 30,
      cacheEscrita: 0,
      limite: (200 + 80 * 5 + 30 * 0.1) * (9.3 / 1e6),
      limiteMedido: 0,
      limiteSinDato: 0,
    });

    const agyD2 = porDia.find((f) => f.fecha === d2 && f.modelo === 'gemini-pro-orchestrator-neon (mixto)');
    assert.equal(agyD2.proveedor, 'antigravity');
    assert.equal(agyD2.entrada, 300);
    assert.equal(agyD2.limiteMedido, 0);
    assert.equal(agyD2.limiteSinDato, 0);
    assert.ok(Math.abs(agyD2.limite - (300 + 120 * 5 + 40 * 0.1) * (9.3 / 1e6)) < 1e-9);
    assert.equal('limite' in claudeD1, false);
    assert.equal('limiteMedido' in claudeD1, false);
    assert.equal('limiteSinDato' in claudeD1, false);

    const sumado = consumo();
    const claudeTotal = sumado.find((x) => x.proyecto === 'mi-app' && x.modelo === 'claude-opus-4-6');
    assert.equal(claudeTotal.entrada, 150);
    assert.equal(claudeTotal.salida, 65);
  });

  it('deduplica ids repetidos dentro de un archivo (gana el último) y entre archivos (gana el primero)', () => {
    const ts = new Date(2026, 4, 12, 10, 0, 0).toISOString();
    fs.writeFileSync(path.join(env.claude, 'a.jsonl'), [
      lineaUso({ id: 'dup-interno', cwd: env.repo, timestamp: ts, entrada: 10, salida: 1 }),
      lineaUso({ id: 'dup-interno', cwd: env.repo, timestamp: ts, entrada: 40, salida: 9 }),
      lineaUso({ id: 'dup-entre', cwd: env.repo, timestamp: ts, entrada: 100, salida: 20 }),
    ].join('\n') + '\n');

    fs.writeFileSync(path.join(env.claude, 'b.jsonl'), [
      lineaUso({ id: 'dup-entre', cwd: env.repo, timestamp: ts, entrada: 500, salida: 500 }),
      lineaUso({ id: 'solo-b', cwd: env.repo, timestamp: ts, entrada: 7, salida: 3 }),
    ].join('\n') + '\n');

    const totales = usoClaude();
    assert.deepEqual(totales['mi-app|claude-opus-4-6'], [147, 32, 0, 0]);

    const ids = leerJson(path.join(env.home, 'uso-claude-ids.json'));
    assert.equal(ids['dup-interno'], 'a.jsonl');
    assert.equal(ids['dup-entre'], 'a.jsonl');
    assert.equal(ids['solo-b'], 'b.jsonl');
  });

  it('no vuelve a leer archivos sin cambios y re-lee solo cuando crece un archivo', () => {
    const ts = new Date(2026, 4, 13, 12, 0, 0).toISOString();
    const fA = path.join(env.claude, 'a.jsonl');
    const fB = path.join(env.claude, 'b.jsonl');
    const tFija = new Date(2026, 4, 13, 12, 0, 0);
    fs.writeFileSync(fA, lineaUso({ id: 'a1', cwd: env.repo, timestamp: ts, entrada: 10, salida: 2 }) + '\n');
    fs.utimesSync(fA, tFija, tFija);
    fs.writeFileSync(fB, lineaUso({ id: 'b1', cwd: env.repo, timestamp: ts, entrada: 20, salida: 4 }) + '\n');

    const r1 = medirUsoClaude();
    assert.equal(r1.leidos, 2);

    // Segunda medición sin cambios: no lee ningún archivo.
    const r2 = medirUsoClaude();
    assert.equal(r2.leidos, 0);

    // Confirmación caja negra: si cambiamos el contenido manteniendo mismo tamaño y mtime, no se re-lee.
    const stAntes = fs.statSync(fA);
    const reemplazo = lineaUso({ id: 'a1', cwd: env.repo, timestamp: ts, entrada: 99, salida: 9 }) + '\n';
    assert.equal(Buffer.byteLength(reemplazo), stAntes.size);
    fs.writeFileSync(fA, reemplazo);
    fs.utimesSync(fA, tFija, tFija);
    const r2b = medirUsoClaude();
    assert.equal(r2b.leidos, 0);
    assert.deepEqual(usoClaude()['mi-app|claude-opus-4-6'], [30, 6, 0, 0]);

    // Al crecer a.jsonl, solo se re-lee a.jsonl y actualiza el id propio + agrega el nuevo.
    fs.appendFileSync(fA, [
      lineaUso({ id: 'a1', cwd: env.repo, timestamp: ts, entrada: 50, salida: 8 }),
      lineaUso({ id: 'a2', cwd: env.repo, timestamp: ts, entrada: 5, salida: 1 }),
      lineaUso({ id: 'b1', cwd: env.repo, timestamp: ts, entrada: 999, salida: 999 }), // pertenece a b.jsonl
    ].join('\n') + '\n');

    const r3 = medirUsoClaude();
    assert.equal(r3.leidos, 1);
    assert.deepEqual(usoClaude()['mi-app|claude-opus-4-6'], [75, 13, 0, 0]);
  });

  it('reparte una sesión de otra carpeta entre los proyectos de sus encargos', () => {
    const SES = '11111111-2222-3333-4444-555555555555';
    const hora = (h) => new Date(2026, 4, 13, h, 0, 0).toISOString();
    const otra = path.join(env.base, 'otra');
    const repo2 = path.join(env.base, 'repos', 'web');
    guardarJson(path.join(env.home, 'proyectos', 'web', 'proyecto.json'), { id: 'web', nombre: 'Web', ruta: repo2 });
    const encargo = (pid, n, h) => guardarJson(path.join(env.home, 'proyectos', pid, 'encargos', `${pid}-${n}`, 'encargo.json'), {
      id: `${pid}-${n}`, proyecto: pid, creado: hora(h), sesion: { id: SES, fecha: hora(h) },
    });
    const sub = path.join(env.claude, 'x', SES, 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(env.claude, 'x', `${SES}.jsonl`), [
      lineaUso({ id: 'r1', cwd: otra, timestamp: hora(8), salida: 1 }),
      lineaUso({ id: 'r2', cwd: otra, timestamp: hora(10), salida: 10 }),
      lineaUso({ id: 'r3', cwd: otra, timestamp: hora(12), salida: 100 }),
      lineaUso({ id: 'r4', cwd: env.repo, timestamp: hora(13), salida: 1000 }),
    ].join('\n') + '\n');
    fs.writeFileSync(path.join(sub, 'agent-a.jsonl'), lineaUso({ id: 's1', cwd: otra, timestamp: hora(12), salida: 5 }) + '\n');
    fs.writeFileSync(path.join(env.claude, 'x', 'ajena.jsonl'), lineaUso({ id: 'z1', cwd: otra, timestamp: hora(12), salida: 7 }) + '\n');

    const M = 'claude-opus-4-6';
    const salidas = () => Object.fromEntries(Object.entries(usoClaude()).map(([k, v]) => [k.replace(`|${M}`, ''), v[1]]));
    assert.deepEqual(salidas(), { '(no registrados)': 123, 'mi-app': 1000 });

    // Al aparecer encargos se vuelve a repartir aunque el historial no haya cambiado.
    encargo('mi-app', '001', 9);
    encargo('web', '001', 11);
    assert.equal(medirUsoClaude().leidos, 2);
    assert.equal(medirUsoClaude().leidos, 0);
    // Antes del primer encargo queda fuera, y la carpeta de un proyecto manda sobre el encargo.
    assert.deepEqual(salidas(), { '(no registrados)': 8, 'mi-app': 1010, web: 105 });
    assert.equal(consumoPorDia().find((f) => f.proyecto === 'web').salida, 105);
  });

  it('conserva lo medido de un archivo borrado y mantiene sus dueños de id', () => {
    const ts = new Date(2026, 4, 14, 15, 0, 0).toISOString();
    const fViejo = path.join(env.claude, 'viejo.jsonl');
    fs.writeFileSync(fViejo, lineaUso({ id: 'id-viejo', cwd: env.repo, timestamp: ts, entrada: 80, salida: 20 }) + '\n');

    assert.deepEqual(usoClaude()['mi-app|claude-opus-4-6'], [80, 20, 0, 0]);

    // Claude borra el historial viejo y aparece uno nuevo que repite el mismo message.id.
    fs.unlinkSync(fViejo);
    fs.writeFileSync(path.join(env.claude, 'nuevo.jsonl'), [
      lineaUso({ id: 'id-viejo', cwd: env.repo, timestamp: ts, entrada: 80, salida: 20 }),
      lineaUso({ id: 'id-nuevo', cwd: env.repo, timestamp: ts, entrada: 30, salida: 10 }),
    ].join('\n') + '\n');

    assert.deepEqual(usoClaude()['mi-app|claude-opus-4-6'], [110, 30, 0, 0]);
  });

  it('migra el formato anterior: re-mide existentes con fecha y conserva borrados con sin-fecha sin duplicar', () => {
    const ts = new Date(2026, 4, 15, 11, 0, 0).toISOString();
    const sub = path.join(env.claude, 'proj');
    fs.mkdirSync(sub, { recursive: true });
    const claveExistente = path.join('proj', 'actual.jsonl');
    const claveBorrada = path.join('proj', 'borrado.jsonl');

    fs.writeFileSync(path.join(env.claude, claveExistente), lineaUso({
      id: 'mig-1', cwd: env.repo, timestamp: ts, entrada: 60, salida: 15, cacheLeida: 5, cacheEscrita: 2,
    }) + '\n');

    // Formato v1 previo en disco: contiene el archivo que existe y otro que ya desapareció.
    guardarJson(path.join(env.home, 'uso-claude.json'), {
      [claveExistente]: { [`${env.repo}|claude-opus-4-6`]: [60, 15, 5, 2] },
      [claveBorrada]: { [`${env.repo}|claude-opus-4-6`]: [40, 10, 0, 0] },
    });

    const totales = usoClaude();
    // 60+40=100 entrada, 15+10=25 salida (sin duplicar los 60 del existente).
    assert.deepEqual(totales['mi-app|claude-opus-4-6'], [100, 25, 5, 2]);

    const migrado = leerJson(path.join(env.home, 'uso-claude.json'));
    assert.equal(migrado.version, 2);
    assert.ok(migrado.archivos[claveExistente].tam > 0);
    assert.ok(migrado.archivos[claveBorrada].uso[`${env.repo}|claude-opus-4-6|sin-fecha`]);

    const filas = consumoPorDia();
    const conFecha = filas.find((f) => f.fecha === fechaLocal(ts));
    const sinFecha = filas.find((f) => f.fecha === 'sin-fecha');
    assert.equal(conFecha.entrada, 60);
    assert.equal(sinFecha.entrada, 40);
    assert.equal(sinFecha.proveedor, 'claude');
  });

  it('guardarJson soporta escrituras simultáneas desde varios procesos sin corrupción ni temporales sobrantes', async () => {
    const dir = path.join(env.home, 'concurrencia');
    const destino = path.join(dir, 'compartido.json');
    const codigo = `
      import { guardarJson } from ${JSON.stringify(DATOS_URL)};
      const id = Number(process.argv[1]);
      const destino = process.argv[2];
      for (let i = 0; i < 25; i++) {
        guardarJson(destino, { proceso: id, paso: i, relleno: 'x'.repeat(256) });
      }
    `;

    const hijos = Array.from({ length: 6 }, (_, id) => new Promise((resolve, reject) => {
      const h = spawn(process.execPath, ['--input-type=module', '-e', codigo, String(id), destino], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let err = '';
      h.stderr.setEncoding('utf8');
      h.stderr.on('data', (t) => { err += t; });
      h.on('error', reject);
      h.on('close', (code) => resolve({ id, code, err }));
    }));

    const resultados = await Promise.all(hijos);
    for (const r of resultados) {
      assert.equal(r.code, 0, `proceso ${r.id} falló: ${r.err}`);
    }

    const final = JSON.parse(fs.readFileSync(destino, 'utf8'));
    assert.equal(typeof final.proceso, 'number');
    assert.equal(typeof final.paso, 'number');
    assert.equal(final.relleno.length, 256);

    const temporales = fs.readdirSync(dir).filter((x) => x.endsWith('.tmp'));
    assert.deepEqual(temporales, []);
  });

  it('guardarJson borra el temporal y lanza el error si el destino no se puede reemplazar', () => {
    const dir = path.join(env.home, 'fallo-guardar');
    const destinoEsCarpeta = path.join(dir, 'bloqueado.json');
    fs.mkdirSync(destinoEsCarpeta, { recursive: true });
    // Un archivo dentro asegura que renameSync sobre la carpeta falle en Windows y POSIX.
    fs.writeFileSync(path.join(destinoEsCarpeta, 'ocupado.txt'), '1');

    assert.throws(() => guardarJson(destinoEsCarpeta, { ok: true }));
    const temporales = fs.readdirSync(dir).filter((x) => x.endsWith('.tmp'));
    assert.deepEqual(temporales, []);
  });
});
