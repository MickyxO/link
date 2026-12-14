// Página mínima temporal del panel de Link.
async function cargar() {
  const el = document.getElementById('estado');
  try {
    const r = await fetch('/api/estado');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const datos = await r.json();
    const total = Array.isArray(datos.proyectos) ? datos.proyectos.length : 0;
    el.textContent = `Proyectos registrados: ${total}`;
  } catch (err) {
    el.textContent = `No se pudo cargar el estado: ${err.message}`;
  }
}

cargar();
