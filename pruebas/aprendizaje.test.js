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

describe('aprendizaje por área y nivel y filtro combinado de lecciones', async () => {
  const { AREAS, NIVELES, MODELO_INICIAL, MODELO_SENCILLO } = await import('../scripts/aprendizaje.mjs');

  it('exporta AREAS, NIVELES y MODELO_SENCILLO y mantiene separado el nivel sencillo del normal', () => {
    assert.deepEqual(AREAS, ['node', 'web', 'movil', 'datos', 'general']);
    assert.deepEqual(NIVELES, ['sencillo', 'normal']);
    assert.deepEqual(MODELO_SENCILLO, {
      mecanico: 'gemini-4-hydrogen-low',
      pruebas: 'gemini-4-hydrogen-medium',
      interfaz: 'gemini-4-hydrogen-high',
      codigo: 'gemini-4-neon-medium',
      error: 'gemini-4-neon-medium',
      funcionalidad: 'gemini-4-carbon-high',
    });
    assert.equal(recomendarModelo('codigo', [], { nivel: 'inventado' }), null);

    // Encargos reales antiguos (sin area ni nivel) cuentan como normal y nunca se mezclan con sencillo.
    const antiguos = varios(3, ALTO, true);
    const rNormal = recomendarModelo('codigo', antiguos);
    assert.equal(rNormal.modelo, ALTO);
    assert.equal(rNormal.probar, MEDIO);
    assert.equal(rNormal.area, null);
    assert.equal(rNormal.nivel, 'normal');

    const rSencilloVacio = recomendarModelo('codigo', antiguos, { nivel: 'sencillo' });
    assert.equal(rSencilloVacio.modelo, MEDIO);
    assert.equal(rSencilloVacio.probar, null);
    assert.equal(rSencilloVacio.area, null);
    assert.equal(rSencilloVacio.nivel, 'sencillo');
    assert.match(rSencilloVacio.motivo, /punto de partida/);

    // Fallos en sencillo suben el modelo de sencillo sin alterar el nivel normal.
    const conFallosSencillos = [
      ...antiguos,
      ...varios(2, 'gemini-4-neon-medium', false, { area: 'node', nivel: 'sencillo' }),
    ];
    const rSencilloSubio = recomendarModelo('codigo', conFallosSencillos, { nivel: 'sencillo' });
    assert.equal(rSencilloSubio.modelo, ALTO);
    assert.equal(recomendarModelo('codigo', conFallosSencillos).probar, MEDIO);
  });

  it('área sin datos propios usa la recomendación general del nivel y lo indica en el motivo', () => {
    const historia = [
      // Antiguos sin área + otra área (web): 3 aciertos seguidos en normal.
      ...varios(2, ALTO, true),
      cerrar(ALTO, true, { area: 'web', nivel: 'normal' }),
      // Encargos en node que NO son utilizables (abierto o con cambio de modelo).
      cerrar(MEDIO, true, { area: 'node', nivel: 'normal', estado: 'por-revisar' }),
      cerrar(ALTO, true, { area: 'node', nivel: 'normal', ejecuciones: [{ clase: 'encargo', modelo: ALTO }, { clase: 'continuacion', modelo: MEDIO }] }),
    ];

    const general = recomendarModelo('codigo', historia, { nivel: 'normal' });
    const sinDatosNode = recomendarModelo('codigo', historia, { area: 'node', nivel: 'normal' });
    assert.equal(sinDatosNode.modelo, general.modelo);
    assert.equal(sinDatosNode.probar, general.probar);
    assert.equal(sinDatosNode.area, 'node');
    assert.equal(sinDatosNode.nivel, 'normal');
    assert.equal(sinDatosNode.motivo, `${general.motivo}; todavía sin resultados propios en node`);
  });

  it('área con datos usa solo los suyos y arranca en el modeloInicial del primero', () => {
    const historia = [
      // En general / web falló neon-high dos veces y subió a carbon-high.
      ...varios(2, ALTO, false),
      ...varios(2, ALTO, false, { area: 'web', nivel: 'normal' }),
      // En node se empezó directamente con neon-medium y acertó 3 veces seguidas.
      ...varios(3, MEDIO, true, { area: 'node', nivel: 'normal' }),
    ];

    const rWeb = recomendarModelo('codigo', historia, { area: 'web', nivel: 'normal' });
    assert.equal(rWeb.modelo, 'gemini-4-carbon-high');

    const rNode = recomendarModelo('codigo', historia, { area: 'node', nivel: 'normal' });
    assert.equal(rNode.area, 'node');
    assert.equal(rNode.nivel, 'normal');
    assert.equal(rNode.modelo, MEDIO);
    assert.equal(rNode.probar, 'gemini-4-neon-low');
    assert.doesNotMatch(rNode.motivo, /todavía sin resultados propios/);

    // Si el primer encargo del área tiene un modelo fuera de ESCALERA, arranca en el punto de partida del nivel.
    const raro = [cerrar('modelo-externo', true, { area: 'datos', nivel: 'sencillo' })];
    const rDatos = recomendarModelo('error', raro, { area: 'datos', nivel: 'sencillo' });
    assert.equal(rDatos.modelo, MODELO_SENCILLO.error);
    assert.equal(MODELO_INICIAL.error, 'gemini-4-carbon-high');
  });

  it('filtra lecciones por tipo y área combinados, respetando general y sin etiquetas', () => {
    const md = [
      '# Lecciones',
      '',
      '- [error] Siempre aplica sin etiquetas (2026-12-15, link-001)',
      '- [error] Solo fallos de cualquier área (2026-12-15, #error)',
      '- [error] Cualquier tipo pero solo en Node (2026-12-15, #node)',
      '- [error] Fallo específico de Node (2026-12-15, #error, #node)',
      '- [error] Fallo específico de Web (2026-12-15, #error, #web)',
    ].join('\n');

    // Con tipo error y área node: oculta la de #web.
    const rErrorNode = filtrarLecciones(md, 'error', 'node');
    assert.equal(rErrorNode.omitidas, 1);
    assert.match(rErrorNode.texto, /Siempre aplica/);
    assert.match(rErrorNode.texto, /Solo fallos/);
    assert.match(rErrorNode.texto, /solo en Node/);
    assert.match(rErrorNode.texto, /específico de Node/);
    assert.doesNotMatch(rErrorNode.texto, /específico de Web/);

    // Con tipo codigo y área node: oculta las 3 etiquetadas con #error.
    const rCodigoNode = filtrarLecciones(md, 'codigo', 'node');
    assert.equal(rCodigoNode.omitidas, 3);
    assert.match(rCodigoNode.texto, /Siempre aplica/);
    assert.match(rCodigoNode.texto, /solo en Node/);
    assert.doesNotMatch(rCodigoNode.texto, /Solo fallos/);

    // Sin área o con área general: las etiquetas de área no ocultan nada.
    const rSinArea = filtrarLecciones(md, 'error');
    assert.equal(rSinArea.omitidas, 0);
    assert.match(rSinArea.texto, /específico de Web/);

    const rGeneral = filtrarLecciones(md, 'error', 'general');
    assert.equal(rGeneral.omitidas, 0);
    assert.match(rGeneral.texto, /específico de Node/);
    assert.match(rGeneral.texto, /específico de Web/);
  });
});
