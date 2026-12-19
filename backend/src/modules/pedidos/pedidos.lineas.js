import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../utils/AppError.js';

// Convierte lo que manda el cliente (productos sueltos + combos armados)
// en las filas reales de pedido_items.
//
// Idea clave: un combo NO es un ítem especial. Se guarda como los productos
// reales que lo componen, para que el inventario por barra, las recetas, los
// vales y los reportes sigan funcionando sin cambios. El precio del combo se
// reparte entre sus componentes de modo que la suma es EXACTAMENTE el precio
// del combo, y las cortesías van a $0 (descuentan stock pero no se cobran).
// combo_instancia agrupa los componentes de una misma venta de combo (o de
// una botella con su cortesía) para mostrarlos y quitarlos juntos.

const fila = (extra) => ({
  producto_id: null,
  cantidad: 1,
  observaciones: null,
  precio_unitario: null, // null → el trigger de la base de datos usa el precio de la ficha
  combo_instancia: null,
  combo_nombre: null,
  es_cortesia: false,
  precio_lista: null,
  ...extra,
});

export async function expandirLineas(negocioId, items = [], combos = []) {
  const filas = [];

  // ---- Productos sueltos (con su cortesía automática si la tienen) ----
  const idsItems = [...new Set(items.map((i) => i.producto_id))];
  let productos = new Map();
  if (idsItems.length) {
    const { data, error } = await supabaseAdmin
      .from('productos')
      .select('id, nombre, precio, cortesia_producto_id')
      .eq('negocio_id', negocioId)
      .in('id', idsItems);
    if (error) throw new AppError('No se pudieron validar los productos.', 500, error.message);
    productos = new Map(data.map((p) => [p.id, p]));
    for (const id of idsItems) if (!productos.has(id)) throw new AppError('Alguno de los productos no existe.', 422);
  }

  const idsCortesia = [...new Set([...productos.values()].map((p) => p.cortesia_producto_id).filter(Boolean))];
  const cortesias = new Map();
  if (idsCortesia.length) {
    const { data } = await supabaseAdmin.from('productos').select('id, precio').eq('negocio_id', negocioId).in('id', idsCortesia);
    (data || []).forEach((p) => cortesias.set(p.id, p));
  }

  for (const it of items) {
    const prod = productos.get(it.producto_id);
    const cant = it.cantidad || 1;
    if (prod.cortesia_producto_id && cortesias.has(prod.cortesia_producto_id)) {
      const instancia = randomUUID();
      filas.push(fila({ producto_id: it.producto_id, cantidad: cant, observaciones: it.observaciones || null, combo_instancia: instancia }));
      filas.push(fila({
        producto_id: prod.cortesia_producto_id,
        cantidad: cant,
        precio_unitario: 0,
        es_cortesia: true,
        precio_lista: cortesias.get(prod.cortesia_producto_id).precio,
        combo_instancia: instancia,
      }));
    } else {
      filas.push(fila({ producto_id: it.producto_id, cantidad: cant, observaciones: it.observaciones || null }));
    }
  }

  // ---- Combos ----
  if (combos.length) {
    const idsCombos = [...new Set(combos.map((c) => c.combo_id))];
    const { data: defs, error } = await supabaseAdmin
      .from('combos')
      .select('id, nombre, precio, activo, grupos:combo_grupos(id, nombre, cantidad, es_cortesia, opciones:combo_grupo_opciones(producto_id))')
      .eq('negocio_id', negocioId)
      .in('id', idsCombos);
    if (error) throw new AppError('No se pudieron cargar los combos.', 500, error.message);
    const porId = new Map(defs.map((d) => [d.id, d]));

    const idsProd = new Set();
    for (const c of combos) for (const s of c.selecciones) idsProd.add(s.producto_id);
    const { data: prods } = await supabaseAdmin.from('productos').select('id, nombre, precio, activo').eq('negocio_id', negocioId).in('id', [...idsProd]);
    const precioDe = new Map((prods || []).map((p) => [p.id, Number(p.precio)]));
    const inactivo = (prods || []).find((p) => p.activo === false);
    if (inactivo) throw new AppError(`"${inactivo.nombre}" ya no está disponible. Elige otro producto.`, 422);
    for (const id of idsProd) if (!precioDe.has(id)) throw new AppError('Alguno de los productos del combo no existe.', 422);

    for (const pedidoCombo of combos) {
      const def = porId.get(pedidoCombo.combo_id);
      if (!def || !def.activo) throw new AppError('Uno de los combos ya no está disponible.', 422);

      // Valida cada espacio: cantidad exacta y solo opciones autorizadas.
      const porGrupo = new Map(def.grupos.map((g) => [g.id, []]));
      for (const s of pedidoCombo.selecciones) {
        if (!porGrupo.has(s.grupo_id)) throw new AppError(`Selección inválida en el combo ${def.nombre}.`, 422);
        porGrupo.get(s.grupo_id).push(s);
      }
      for (const g of def.grupos) {
        const sel = porGrupo.get(g.id);
        const suma = sel.reduce((a, s) => a + s.cantidad, 0);
        if (suma !== g.cantidad) throw new AppError(`En "${def.nombre}" falta completar "${g.nombre}" (${suma}/${g.cantidad}).`, 422);
        const permitidos = new Set(g.opciones.map((o) => o.producto_id));
        if (sel.some((s) => !permitidos.has(s.producto_id))) {
          throw new AppError(`En "${def.nombre}" hay un producto no autorizado para "${g.nombre}".`, 422);
        }
      }

      const instancia = randomUUID();
      const cobrables = []; // { producto_id, cantidad, lista }
      const regalos = [];
      for (const g of def.grupos) {
        for (const s of porGrupo.get(g.id)) {
          const lista = precioDe.get(s.producto_id) || 0;
          (g.es_cortesia ? regalos : cobrables).push({ producto_id: s.producto_id, cantidad: s.cantidad, lista });
        }
      }

      // Reparto del precio del combo entre los componentes cobrables.
      const totalUnidades = cobrables.reduce((a, c) => a + c.cantidad, 0);
      const totalLista = cobrables.reduce((a, c) => a + c.cantidad * c.lista, 0);
      const precioCombo = Number(def.precio);
      const unitarios = cobrables.map((c) =>
        totalLista > 0 ? Math.round((precioCombo * c.lista) / totalLista) : Math.round(precioCombo / Math.max(totalUnidades, 1))
      );
      const asignado = cobrables.reduce((a, c, i) => a + c.cantidad * unitarios[i], 0);
      const resto = precioCombo - asignado; // ajuste de redondeo, se aplica a una sola unidad

      cobrables.forEach((c, i) => {
        const base = { combo_instancia: instancia, combo_nombre: def.nombre, precio_lista: c.lista };
        const obs = i === 0 ? pedidoCombo.observaciones || null : null;
        if (i === 0 && resto !== 0) {
          filas.push(fila({ ...base, producto_id: c.producto_id, cantidad: 1, precio_unitario: unitarios[i] + resto, observaciones: obs }));
          if (c.cantidad > 1) filas.push(fila({ ...base, producto_id: c.producto_id, cantidad: c.cantidad - 1, precio_unitario: unitarios[i] }));
        } else {
          filas.push(fila({ ...base, producto_id: c.producto_id, cantidad: c.cantidad, precio_unitario: unitarios[i], observaciones: obs }));
        }
      });
      for (const r of regalos) {
        filas.push(fila({
          producto_id: r.producto_id,
          cantidad: r.cantidad,
          precio_unitario: 0,
          es_cortesia: true,
          precio_lista: r.lista,
          combo_instancia: instancia,
          combo_nombre: def.nombre,
        }));
      }
    }
  }

  return filas;
}
