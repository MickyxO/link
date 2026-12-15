// Vista 1: Mando (inicio).
// Izquierda: proyectos. Centro: núcleo + "Te espera". Derecha: actividad en vivo. Abajo: tira de KPIs.
import { el, limpiar, crearIcono, crearInsigniaEstado } from './dom.js';
import { crearNucleo } from './nucleo.js';
import { crearConsolaActividad } from './consola.js';
import {
  textoEspera,
  infoEstado,
  calcularResumenKpis,
  formatearCompacto,
  formatearEntero,
  formatearRelativo,
  fechaLocalIso,
} from './util.js';

export function crearVistaMando({ navegar, abrirEncargo, abrirProyectoEnEncargos }) {
  const raiz = el('section', { className: 'vista-mando', 'aria-label': 'Centro de mando' });

  // Columna izquierda: Proyectos
  const listaProyectos = el('div', { className: 'proyectos-lista' });
  const contadorProyectos = el('span', { className: 'panel-meta cifras' });
  const panelProyectos = el('section', { className: 'panel panel-proyectos', 'aria-labelledby': 'tit-mando-proyectos' },
    el('header', { className: 'panel-cabecera' },
      el('h2', { id: 'tit-mando-proyectos', className: 'panel-titulo', text: 'Proyectos' }),
      contadorProyectos,
    ),
    listaProyectos,
  );

  // Columna central: Núcleo + "Te espera"
  const nucleo = crearNucleo({ alAbrirEncargo: abrirEncargo });
  const panelNucleo = el('section', { className: 'panel panel-nucleo', 'aria-label': 'Núcleo de Link' },
    nucleo.elemento,
  );

  const listaEspera = el('div', { className: 'espera-lista' });
  const contadorEspera = el('span', { className: 'panel-meta cifras' });
  const panelEspera = el('section', { className: 'panel panel-espera', 'aria-labelledby': 'tit-mando-espera' },
    el('header', { className: 'panel-cabecera' },
      el('h2', { id: 'tit-mando-espera', className: 'panel-titulo', text: 'Te espera' }),
      contadorEspera,
    ),
    listaEspera,
  );

  const colCentro = el('div', { className: 'mando-centro' }, panelNucleo, panelEspera);

  // Columna derecha: Actividad en vivo
  const consola = crearConsolaActividad({ etiqueta: 'Actividad en vivo' });
  const enlaceConsola = el('button', {
    type: 'button',
    className: 'boton-enlace consola-enlace-encargo',
    hidden: true,
  });
  const insigniaConsola = el('span', { className: 'consola-estado-slot' });
  let encargoConsolaId = null;
  enlaceConsola.addEventListener('click', () => {
    if (encargoConsolaId) abrirEncargo(encargoConsolaId);
  });

  const panelActividad = el('section', { className: 'panel panel-actividad', 'aria-labelledby': 'tit-mando-actividad' },
    el('header', { className: 'panel-cabecera panel-cabecera-col' },
      el('div', { className: 'panel-cabecera-fila' },
        el('h2', { id: 'tit-mando-actividad', className: 'panel-titulo', text: 'Actividad' }),
        insigniaConsola,
      ),
      enlaceConsola,
    ),
    consola.elemento,
  );

  const rejilla = el('div', { className: 'mando-rejilla' }, panelProyectos, colCentro, panelActividad);

  // Tira inferior de KPIs
  const crearKpi = (titulo) => {
    const valor = el('div', { className: 'kpi-valor cifras', text: '0' });
    const sub = el('div', { className: 'kpi-sub' });
    const tarjeta = el('div', { className: 'kpi-item' },
      el('div', { className: 'kpi-etiqueta', text: titulo }),
      valor,
      sub,
    );
    return { tarjeta, valor, sub };
  };

  const kpiHoy = crearKpi('Salida de tokens hoy');
  const kpi7d = crearKpi('Salida últimos 7 días');
  const kpiPrimera = crearKpi('Aprobados a la primera');
  const kpiClaude = crearKpi('Terminó Claude');

  const tira = el('section', { className: 'panel mando-tira', 'aria-label': 'Resumen de actividad' },
    kpiHoy.tarjeta,
    kpi7d.tarjeta,
    kpiPrimera.tarjeta,
    kpiClaude.tarjeta,
  );

  raiz.append(rejilla, tira);

  let firmaProyectos = '';
  let firmaEspera = '';
  let firmaCabeceraConsola = '';
  let firmaKpis = '';

  function actualizar(estado, { conectado }) {
    nucleo.actualizar(estado, { conectado });

    const ahoraMs = Date.parse(estado?.ahora || '') || Date.now();
    const hoy = fechaLocalIso(estado?.ahora ? new Date(estado.ahora) : new Date());
    const proyectos = Array.isArray(estado?.proyectos) ? estado.proyectos : [];
    const encargos = Array.isArray(estado?.encargos) ? estado.encargos : [];
    const mapaNombreProyecto = new Map(proyectos.map((p) => [p.id, p.nombre]));

    // 1. Proyectos
    const nuevaFirmaProyectos = JSON.stringify(proyectos.map((p) => [p.id, p.nombre, p.encargos, p.ultimo])) + `|${Math.floor(ahoraMs / 60000)}`;
    if (nuevaFirmaProyectos !== firmaProyectos) {
      firmaProyectos = nuevaFirmaProyectos;
      contadorProyectos.textContent = String(proyectos.length);
      limpiar(listaProyectos);
      if (proyectos.length === 0) {
        listaProyectos.append(el('p', { className: 'estado-vacio', text: 'Sin proyectos registrados.' }));
      } else {
        for (const p of proyectos) {
          const enc = p.encargos || {};
          const btn = el('button', {
            type: 'button',
            className: 'proyecto-fila',
            onClick: () => abrirProyectoEnEncargos(p.id),
          },
            el('div', { className: 'proyecto-cabecera' },
              el('span', { className: 'proyecto-nombre', text: p.nombre }),
              el('span', { className: 'proyecto-ultimo', text: formatearRelativo(p.ultimo, ahoraMs) }),
            ),
            el('div', { className: 'proyecto-metricas' },
              el('span', { className: 'proyecto-dato' },
                el('span', { className: 'proyecto-dato-etiq', text: 'Abiertos' }),
                el('strong', { className: `cifras${enc.abiertos > 0 ? ' texto-ambar' : ''}`, text: String(enc.abiertos || 0) }),
              ),
              el('span', { className: 'proyecto-dato' },
                el('span', { className: 'proyecto-dato-etiq', text: 'Aprobados' }),
                el('strong', { className: 'cifras texto-verde', text: String(enc.aprobados || 0) }),
              ),
            ),
          );
          listaProyectos.append(btn);
        }
      }
    }

    // 2. Te espera
    const esperando = encargos.filter((e) => Boolean(e.espera));
    const nuevaFirmaEspera = JSON.stringify(esperando.map((e) => [e.id, e.titulo, e.espera, e.estado, e.proyecto]));
    if (nuevaFirmaEspera !== firmaEspera) {
      firmaEspera = nuevaFirmaEspera;
      contadorEspera.textContent = String(esperando.length);
      limpiar(listaEspera);
      if (esperando.length === 0) {
        listaEspera.append(
          el('div', { className: 'espera-vacio' },
            crearIcono('check', 'texto-verde'),
            el('span', { text: 'Nada espera tu acción.' }),
          ),
        );
      } else {
        for (const e of esperando) {
          const meta = infoEstado(e.estado, e.vivo);
          const guia = textoEspera(e.espera) || '';
          const nombreProy = mapaNombreProyecto.get(e.proyecto) || e.proyecto;
          const item = el('button', {
            type: 'button',
            className: 'espera-item',
            onClick: () => abrirEncargo(e.id),
          },
            el('div', { className: 'espera-item-arriba' },
              crearInsigniaEstado(meta.icono, meta.etiqueta, 'espera'),
              el('span', { className: 'espera-id mono', text: e.id }),
              el('span', { className: 'espera-proyecto', text: nombreProy }),
            ),
            el('div', { className: 'espera-titulo', text: e.titulo }),
            el('div', { className: 'espera-guia', text: guia }),
          );
          listaEspera.append(item);
        }
      }
    }

    // 3. Selección del encargo para la consola de actividad (vivo o más reciente)
    const objetivo = encargos.find((e) => e.vivo) || encargos[0] || null;
    encargoConsolaId = objetivo ? objetivo.id : null;
    const nuevaFirmaConsola = objetivo ? `${objetivo.id}|${objetivo.titulo}|${objetivo.vivo ? 1 : 0}|${objetivo.estado}` : 'ninguno';
    if (nuevaFirmaConsola !== firmaCabeceraConsola) {
      firmaCabeceraConsola = nuevaFirmaConsola;
      limpiar(insigniaConsola);
      if (objetivo) {
        enlaceConsola.hidden = false;
        enlaceConsola.textContent = `${objetivo.id} · ${objetivo.titulo}`;
        const meta = infoEstado(objetivo.estado, objetivo.vivo);
        insigniaConsola.append(crearInsigniaEstado(meta.icono, objetivo.vivo ? 'En vivo' : meta.etiqueta, objetivo.vivo ? 'activo' : meta.tono));
      } else {
        enlaceConsola.hidden = true;
        enlaceConsola.textContent = '';
        consola.reiniciar(null, 'Sin encargos recientes.');
      }
    }

    // 4. Tira inferior de KPIs
    const kpis = calcularResumenKpis(estado, hoy);
    const nuevaFirmaKpis = JSON.stringify(kpis);
    if (nuevaFirmaKpis !== firmaKpis) {
      firmaKpis = nuevaFirmaKpis;
      kpiHoy.valor.textContent = formatearCompacto(kpis.salidaHoy);
      kpiHoy.valor.title = `${formatearEntero(kpis.salidaHoy)} tokens de salida`;
      kpiHoy.sub.textContent = `${formatearEntero(kpis.salidaHoy)} tokens`;

      kpi7d.valor.textContent = formatearCompacto(kpis.salida7d);
      kpi7d.valor.title = `${formatearEntero(kpis.salida7d)} tokens de salida`;
      kpi7d.sub.textContent = `${formatearEntero(kpis.salida7d)} tokens`;

      kpiPrimera.valor.textContent = String(kpis.primera);
      kpiPrimera.sub.textContent = kpis.cerrados > 0
        ? `de ${kpis.cerrados} cerrados (${Math.round((kpis.primera / kpis.cerrados) * 100)}%)`
        : 'Sin encargos cerrados';

      kpiClaude.valor.textContent = String(kpis.claude);
      kpiClaude.sub.textContent = kpis.cerrados > 0
        ? `de ${kpis.cerrados} cerrados`
        : 'Sin encargos cerrados';
    }
  }

  return {
    elemento: raiz,
    actualizar,
    tick: () => nucleo.tick(),
    finalizarArranque: () => nucleo.finalizarArranque(),
    obtenerEncargoConsola() {
      return encargoConsolaId;
    },
    consola,
    navegar,
  };
}
