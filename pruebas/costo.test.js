import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { interpretarCuota, gastoDeCuota } from '../scripts/datos.mjs';

const LINK_MJS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'link.mjs');

describe('cuota de Antigravity', () => {
  const R = '2026-12-16T21:44:40Z';
  const q = (queda, reinicia = R) => ({ queda, reinicia });

  it('lee el límite de 5 horas de Gemini', () => {
    // Recorte de una respuesta real de «agy usage --json».
    const j = { command: { name: 'usage', data: { groups: [
      { name: 'Gemini Models', buckets: [{ id: 'gemini-weekly', remaining_fraction: 0.56, reset_time: '2026-12-18T21:57:21Z' }, { id: 'gemini-5h', remaining_fraction: 0.13, reset_time: R }] },
      { name: 'Claude and GPT models', buckets: [{ id: '3p-5h', remaining_fraction: 1 }] },
    ] } } };
    assert.deepEqual(interpretarCuota(j), q(0.13));
    assert.equal(interpretarCuota({ status: 'ERROR' }), null);
    assert.equal(interpretarCuota(null), null);
  });

  it('separa el valor en vivo del congelado', () => {
    // Valores reales: 0.1323 se quedó congelado mientras el otro sí bajaba con cada job.
    const C0 = 0.13227839767932892;
    assert.equal(gastoDeCuota([q(0.137048602104187), q(C0)], [q(C0), q(0.13563039898872375), q(C0)]), 0.142);
    assert.equal(gastoDeCuota([q(0.9), q(0.5)], [q(0.9), q(0.4)]), 10);
    assert.equal(gastoDeCuota([q(0.5)], [q(0.45), q(0.4)]), 10);
  });

  it('no inventa un gasto si no puede saberlo', () => {
    assert.equal(gastoDeCuota([q(0.5)], [q(0.5), q(0.5)]), null);
    assert.equal(gastoDeCuota([q(0.13)], [q(0.135)]), null);
    assert.equal(gastoDeCuota([q(0.1)], [q(0.95, '2026-12-17T02:44:40Z')]), null);
    assert.equal(gastoDeCuota([], [q(0.5)]), null);
    assert.equal(gastoDeCuota([q(0.5)], []), null);
  });
});

describe('gasto de Claude por encargo', () => {
  let base;
  const S1 = '11111111-1111-4111-8111-111111111111';
  beforeEach(() => { base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-costo-')); });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it('cuenta desde la planeación, con caché y subagentes, y no lo anterior', () => {
    const repo = path.join(base, 'repo');
    const claude = path.join(base, 'claude', 'proyecto');
    fs.mkdirSync(repo);
    fs.mkdirSync(path.join(claude, S1, 'subagents'), { recursive: true });
    const git = (...a) => spawnSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...a], { windowsHide: true });
    git('init', '-q');
    fs.writeFileSync(path.join(repo, 'a.md'), 'a\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    const env = { ...process.env, LINK_HOME: path.join(base, 'home'), LINK_CLAUDE_DIR: path.join(base, 'claude'), LINK_AGY: path.join(base, 'no-existe.exe'), CLAUDE_CODE_SESSION_ID: S1 };
    const correr = (...a) => { const r = spawnSync(process.execPath, [LINK_MJS, ...a], { env, encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); };
    const mensaje = (id, hora, salida) => `${JSON.stringify({ timestamp: new Date(hora).toISOString(), message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: salida, cache_read_input_tokens: 50, cache_creation_input_tokens: 7 } } })}\n`;

    correr('registrar', '--id', 'demo', '--ruta', repo);
    correr('contexto', '--proyecto', 'demo');
    const planeando = Date.now();
    fs.writeFileSync(path.join(claude, `${S1}.jsonl`), mensaje('viejo', planeando - 3600000, 9999) + mensaje('plan', planeando, 100));
    fs.writeFileSync(path.join(claude, S1, 'subagents', 'agent-1.jsonl'), mensaje('sub', planeando, 20));
    const instr = path.join(base, 'i.md');
    fs.writeFileSync(instr, `# Prueba\n\n${'Instrucciones suficientemente largas para el motor. '.repeat(3)}`);
    const encargar = () => correr('encargar', '--proyecto', 'demo', '--titulo', 'T', '--tipo', 'codigo', '--area', 'node', '--modelo', 'gemini-4-neon-high', '--instrucciones', instr);
    const leer = (n) => JSON.parse(fs.readFileSync(path.join(base, 'home', 'proyectos', 'demo', 'encargos', `demo-00${n}`, 'encargo.json'), 'utf8'));

    encargar();
    const e = leer(1);
    assert.deepEqual(e.claude, { planeo: 'claude-opus-5-5', salida: 120, entrada: 2, cacheLeida: 100, cacheEscrita: 14, completo: true });
    assert.deepEqual(e.sesiones, [{ id: S1, desde: e.planeado }]);

    // Sin pasar por contexto, la medida queda marcada como incompleta.
    encargar();
    assert.equal(leer(2).planeado, undefined);
    assert.equal(leer(2).claude.completo, false);
  });
});
