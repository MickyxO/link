import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { recomendarModelo, estadisticasClaude, sugerirClaude, filtrarLecciones, tiposDeLeccion, leccionesParecidas } from '../scripts/aprendizaje.mjs';

const ALTO = 'gemini-4-neon-high';
const MEDIO = 'gemini-4-neon-medium';
let reloj = 0;
const cerrar = (modeloInicial, bien = true, mas = {}) => ({
  tipo: 'codigo', estado: 'integrado', modeloInicial, correcciones: bien ? 0 : 1, cerrado: new Date(++reloj * 1000).toISOString(), ejecuciones: [], ...mas,
});
const varios = (n, ...a) => Array.from({ length: n }, () => cerrar(...a));
const ver = (lista) => { const r = recomendarModelo('codigo', lista); return [r.modelo, r.probar]; };

describe('aprendizaje del modelo más ligero', () => {
  it('propone uno más ligero tras 3 aciertos seguidos y lo adopta tras 2', () => {
    assert.deepEqual(ver([]), [ALTO, null]);
    assert.deepEqual(ver(varios(2, ALTO)), [ALTO, null]);
    assert.deepEqual(ver([...varios(2, ALTO), cerrar(ALTO, false), cerrar(ALTO)]), [ALTO, null]);
    const tres = varios(3, ALTO);
    assert.deepEqual(ver(tres), [ALTO, MEDIO]);
    const uno = [...tres, cerrar(MEDIO)];
    assert.deepEqual(ver(uno), [ALTO, MEDIO]);
    assert.deepEqual(ver([...uno, cerrar(MEDIO)]), [MEDIO, null]);
  });

  it('si el ligero no alcanza, vuelve al anterior y espera 5 aciertos', () => {
    const fallo = [...varios(3, ALTO), cerrar(MEDIO, false)];
    assert.deepEqual(ver(fallo), [ALTO, null]);
    const cuatro = [...fallo, ...varios(4, ALTO)];
    assert.deepEqual(ver(cuatro), [ALTO, null]);
    assert.deepEqual(ver([...cuatro, cerrar(ALTO)]), [ALTO, MEDIO]);
  });

  it('sube un escalón tras 2 fallos seguidos, sin saltar nunca a Orchestrator', () => {
    assert.deepEqual(ver(varios(2, ALTO, false)), ['gemini-4-carbon-high', null]);
    assert.deepEqual(ver([...varios(2, ALTO, false), ...varios(4, 'gemini-4-carbon-high', false)]), ['gemini-4-carbon-high', null]);
  });

  it('ignora encargos abiertos, de otro tipo o continuados con otro modelo', () => {
    const ajenos = [
      cerrar(ALTO, true, { estado: 'revisado' }),
      cerrar(ALTO, true, { tipo: 'interfaz' }),
      cerrar(ALTO, true, { ejecuciones: [{ clase: 'encargo', modelo: ALTO }, { clase: 'continuacion', modelo: MEDIO }] }),
    ];
    assert.deepEqual(ver([...varios(2, ALTO), ...ajenos]), [ALTO, null]);
    assert.deepEqual(ver([...varios(2, ALTO), cerrar(ALTO, true, { resueltoPor: 'claude' })]), [ALTO, null]);
    assert.equal(recomendarModelo('inventado', []), null);
  });

  it('solo recomienda un modelo de Claude cuando hay datos suficientes', () => {
    const con = (n, planeo, bien = true) => varios(n, ALTO, bien, { claude: { planeo, salida: 100 } });
    assert.equal(sugerirClaude('codigo', con(4, 'claude-opus-5-5')), null);
    assert.match(sugerirClaude('codigo', con(5, 'claude-opus-5-5')), /probar Sonnet/);
    assert.match(sugerirClaude('codigo', [...con(5, 'claude-opus-5-5'), ...con(5, 'claude-sonnet-5-5')]), /^claude-sonnet-5-5/);
    assert.match(sugerirClaude('codigo', [...con(5, 'claude-opus-5-5'), ...con(5, 'claude-sonnet-5-5', false)]), /^claude-opus-5-5/);
    assert.deepEqual(estadisticasClaude(con(2, 'claude-opus-5-5')), [{ tipo: 'codigo', modelo: 'claude-opus-5-5', n: 2, primera: 2, salida: 200, medidos: 2 }]);
    assert.deepEqual(estadisticasClaude(varios(2, ALTO)), []);
  });
});

describe('lecciones vigentes', () => {
  it('filtra por tipo y conserva las que no tienen', () => {
    const md = '# L\r\n\r\n- [error] Habla de #codigo en la frase (2026-12-15, link-002)\r\n- [error] Solo pantallas\r\n  en dos líneas (2026-12-15, #interfaz, #funcionalidad)\r\n';
    assert.deepEqual(tiposDeLeccion(md.split('\r\n')[2]), []);
    const r = filtrarLecciones(md, 'codigo');
    assert.equal(r.omitidas, 1);
    assert.doesNotMatch(r.texto, /dos líneas/);
    assert.match(filtrarLecciones(md, 'interfaz').texto, /dos líneas/);
  });

  it('reconoce lecciones parecidas sin confundir las distintas', () => {
    const hay = ['- [error] Medir las pantallas en el navegador real antes de aprobar (2026-12-15, link-002)'];
    assert.equal(leccionesParecidas('Antes de aprobar, medir pantallas en un navegador real', hay).length, 1);
    assert.equal(leccionesParecidas('Comprobar en el código que el pendiente siga abierto', hay).length, 0);
  });
});
