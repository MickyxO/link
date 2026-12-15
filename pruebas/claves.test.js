import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buscarClaves, pareceSecreto } from '../scripts/claves.mjs';

function diffDeLineas(archivo, lineas) {
  return [
    `diff --git a/${archivo} b/${archivo}`,
    `--- a/${archivo}`,
    `+++ b/${archivo}`,
    `@@ -1,0 +1,${lineas.length} @@`,
    ...lineas.map((l) => `+${l}`),
  ].join('\n');
}

describe('detector de claves y archivos sensibles', () => {
  it('no marca falsos positivos comunes en código ni marcadores', () => {
    const diff = diffDeLineas('panel/web/memoria.js', [
      "{ clave: 'lecciones', titulo: 'Lecciones globales' }",
      "const token = 'Bearer';",
      'const cfg = { password: "cambiar-esta-clave" };',
      'const tpl = { password: "${MI_CLAVE_SECRETA_1}" };',
      'const frase = { secret: "esto tiene espacios 12345!" };',
      'const snake = { api_key: "solo_minusculas_y_guiones" };',
    ]);
    assert.deepEqual(buscarClaves(diff, ['panel/web/memoria.js']), []);
  });

  it('marca secretos reales en la expresión genérica (mezcla de tipos, hex y base64)', () => {
    const diff = diffDeLineas('src/config.js', [
      'const api_key = "Xk9#mPq2Lw7$vRt5Nz";',
      'const s = { secret: "4f9a2c7e1b8d3f6a0c5e9b2d7f1a4c8e" };',
      'const password="Tr0ub4dor&3xyzQ!";',
      'const b64 = { token: "ABCDEFGHIJKLMNOPQRST==" };',
      'const es = { contraseña: "Xk9#mPq2Lw7$vRt5Nz" };',
    ]);
    const hallazgos = buscarClaves(diff, ['src/config.js']);
    assert.equal(hallazgos.length, 5);
    assert.deepEqual(hallazgos, [
      'src/config.js:1: posible clave escrita en el código',
      'src/config.js:2: posible clave escrita en el código',
      'src/config.js:3: posible clave escrita en el código',
      'src/config.js:4: posible clave escrita en el código',
      'src/config.js:5: posible clave escrita en el código',
    ]);
    for (const h of hallazgos) {
      assert.ok(!h.includes('Xk9#mPq2Lw7$vRt5Nz'));
      assert.ok(!h.includes('4f9a2c7e1b8d3f6a0c5e9b2d7f1a4c8e'));
      assert.ok(!h.includes('Tr0ub4dor&3xyzQ!'));
    }
  });

  it('marca cada patrón específico sin cambios', () => {
    const casos = [
      ['-----BEGIN RSA PRIVATE KEY-----', 'clave privada'],
      ['const g = "AIza' + '0'.repeat(35) + '";', 'clave de Google'],
      ['const aws = "AKIA' + 'A1B2C3D4E5F6G7H8' + '";', 'clave de AWS'],
      ['const gh = "ghp_' + 'a'.repeat(36) + '";', 'token de GitHub'],
      ['const gl = "glpat-' + 'a1B2_c3D4-e5F6g7H8i9' + '";', 'token de GitLab'],
      ['const sk = "sk-' + 'a'.repeat(20) + '";', 'clave de API'],
      ['const st = "sk_live_' + 'a'.repeat(16) + '";', 'clave de Stripe'],
      ['const jwt = "eyJ' + 'a'.repeat(10) + '.eyJ' + 'b'.repeat(10) + '.' + 'c'.repeat(10) + '";', 'JWT'],
      ['const url = "postgres://usuario:clave1234@localhost:5432/db";', 'URL con contraseña'],
    ];

    const diff = diffDeLineas('src/secretos.js', casos.map(([linea]) => linea));
    const hallazgos = buscarClaves(diff, ['src/secretos.js']);
    assert.deepEqual(
      hallazgos,
      casos.map(([, etiqueta], i) => `src/secretos.js:${i + 1}: ${etiqueta}`),
    );
  });

  it('marca archivos sensibles como .env pero no .env.example ni .env.sample', () => {
    assert.deepEqual(buscarClaves('', ['.env']), ['.env: archivo sensible']);
    assert.deepEqual(buscarClaves('', ['config/.env.local']), ['config/.env.local: archivo sensible']);
    assert.deepEqual(buscarClaves('', ['.env.example', 'config/.env.sample']), []);
    assert.deepEqual(buscarClaves('', ['llave.pem', 'credentials.json', 'id_rsa']), [
      'llave.pem: archivo sensible',
      'credentials.json: archivo sensible',
      'id_rsa: archivo sensible',
    ]);
  });

  it('ignora líneas eliminadas o de contexto y evalúa pareceSecreto directamente', () => {
    const diff = [
      'diff --git a/a.js b/a.js',
      '--- a/a.js',
      '+++ b/a.js',
      '@@ -1,3 +1,2 @@',
      '-const password="Tr0ub4dor&3xyzQ!";',
      ' const ok = 1;',
      '+const ok2 = 2;',
    ].join('\n');
    assert.deepEqual(buscarClaves(diff, ['a.js']), []);
    assert.equal(pareceSecreto('corto1!A'), false);
    assert.equal(pareceSecreto('Xk9#mPq2Lw7$vRt5Nz'), true);
  });
});
