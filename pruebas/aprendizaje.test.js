import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MODELO_INICIAL, impideCorregir, impideTomar, recomendarModelo, fallosDeGemini, compararCosto, preciosDeCuota, cuotaDeJob, limiteDeEjecucion, tokensDeJob, claudeDeJob, estadisticasClaude, sugerirClaude, filtrarLecciones, tiposDeLeccion, leccionesParecidas, leccionesParaEncargo, textoDeLeccion, codigoRepaso, contarRepetidas } from '../scripts/aprendizaje.mjs';

const TOPE = 'gemini-4-neon-high';
const ALTO = 'gemini-4-neon-medium'; // punto de partida de «codigo»
const MEDIO = 'gemini-4-neon-low';
let reloj = 0;
const cerrar = (modeloInicial, bien = true, mas = {}) => ({
  tipo: 'codigo', estado: 'integrado', modeloInicial, correcciones: bien ? 0 : 1, cerrado: new Date(++reloj * 1000).toISOString(), ejecuciones: [], ...mas,
});
const varios = (n, ...a) => Array.from({ length: n }, () => cerrar(...a));
const ver = (lista) => { const r = recomendarModelo('codigo', lista); return [r.modelo, r.probar]; };

describe('aprendizaje del modelo más ligero', () => {
  it('propone uno más ligero tras 3 jobs que cumplen y lo adopta tras 5', () => {
    assert.deepEqual(ver([]), [ALTO, null]);
    assert.deepEqual(ver(varios(2, ALTO)), [ALTO, null]);
    assert.deepEqual(ver([cerrar(ALTO), cerrar(ALTO, false), cerrar(ALTO)]), [ALTO, MEDIO]);
    const tres = varios(3, ALTO);
    assert.deepEqual(ver(tres), [ALTO, MEDIO]);
    assert.deepEqual(ver([...tres, ...varios(4, MEDIO)]), [ALTO, MEDIO]);
    assert.deepEqual(ver([...tres, ...varios(5, MEDIO)]), [MEDIO, null]);
    // Si neon-low cumple, lo siguiente por probar es Hydrogen, y se queda si también cumple.
    const HYDROGEN = 'gemini-4-hydrogen-high';
    assert.deepEqual(ver([...tres, ...varios(8, MEDIO)]), [MEDIO, HYDROGEN]);
    assert.equal(ver([...tres, ...varios(8, MEDIO), ...varios(5, HYDROGEN)])[0], HYDROGEN);
    assert.equal(ver([...tres, ...varios(8, MEDIO), ...varios(2, HYDROGEN, false)])[0], MEDIO);
  });

  it('un solo fallo no descarta al que está a prueba; dos de cuatro sí, y se espera 5 jobs', () => {
    const unFallo = [...varios(3, ALTO), cerrar(MEDIO, false)];
    assert.deepEqual(ver(unFallo), [ALTO, MEDIO]);
    assert.deepEqual(ver([...unFallo, ...varios(4, MEDIO)])[0], MEDIO);
    const dosFallos = [...unFallo, cerrar(MEDIO), cerrar(MEDIO, false)];
    assert.deepEqual(ver(dosFallos), [ALTO, null]);
    assert.deepEqual(ver([...dosFallos, ...varios(4, ALTO)]), [ALTO, null]);
    assert.deepEqual(ver([...dosFallos, ...varios(5, ALTO)]), [ALTO, MEDIO]);
  });

  it('sube con 2 jobs corregidos de los últimos 4, o de inmediato si necesitó 2 correcciones o lo terminó Claude', () => {
    const J = (...a) => cerrar(ALTO, ...a);
    assert.equal(ver([J(false)])[0], ALTO);
    assert.equal(ver([J(false), J(), J(), J(false)])[0], TOPE);
    assert.equal(ver([J(false), J(), J(), J(), J(false)])[0], ALTO);
    assert.equal(ver([J(false, { correcciones: 2 })])[0], TOPE);
    assert.equal(ver([J(true, { resueltoPor: 'claude' })])[0], TOPE);
    // Un job ya en marcha con el modelo recién descartado no lo vuelve a proponer.
    assert.deepEqual(ver([J(false), J(), J(false), J(false), cerrar(TOPE)]), [TOPE, null]);
  });

  it('empieza en neon-medium aunque los jobs anteriores del área usaran neon-high', () => {
    for (const tipo of ['codigo', 'error']) {
      const r = recomendarModelo(tipo, varios(2, TOPE, false, { tipo, area: 'general' }), { area: 'general' });
      assert.equal(r.modelo, ALTO);
    }
  });

  it('empieza en Neon y nunca recomienda Carbon', () => {
    const r = recomendarModelo('codigo', [...varios(2, ALTO, false), ...varios(6, TOPE, false, { correcciones: 3 })]);
    assert.deepEqual([r.modelo, r.probar], [TOPE, null]);
    assert.match(r.motivo, /Carbon está bloqueado/);
    for (const tipo of Object.keys(MODELO_INICIAL)) for (const nivel of ['sencillo', 'normal']) {
      assert.match(recomendarModelo(tipo, [], { nivel }).modelo, /neon/);
      for (const usado of [null, 'gemini-4-carbon-high', 'gemini-4-hydrogen-low', TOPE, ALTO, MEDIO]) for (const bien of [true, false]) {
        const x = recomendarModelo(tipo, usado ? varios(8, usado, bien, { tipo, nivel, area: 'web' }) : [], { nivel, area: 'web' });
        assert.ok(!/carbon/.test(`${x.modelo} ${x.probar}`), `${tipo} ${nivel} ${usado}`);
      }
    }
  });

  it('orden de las correcciones: 2, una tercera si avanza y después Claude', () => {
    const puede = (e, o) => impideCorregir(e, o) === null;
    assert.deepEqual([0, 1, 2, 3].map((correcciones) => puede({ correcciones })), [true, true, false, false]);
    assert.deepEqual([2, 3].map((correcciones) => puede({ correcciones }, { avanza: 'un texto' })), [true, false]);
    assert.equal(puede({ correcciones: 3 }, { por: 'usuario' }), true);
    assert.equal(puede({ correcciones: 3, correccionesUsuario: [2, 3] }), true);
    assert.match(impideTomar({ correcciones: 1 }), /todavía tiene 1/);
    assert.match(impideTomar({ correcciones: 2, correccionesUsuario: [1] }), /todavía tiene 1/);
    assert.equal(impideTomar({ correcciones: 2 }), null);
  });

  it('una corrección pedida por el usuario no cuenta como fallo de Gemini', () => {
    const gusto = { correcciones: 2, correccionesUsuario: [2] };
    assert.equal(fallosDeGemini(gusto), 1);
    assert.equal(ver([cerrar(ALTO, false, gusto)])[0], ALTO);
    assert.equal(ver(varios(4, ALTO, false, { correcciones: 1, correccionesUsuario: [1] }))[0], ALTO);
  });

  it('un error de Claude no cuenta contra Gemini, pero sí contra quien planeó', () => {
    const mio = { correcciones: 1, correccionesClaude: [1], claude: { planeo: 'claude-opus-5-5' } };
    assert.equal(fallosDeGemini(mio), 0);
    assert.equal(fallosDeGemini({ correcciones: 2, correccionesUsuario: [1], correccionesClaude: [1] }), 1);
    assert.equal(impideCorregir({ correcciones: 3 }, { por: 'claude' }), null);
    assert.equal(ver(varios(4, ALTO, false, { correcciones: 1, correccionesClaude: [1] }))[0], ALTO);
    const [s] = estadisticasClaude([{ tipo: 'codigo', estado: 'integrado', ...mio }, { tipo: 'codigo', estado: 'integrado', claude: mio.claude }]);
    assert.deepEqual([s.n, s.primera], [2, 1]);
  });

  it('lo sensible va a neon-high y no altera la recomendación de lo demás', () => {
    const r = recomendarModelo('codigo', varios(9, MEDIO), { nivel: 'sencillo', sensible: true });
    assert.deepEqual([r.modelo, r.probar], [TOPE, null]);
    assert.deepEqual(ver(varios(4, ALTO, false, { sensible: true })), [ALTO, null]);
  });

  describe('costo por job terminado', () => {
    const gasto = (semana, claude = null) => ({
      ejecuciones: [{ clase: 'encargo', modelo: ALTO, uso: { input_tokens: semana * 100 }, cuota: { cincoHoras: semana } }],
      ...(claude !== null && { claude: { planeo: 'claude-opus-5-5', completo: true, entrada: claude, salida: 0, cacheLeida: 0, cacheEscrita: 0 } }),
    });
    const de = (modelo, n, semana, claude) => varios(n, modelo, true, { ...gasto(semana, claude), ejecuciones: [{ ...gasto(semana).ejecuciones[0], modelo }] });

    it('compara cuota y gasto de Claude con el mismo peso, y exige 5 jobs de cada uno', () => {
      const comparar = (x, y) => compararCosto(x, y, { [ALTO]: 0.01, [MEDIO]: 0.01 });
      assert.equal(comparar(de(MEDIO, 4, 1), de(ALTO, 5, 2)), null);
      assert.deepEqual(comparar(de(MEDIO, 5, 1), de(ALTO, 5, 2)), { razon: 0.5, con: 'cuota', claude: false });
      assert.deepEqual(comparar(de(MEDIO, 5, 1, 300), de(ALTO, 5, 2, 200)), { razon: 1, con: 'cuota', claude: true });
    });

    it('aprende el precio por token con la mediana y lo aplica a jobs sin medir, con sus correcciones', () => {
      const r = (modelo, input_tokens, cincoHoras) => ({ modelo, uso: { input_tokens }, ...(cincoHoras && { cuota: { cincoHoras } }) });
      const medidos = [{ ejecuciones: [r(ALTO, 100, 2), r(ALTO, 100, 2.2), r(ALTO, 100, 90), r(MEDIO, 100, 1), r(MEDIO, 100, 1)] }];
      const precios = preciosDeCuota(medidos);
      assert.deepEqual(precios, { [ALTO]: 0.022000000000000002 });
      // Medidas reales de un mismo job mínimo: dos buenas y dos que contaron de más.
      assert.equal(preciosDeCuota([{ ejecuciones: [0.141, 0.337, 0.943, 0.141].map((c) => r(MEDIO, 100, c)) }])[MEDIO], 0.141 / 100);
      assert.ok(Math.abs(cuotaDeJob({ ejecuciones: [r(ALTO, 1000), r(ALTO, 500)] }, precios) - 33) < 1e-9);
      assert.equal(cuotaDeJob({ ejecuciones: [r(ALTO, 1000), r(MEDIO, 500)] }, precios), null);
      assert.deepEqual(preciosDeCuota([{ ejecuciones: [{ modelo: ALTO, uso: null, cuota: null }, {}] }, {}]), {});
    });

    it('pondera los tokens y no usa medidas a medias de Claude', () => {
      assert.equal(tokensDeJob({ ejecuciones: [{ uso: { input_tokens: 10, output_tokens: 2, cache_read_tokens: 100 } }, { uso: { input_tokens: 5 } }] }), 35);
      assert.equal(tokensDeJob({ ejecuciones: [{ uso: null }] }), null);
      assert.equal(claudeDeJob({ claude: { planeo: 'x', salida: 100 } }), null);
    });

    it('el ligero no se adopta si con sus correcciones no sale más barato', () => {
      const r = recomendarModelo('codigo', [...de(ALTO, 5, 2), ...de(MEDIO, 5, 3)]);
      assert.equal(r.modelo, ALTO);
      assert.match(r.motivo, /no salió más barato/);
      const barato = recomendarModelo('codigo', [...de(ALTO, 5, 2), ...de(MEDIO, 5, 1)]);
      assert.equal(barato.modelo, MEDIO);
      assert.match(barato.motivo, /gasta 50% menos por job \(medido en cuota, sin lo de Claude\)/);
    });

    it('un ligero ya adoptado que se encarece devuelve el puesto al anterior', () => {
      const r = recomendarModelo('codigo', [...de(ALTO, 5, 2), ...de(MEDIO, 5, 1), ...de(MEDIO, 5, 9)]);
      assert.equal(r.modelo, ALTO);
    });

    it('con solo tokens da margen al ligero, porque cada token suyo cuesta menos', () => {
      const sinCuota = (l) => l.map((e) => ({ ...e, ejecuciones: e.ejecuciones.map(({ cuota, ...x }) => x) }));
      assert.equal(recomendarModelo('codigo', sinCuota([...de(ALTO, 5, 2), ...de(MEDIO, 5, 2.4)])).modelo, MEDIO);
      assert.equal(recomendarModelo('codigo', sinCuota([...de(ALTO, 5, 2), ...de(MEDIO, 5, 4)])).modelo, ALTO);
    });

    it('limiteDeEjecucion usa cuota medida, luego precio aprendido, luego familia, y devuelve null sin dato', () => {
      const uso1M = { input_tokens: 1_000_000 };
      // Medido positivo y medido en 0
      assert.deepEqual(limiteDeEjecucion({ modelo: MEDIO, cuota: { cincoHoras: 1.214 }, uso: uso1M }), { puntos: 1.214, medido: true });
      assert.deepEqual(limiteDeEjecucion({ modelo: MEDIO, cuota: { cincoHoras: 0 } }), { puntos: 0, medido: true });

      // cuota: null y sin uso
      assert.deepEqual(limiteDeEjecucion({ modelo: 'gemini-4-neon-low', cuota: null, uso: uso1M }), { puntos: 9.3, medido: false });
      assert.equal(limiteDeEjecucion({ modelo: 'gemini-4-neon-low', cuota: null }), null);
      assert.equal(limiteDeEjecucion(null), null);

      // Precio aprendido por encima del de familia
      const aprendido = limiteDeEjecucion({ modelo: 'gemini-4-neon-low', uso: uso1M }, { 'gemini-4-neon-low': 15 / 1e6 });
      assert.equal(aprendido.medido, false);
      assert.ok(Math.abs(aprendido.puntos - 15) < 1e-9);

      // Cada familia (hydrogen, neon, carbon) y orchestrator neon / carbon
      assert.ok(Math.abs(limiteDeEjecucion({ modelo: 'gemini-4-hydrogen-medium', uso: uso1M }).puntos - 4.6) < 1e-9);
      assert.ok(Math.abs(limiteDeEjecucion({ modelo: 'gemini-4-neon-high', uso: uso1M }).puntos - 9.3) < 1e-9);
      assert.ok(Math.abs(limiteDeEjecucion({ modelo: 'gemini-4-carbon-high', uso: uso1M }).puntos - 33) < 1e-9);
      assert.ok(Math.abs(limiteDeEjecucion({ modelo: 'gemini-pro-orchestrator-neon', uso: uso1M }).puntos - 9.3) < 1e-9);
      assert.ok(Math.abs(limiteDeEjecucion({ modelo: 'gemini-pro-orchestrator', uso: uso1M }).puntos - 33) < 1e-9);

      // Modelos sin precio
      assert.equal(limiteDeEjecucion({ modelo: 'gemini-pro-orchestrator-argon', uso: uso1M }), null);
      assert.equal(limiteDeEjecucion({ modelo: 'claude-opus-5-5-high', uso: uso1M }), null);
    });
  });

  it('ignora encargos abiertos, de otro tipo o continuados con otro modelo', () => {
    const ajenos = [
      cerrar(ALTO, true, { estado: 'revisado' }),
      cerrar(ALTO, true, { tipo: 'interfaz' }),
      cerrar(ALTO, true, { ejecuciones: [{ clase: 'encargo', modelo: ALTO }, { clase: 'continuacion', modelo: MEDIO }] }),
    ];
    assert.deepEqual(ver([...varios(2, ALTO), ...ajenos]), [ALTO, null]);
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

  it('textoDeLeccion quita prefijo y procedencia pero conserva paréntesis del texto', () => {
    const conEjemplo = '- [error] Al pedir una carpeta o paquete nuevo (p. ej. servidor/), registra antes en Link su verificación, instalación y comandos permitidos. (2026-12-18, claude:planear)';
    assert.equal(
      textoDeLeccion(conEjemplo),
      'Al pedir una carpeta o paquete nuevo (p. ej. servidor/), registra antes en Link su verificación, instalación y comandos permitidos.',
    );

    const conSesiones = '- [error] Al lanzar otro programa desde un servidor, pasarle solo las variables de entorno que necesita: hereda las del proceso que lo encendió (sesiones, claves) y actúa con datos ajenos. (2026-12-16, link-005, #codigo, #funcionalidad, #error, #node)';
    assert.equal(
      textoDeLeccion(conSesiones),
      'Al lanzar otro programa desde un servidor, pasarle solo las variables de entorno que necesita: hereda las del proceso que lo encendió (sesiones, claves) y actúa con datos ajenos.',
    );
  });

  it('leccionesParaEncargo separa gemini, planear e integrar, respeta tipo y área, acepta general y evita duplicados', () => {
    const repetida = '- [error] Pasar solo las variables de entorno necesarias (2026-12-16, link-005, #codigo, #node)';
    const globalMd = [
      '# Lecciones globales',
      '',
      '- [acierto] Ejecutar con datos reales al revisar (2026-12-14, link-001)',
      repetida,
      '- [error] Solo web en interfaz (2026-12-15, #interfaz, #web)',
      '- [error] Error de Claude al planear (2026-12-18, claude:planear)',
      '- [error] Error de Claude al revisar (2026-12-18, claude:revisar)',
      '- [error] Error de Claude al integrar (2026-12-16, claude:integrar)',
    ].join('\n');
    const proyectoMd = [
      '# Lecciones del proyecto',
      '',
      repetida,
      '- [error] Regla propia de Node (2026-12-17, #node)',
      '- [error] Regla propia de Web (2026-12-17, #web)',
      '- [error] Planear solo para interfaz (2026-12-18, claude:planear, #interfaz)',
    ].join('\n');

    const rNode = leccionesParaEncargo([globalMd, proyectoMd], 'codigo', 'node');
    assert.deepEqual(rNode.gemini, [
      repetida,
      '- [error] Regla propia de Node (2026-12-17, #node)',
    ]);
    assert.deepEqual(rNode.planear, [
      '- [error] Error de Claude al planear (2026-12-18, claude:planear)',
    ]);
    assert.deepEqual(rNode.integrar, [
      '- [error] Error de Claude al integrar (2026-12-16, claude:integrar)',
    ]);

    // Con área general entran las de cualquier área (node y web), manteniendo el filtro de tipo.
    const rGeneral = leccionesParaEncargo([globalMd, proyectoMd], 'codigo', 'general');
    assert.deepEqual(rGeneral.gemini, [
      repetida,
      '- [error] Regla propia de Node (2026-12-17, #node)',
      '- [error] Regla propia de Web (2026-12-17, #web)',
    ]);

    // Con tipo interfaz y área web entran las de interfaz/web y no la exclusiva de #codigo/#node.
    const rInterfazWeb = leccionesParaEncargo([globalMd, proyectoMd], 'interfaz', 'web');
    assert.deepEqual(rInterfazWeb.gemini, [
      '- [error] Solo web en interfaz (2026-12-15, #interfaz, #web)',
      '- [error] Regla propia de Web (2026-12-17, #web)',
    ]);
    assert.deepEqual(rInterfazWeb.planear, [
      '- [error] Error de Claude al planear (2026-12-18, claude:planear)',
      '- [error] Planear solo para interfaz (2026-12-18, claude:planear, #interfaz)',
    ]);

    // codigoRepaso devuelve 8 caracteres hex deterministas y sensibles a cada parte.
    const c1 = codigoRepaso(['demo', 'Título', 'codigo', 'node', ...rNode.planear]);
    const c2 = codigoRepaso(['demo', 'Título', 'codigo', 'node', ...rNode.planear]);
    const c3 = codigoRepaso(['demo', 'Otro título', 'codigo', 'node', ...rNode.planear]);
    assert.match(c1, /^[0-9a-f]{8}$/);
    assert.equal(c1, c2);
    assert.notEqual(c1, c3);
  });
});

describe('aprendizaje por área y nivel y filtro combinado de lecciones', async () => {
  const { AREAS, NIVELES, MODELO_SENCILLO } = await import('../scripts/aprendizaje.mjs');

  it('exporta AREAS, NIVELES y MODELO_SENCILLO y mantiene separado el nivel sencillo del normal', () => {
    assert.deepEqual(AREAS, ['node', 'web', 'movil', 'datos', 'general']);
    assert.deepEqual(NIVELES, ['sencillo', 'normal']);
    assert.deepEqual(MODELO_SENCILLO, {
      mecanico: 'gemini-4-neon-low',
      pruebas: 'gemini-4-neon-low',
      interfaz: 'gemini-4-neon-low',
      codigo: 'gemini-4-neon-medium',
      error: 'gemini-4-neon-medium',
      funcionalidad: 'gemini-4-neon-high',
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
    assert.equal(rSencilloVacio.modelo, 'gemini-4-neon-medium');
    assert.equal(rSencilloVacio.probar, null);
    assert.equal(rSencilloVacio.area, null);
    assert.equal(rSencilloVacio.nivel, 'sencillo');
    assert.match(rSencilloVacio.motivo, /es sencillo/);

    // Fallos en sencillo suben el modelo de sencillo sin alterar el nivel normal.
    const conFallosSencillos = [
      ...antiguos,
      ...varios(2, 'gemini-4-neon-medium', false, { area: 'node', nivel: 'sencillo' }),
    ];
    const rSencilloSubio = recomendarModelo('codigo', conFallosSencillos, { nivel: 'sencillo' });
    assert.equal(rSencilloSubio.modelo, TOPE);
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
      // En general / web falló dos veces y subió un escalón.
      ...varios(2, ALTO, false),
      ...varios(2, ALTO, false, { area: 'web', nivel: 'normal' }),
      // En node se empezó directamente con neon-low y acertó 3 veces seguidas.
      ...varios(3, MEDIO, true, { area: 'node', nivel: 'normal' }),
    ];

    const rWeb = recomendarModelo('codigo', historia, { area: 'web', nivel: 'normal' });
    assert.equal(rWeb.modelo, TOPE);

    const rNode = recomendarModelo('codigo', historia, { area: 'node', nivel: 'normal' });
    assert.equal(rNode.area, 'node');
    assert.equal(rNode.nivel, 'normal');
    assert.equal(rNode.modelo, MEDIO);
    assert.equal(rNode.probar, 'gemini-4-hydrogen-high');
    assert.doesNotMatch(rNode.motivo, /todavía sin resultados propios/);

    // Si el primer encargo del área tiene un modelo fuera de ESCALERA, arranca en el punto de partida del nivel.
    const raro = [cerrar('modelo-externo', true, { area: 'datos', nivel: 'sencillo' })];
    const rDatos = recomendarModelo('error', raro, { area: 'datos', nivel: 'sencillo' });
    assert.equal(rDatos.modelo, MODELO_SENCILLO.error);
    assert.equal(MODELO_INICIAL.error, ALTO);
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

describe('rendimientoModelos', async () => {
  const { rendimientoModelos } = await import('../scripts/aprendizaje.mjs');

  const job = (extra = {}) => ({
    tipo: 'interfaz',
    estado: 'integrado',
    modeloInicial: 'gemini-4-neon-low',
    correcciones: 0,
    cerrado: '2026-12-16T10:00:00.000Z',
    ejecuciones: [],
    ...extra,
  });

  it('promedia con correcciones, distingue medido y estimado, maneja sin dato, Claude y correcciones del usuario', () => {
    const lista = [
      // Job abierto: se ignora
      job({ estado: 'por-revisar', modeloInicial: 'gemini-4-neon-low', ejecuciones: [{ modelo: 'gemini-4-neon-low', segundos: 999, uso: { output_tokens: 9999 } }] }),
      // Job 1 (neon-low): 1 intento + 1 corrección de Gemini, ambos medidos
      job({
        tipo: 'interfaz',
        modeloInicial: 'gemini-4-neon-low',
        correcciones: 1,
        ejecuciones: [
          { clase: 'encargo', modelo: 'gemini-4-neon-low', segundos: 100, uso: { output_tokens: 1000, input_tokens: 50000 }, cuota: { cincoHoras: 2 } },
          { clase: 'correccion-1', modelo: 'gemini-4-neon-low', segundos: 50, uso: { output_tokens: 500, input_tokens: 20000 }, cuota: { cincoHoras: 1 } },
        ],
      }),
      // Job 2 (neon-low): corrección pedida por el usuario -> cuenta a la primera y 0 fallos de Gemini; estimado por tokens
      job({
        tipo: 'codigo',
        modeloInicial: 'gemini-4-neon-low',
        correcciones: 1,
        correccionesUsuario: [1],
        ejecuciones: [
          { clase: 'encargo', modelo: 'gemini-4-neon-low', segundos: 150, uso: { input_tokens: 1_000_000, output_tokens: 2000 } },
        ],
      }),
      // Job 3 (neon-low): terminado por Claude -> NO cuenta a la primera; sin ejecuciones calculables (no entra al promedio de puntos)
      job({
        tipo: 'interfaz',
        modeloInicial: 'gemini-4-neon-low',
        correcciones: 2,
        resueltoPor: 'claude',
        ejecuciones: [{ clase: 'encargo', modelo: 'gemini-pro-orchestrator-argon', segundos: 300, uso: { output_tokens: 2500 } }],
      }),
      // Job 4 (modelo sin precio): puntos null, estimado false
      job({
        tipo: 'codigo',
        modeloInicial: 'gemini-pro-orchestrator-argon',
        correcciones: 0,
        ejecuciones: [{ clase: 'encargo', modelo: 'gemini-pro-orchestrator-argon', segundos: 40, uso: { input_tokens: 500, output_tokens: 100 } }],
      }),
    ];

    const r = rendimientoModelos(lista);
    assert.equal(r.jobs, 4);
    assert.deepEqual(r.modelos.map((m) => m.modelo), ['gemini-4-neon-low', 'gemini-pro-orchestrator-argon']);

    const low = r.modelos[0];
    assert.equal(low.jobs, 3);
    assert.equal(low.primera, 1); // solo Job 2 (corrección del usuario); Job 1 falló Gemini, Job 3 terminó Claude
    assert.equal(low.correcciones, 3); // 1 del Job 1 + 0 del Job 2 + 2 del Job 3
    assert.equal(low.claude, 1);
    assert.equal(low.segundos, (150 + 150 + 300) / 3);
    assert.equal(low.salida, (1500 + 2000 + 2500) / 3);
    assert.equal(low.estimado, true);
    // Puntos promedia Job 1 (3) y Job 2 ((1_000_000 + 2000*5) * 9.3/1e6 = 9.393)
    const esperadoPuntos = (3 + 1_010_000 * (9.3 / 1e6)) / 2;
    assert.ok(Math.abs(low.puntos - esperadoPuntos) < 1e-9);
    assert.deepEqual(low.tipos, { interfaz: 2, codigo: 1 });

    const sinDato = r.modelos[1];
    assert.equal(sinDato.puntos, null);
    assert.equal(sinDato.estimado, false);

    // Solo 1 modelo tiene >= 3 jobs -> destacados los tres son null
    assert.deepEqual(r.destacados, { acierta: null, gasta: null, rapido: null });
  });

  it('calcula destacados con desempate por más jobs y devuelve null si faltan datos suficientes', () => {
    // 2 modelos empatados en tasa a la primera (100 %), puntos (2) y segundos (60): gana el de más jobs (4 vs 3)
    const mk = (modelo, n, { bien = true, puntos = 2, seg = 60 } = {}) => Array.from({ length: n }, () => job({
      modeloInicial: modelo,
      correcciones: bien ? 0 : 1,
      ejecuciones: [{ modelo, segundos: seg, uso: { output_tokens: 100 }, cuota: { cincoHoras: puntos } }],
    }));

    const empate = rendimientoModelos([
      ...mk('gemini-4-neon-low', 3, { bien: true, puntos: 2, seg: 60 }),
      ...mk('gemini-4-neon-medium', 4, { bien: true, puntos: 2, seg: 60 }),
      // Modelo con solo 2 jobs y mejor en todo: NO entra a destacados
      ...mk('gemini-4-hydrogen-low', 2, { bien: true, puntos: 0.5, seg: 10 }),
    ]);

    assert.equal(empate.destacados.acierta.modelo, 'gemini-4-neon-medium');
    assert.equal(empate.destacados.gasta.modelo, 'gemini-4-neon-medium');
    assert.equal(empate.destacados.rapido.modelo, 'gemini-4-neon-medium');
    assert.equal(empate.destacados.acierta.jobs, 4);
    assert.equal(empate.destacados.acierta.primera, 4);
    assert.equal(empate.destacados.gasta.estimado, false);
    assert.equal(empate.destacados.rapido.segundos, 60);
  });

  it('agrupa por tipo, calcula variantes nivel+área y estadísticas de Claude', () => {
    const lista = [
      job({
        tipo: 'interfaz', area: 'web', nivel: 'sencillo', modeloInicial: 'gemini-4-neon-low',
        claude: { planeo: 'claude-opus-5-5' },
        ejecuciones: [{ modelo: 'gemini-4-neon-low', segundos: 60, cuota: { cincoHoras: 1 } }],
      }),
      job({
        tipo: 'interfaz', area: 'web', nivel: 'sencillo', modeloInicial: 'gemini-4-neon-low',
        claude: { planeo: 'claude-opus-5-5' },
        ejecuciones: [{ modelo: 'gemini-4-neon-low', segundos: 80, cuota: { cincoHoras: 1 } }],
      }),
      job({
        tipo: 'interfaz', area: 'node', nivel: 'normal', modeloInicial: 'gemini-4-neon-medium',
        correcciones: 1,
        claude: { planeo: 'claude-opus-5-5' },
        ejecuciones: [{ modelo: 'gemini-4-neon-medium', segundos: 120, cuota: { cincoHoras: 3 } }],
      }),
      job({
        tipo: 'codigo', area: 'node', nivel: 'normal', modeloInicial: 'gemini-4-neon-medium',
        ejecuciones: [{ modelo: 'gemini-4-neon-medium', segundos: 90, cuota: { cincoHoras: 2 } }],
      }),
    ];

    const r = rendimientoModelos(lista);
    assert.deepEqual(r.tipos.map((t) => [t.tipo, t.jobs]), [['interfaz', 3], ['codigo', 1]]);

    const interfaz = r.tipos[0];
    assert.equal('recomendado' in interfaz, false);
    assert.equal(interfaz.modelos.every((m) => !('tipos' in m)), true);
    assert.equal(interfaz.variantes.length, 2);
    assert.deepEqual(
      interfaz.variantes.map((v) => [v.area, v.nivel, v.jobs]),
      [['web', 'sencillo', 2], ['node', 'normal', 1]],
    );
    assert.deepEqual(interfaz.claude, [{ modelo: 'claude-opus-5-5', jobs: 3, primera: 2 }]);
    assert.equal(recomendarModelo('codigo', []).motivo, 'es con el que se empieza; todavía no tiene jobs así para medirlo');
  });
});

describe('contarRepetidas', () => {
  it('agrupa por texto, ordena por veces y texto, deduce ids sin repetir e ignora encargos viejos', () => {
    const encargos = [
      // Encargos viejos sin el campo
      { id: 'app-001', tipo: 'codigo' },
      { id: 'app-002', tipo: 'codigo', leccionesRepetidas: null },
      // Encargo con dos repeticiones de la misma lección y otra distinta
      {
        id: 'app-003',
        leccionesRepetidas: [
          { correccion: 1, texto: 'Regla B', entregada: true },
          { correccion: 2, texto: 'Regla B', entregada: false },
          { correccion: 2, texto: 'Regla Z', entregada: true },
        ],
      },
      // Otro encargo con Regla B, Regla A (empate con Regla Z) y entregada null
      {
        id: 'web-001',
        leccionesRepetidas: [
          { correccion: 1, texto: 'Regla B', entregada: null },
          { correccion: 1, texto: 'Regla A', entregada: false },
        ],
      },
    ];

    assert.deepEqual(contarRepetidas(encargos), [
      { texto: 'Regla B', veces: 3, entregadas: 1, encargos: ['app-003', 'web-001'] },
      { texto: 'Regla A', veces: 1, entregadas: 0, encargos: ['web-001'] },
      { texto: 'Regla Z', veces: 1, entregadas: 1, encargos: ['app-003'] },
    ]);
    assert.deepEqual(contarRepetidas([]), []);
  });
});
