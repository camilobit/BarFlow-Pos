// Agrupa los ítems de un pedido para MOSTRARLOS: los componentes de un combo
// (o una botella con su cortesía) comparten combo_instancia y se ven como
// una sola línea; el resto queda tal cual. En la base de datos siguen siendo
// productos reales (así el inventario y los reportes funcionan igual).
export function agruparItemsPedido(items = []) {
  const grupos = [];
  const porInstancia = new Map();

  for (const it of items) {
    if (!it.combo_instancia) {
      grupos.push({
        key: it.id,
        titulo: `${it.cantidad}× ${it.producto?.nombre}`,
        detalle: [],
        cortesias: [],
        total: it.cantidad * Number(it.precio_unitario),
        items: [it],
      });
      continue;
    }
    let g = porInstancia.get(it.combo_instancia);
    if (!g) {
      g = { key: it.combo_instancia, combo: it.combo_nombre || null, principales: [], cortesias: [], total: 0, items: [] };
      porInstancia.set(it.combo_instancia, g);
      grupos.push(g);
    }
    g.items.push(it);
    g.total += it.cantidad * Number(it.precio_unitario);
    (it.es_cortesia ? g.cortesias : g.principales).push(`${it.cantidad} ${it.producto?.nombre}`);
  }

  return grupos.map((g) => {
    if (g.titulo) return g;
    const tituloBotella = g.principales.length === 1 && !g.combo ? g.principales[0].replace(/^(\d+) /, '$1× ') : null;
    return {
      key: g.key,
      titulo: g.combo || tituloBotella,
      detalle: g.combo ? g.principales : [],
      cortesias: g.cortesias,
      total: g.total,
      items: g.items,
    };
  });
}

// Estado "más atrasado" de un grupo, para mostrar una sola etiqueta.
export function estadoDeGrupo(items) {
  const orden = ['pendiente', 'preparando', 'listo', 'entregado'];
  return items.map((i) => i.estado).sort((a, b) => orden.indexOf(a) - orden.indexOf(b))[0];
}
