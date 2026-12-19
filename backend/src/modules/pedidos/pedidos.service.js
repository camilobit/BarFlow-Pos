import { supabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../utils/AppError.js';
import { obtenerConfiguracion } from '../negocios/negocios.service.js';
import { expandirLineas } from './pedidos.lineas.js';
import { saldoCliente } from '../clientes/clientes.service.js';

const SELECT_PEDIDO_COMPLETO = `
  *,
  mesa:mesas(id, nombre, zona),
  mesero:usuarios!pedidos_mesero_id_fkey(id, nombre, apellido),
  cliente:clientes(id, nombre, apellido),
  barra_pago:barras!pedidos_barra_id_fkey(id, nombre),
  pagos:pedido_pagos(id, metodo, monto_base, recargo, created_at),
  items:pedido_items(
    id, cantidad, precio_unitario, observaciones, estado, producto_id, barra_id,
    combo_instancia, combo_nombre, es_cortesia, precio_lista,
    producto:productos(id, nombre, imagen_url)
  )
`;

export async function crearPedido({ negocioId, meseroId, mesaId, referenciaMesa, clienteId, observaciones, items = [], combos = [], origen, barraDestinoId }) {
  // Se arman las filas ANTES de crear nada, para que un combo mal armado
  // falle sin dejar un pedido vacío a medias.
  const lineas = await expandirLineas(negocioId, items, combos);
  if (!lineas.length) throw new AppError('El pedido debe tener al menos un producto.', 422);

  // 1) Crear el pedido base
  const { data: pedido, error: errorPedido } = await supabaseAdmin
    .from('pedidos')
    .insert({
      negocio_id: negocioId,
      mesero_id: meseroId,
      mesa_id: mesaId || null,
      referencia_mesa: referenciaMesa || null,
      cliente_id: clienteId || null,
      observaciones: observaciones || null,
      origen: origen === 'barra' ? 'barra' : 'mesero',
      estado: 'pendiente',
    })
    .select()
    .single();

  if (errorPedido) throw new AppError('No se pudo crear el pedido.', 500, errorPedido.message);

  // 2) Insertar items (los triggers de DB calculan barra_id, precio y totales)
  const filasItems = lineas.map((l) => ({ ...l, pedido_id: pedido.id }));

  const { error: errorItems } = await supabaseAdmin.from('pedido_items').insert(filasItems);
  if (errorItems) {
    await supabaseAdmin.from('pedidos').delete().eq('id', pedido.id);
    throw new AppError('No se pudieron agregar los productos al pedido.', 500, errorItems.message);
  }

  // 2.1) La barra que el mesero eligió al enviar el pedido rellena SOLO
  // los productos que no tenían una barra fija asignada en su ficha — un
  // trago exclusivo de una barra específica sigue respetando esa
  // asignación aunque el mesero haya elegido otra barra por defecto.
  if (barraDestinoId) {
    await supabaseAdmin.from('pedido_items').update({ barra_id: barraDestinoId }).eq('pedido_id', pedido.id).is('barra_id', null);
  }

  // 3) Ocupar la mesa si aplica
  if (mesaId) {
    await supabaseAdmin.from('mesas').update({ estado: 'ocupada' }).eq('id', mesaId);
  }

  // 4) Pedido NATIVO de barra (cliente que llega directo al mostrador, sin
  //    mesero): no pasa por "preparación" como un pedido de mesa — quien
  //    lo crea es quien lo está sirviendo en el momento. Avanzamos los
  //    ítems automáticamente para que el flujo quede en: crear pedido →
  //    escoger productos → cobrar, sin un paso de "alistar" de por medio.
  if (pedido.origen === 'barra') {
    await marcarItemsComoServidos(pedido.id);
  }

  return obtenerPedidoPorId(pedido.id);
}

// Pasa TODOS los ítems de un pedido a 'entregado', pasando primero por
// 'preparando' (en el mismo paso) para que el trigger de la base de datos
// que descuenta inventario se dispare igual que en el flujo normal — solo
// que aquí ocurre de una vez, sin que nadie tenga que darle clic manual.
async function marcarItemsComoServidos(pedidoId) {
  await supabaseAdmin.from('pedido_items').update({ estado: 'preparando' }).eq('pedido_id', pedidoId);
  await supabaseAdmin.from('pedido_items').update({ estado: 'entregado' }).eq('pedido_id', pedidoId);
  await sincronizarEstadoPedido(pedidoId);
}

export async function obtenerPedidoPorId(pedidoId) {
  const { data, error } = await supabaseAdmin
    .from('pedidos')
    .select(SELECT_PEDIDO_COMPLETO)
    .eq('id', pedidoId)
    .single();
  if (error) throw new AppError('Pedido no encontrado.', 404, error.message);
  return data;
}

export async function listarPedidos({ negocioId, estado, mesaId, meseroId, origen, barraId, desde, hasta }) {
  let query = supabaseAdmin
    .from('pedidos')
    .select(SELECT_PEDIDO_COMPLETO)
    .eq('negocio_id', negocioId)
    .order('created_at', { ascending: false });

  if (estado) {
    // Acepta uno o varios estados separados por coma (ej. "pendiente,preparando").
    const estados = String(estado).split(',').map((e) => e.trim()).filter(Boolean);
    query = estados.length > 1 ? query.in('estado', estados) : query.eq('estado', estados[0]);
  }
  if (mesaId) query = query.eq('mesa_id', mesaId);
  if (meseroId) query = query.eq('mesero_id', meseroId);
  if (origen) query = query.eq('origen', origen);
  if (barraId) query = query.eq('barra_id', barraId);
  if (desde) query = query.gte('created_at', desde);
  if (hasta) query = query.lte('created_at', hasta);

  const { data, error } = await query;
  if (error) throw new AppError('No se pudieron listar los pedidos.', 500, error.message);
  return data;
}

export async function agregarItems(pedidoId, items = [], barraDestinoId, combos = []) {
  const { data: pedidoBase } = await supabaseAdmin.from('pedidos').select('negocio_id').eq('id', pedidoId).single();
  if (!pedidoBase) throw new AppError('Pedido no encontrado.', 404);
  const lineas = await expandirLineas(pedidoBase.negocio_id, items, combos);
  if (!lineas.length) throw new AppError('Agrega al menos un producto.', 422);
  const filas = lineas.map((l) => ({ ...l, pedido_id: pedidoId }));
  const { error } = await supabaseAdmin.from('pedido_items').insert(filas);
  if (error) throw new AppError('No se pudieron agregar los productos.', 500, error.message);

  if (barraDestinoId) {
    await supabaseAdmin.from('pedido_items').update({ barra_id: barraDestinoId }).eq('pedido_id', pedidoId).is('barra_id', null);
  }

  // Si es un pedido nativo de barra, los ítems nuevos (ej. el cliente pidió
  // una ronda más) también se sirven de una vez, igual que los primeros.
  const { data: pedidoActual } = await supabaseAdmin.from('pedidos').select('origen').eq('id', pedidoId).single();
  if (pedidoActual?.origen === 'barra') {
    await marcarItemsComoServidos(pedidoId);
  }

  return obtenerPedidoPorId(pedidoId);
}

export async function quitarItem(pedidoId, itemId) {
  // Un ítem ya entregado representa una venta real servida — no se puede
  // borrar sin más (evita perder historial de inventario ya descontado).
  // Antes de entregarse (pendiente/preparando/listo) sí se puede quitar o
  // cancelar por completo: por error del mesero, o porque la barra quiere
  // limpiar un pedido muerto/duplicado que nunca se llegó a despachar.
  const { data: item } = await supabaseAdmin.from('pedido_items').select('estado, combo_instancia').eq('id', itemId).single();
  if (item?.estado === 'entregado') {
    throw new AppError('Este producto ya fue entregado, no se puede eliminar. Si ya se cobró, es una venta real.', 409);
  }

  // Un combo (o una botella con su cortesía) se quita completo: si no, quedaría
  // una cortesía suelta o un combo con espacios vacíos.
  if (item?.combo_instancia) {
    const { data: grupo } = await supabaseAdmin
      .from('pedido_items')
      .select('id, estado')
      .eq('pedido_id', pedidoId)
      .eq('combo_instancia', item.combo_instancia);
    if ((grupo || []).some((g) => g.estado === 'entregado')) {
      throw new AppError('Una parte de este combo ya fue entregada, no se puede eliminar.', 409);
    }
    const { error: errorGrupo } = await supabaseAdmin
      .from('pedido_items')
      .delete()
      .eq('pedido_id', pedidoId)
      .eq('combo_instancia', item.combo_instancia);
    if (errorGrupo) throw new AppError('No se pudo quitar el combo.', 500, errorGrupo.message);
    return obtenerPedidoPorId(pedidoId);
  }

  const { error } = await supabaseAdmin.from('pedido_items').delete().eq('id', itemId).eq('pedido_id', pedidoId);
  if (error) throw new AppError('No se pudo quitar el producto.', 500, error.message);
  return obtenerPedidoPorId(pedidoId);
}

// Anula el pedido COMPLETO — incluso después de despachado (ej. el
// cliente devuelve todo antes de pagar). Ya no se puede modificar
// producto por producto en ese punto, pero sí se puede anular entero.
// Cualquier ítem que ya haya descontado inventario (preparando/listo/
// entregado) se devuelve a la barra correspondiente, para que el
// inventario quede exacto como si nunca se hubiera preparado.
// Cancela SOLO los productos de la barra que hace la acción, y SOLO los
// que aún no se han entregado — nunca toca productos de otra barra, ni
// productos que ya se sirvieron (eso sería borrar una venta real, un
// hueco de seguridad que ya existía y quedó cerrado aquí). Cada barra
// puede resolver su propia parte del pedido sin depender del admin; si
// dos barras están involucradas, cada una anula lo suyo por separado.
export async function anularPedido(pedidoId, barraId) {
  const { data: pedido, error: errorPedido } = await supabaseAdmin
    .from('pedidos')
    .select('id, estado, mesa_id')
    .eq('id', pedidoId)
    .single();
  if (errorPedido || !pedido) throw new AppError('Pedido no encontrado.', 404);
  if (['pagado', 'cancelado'].includes(pedido.estado)) {
    throw new AppError('Este pedido ya fue cobrado o ya está cancelado — no se puede anular desde aquí.', 409);
  }

  const { data: itemsDeLaBarra } = await supabaseAdmin
    .from('pedido_items')
    .select('id, producto_id, cantidad, estado')
    .eq('pedido_id', pedidoId)
    .eq('barra_id', barraId)
    .neq('estado', 'cancelado');

  if (!itemsDeLaBarra || itemsDeLaBarra.length === 0) {
    throw new AppError('Tu barra no tiene productos activos en este pedido.', 404);
  }

  const cancelables = itemsDeLaBarra.filter((i) => i.estado !== 'entregado');
  if (cancelables.length === 0) {
    throw new AppError('Todos los productos de tu barra en este pedido ya fueron entregados — no se pueden anular, ya son una venta real.', 409);
  }

  for (const item of cancelables) {
    // Si nunca pasó por "preparando", nunca se descontó inventario —
    // nada que devolver.
    if (!['preparando', 'listo'].includes(item.estado)) continue;

    const { data: receta } = await supabaseAdmin
      .from('producto_insumos')
      .select('insumo_id, cantidad')
      .eq('producto_id', item.producto_id);

    for (const ingrediente of receta || []) {
      const cantidadADevolver = Number(ingrediente.cantidad) * Number(item.cantidad);
      const { data: stockActual } = await supabaseAdmin
        .from('insumo_stock_barra')
        .select('id, stock')
        .eq('insumo_id', ingrediente.insumo_id)
        .eq('barra_id', barraId)
        .maybeSingle();
      if (stockActual) {
        await supabaseAdmin
          .from('insumo_stock_barra')
          .update({ stock: Number(stockActual.stock) + cantidadADevolver })
          .eq('id', stockActual.id);
      }
    }
  }

  await supabaseAdmin
    .from('pedido_items')
    .update({ estado: 'cancelado' })
    .in('id', cancelables.map((i) => i.id));

  // Recalcula el estado del pedido con lo que queda: si TODO terminó
  // cancelado (incluyendo lo de otras barras), el pedido se cancela y
  // libera la mesa; si queda algo entregado o en curso, el pedido sigue
  // vivo con lo que sí se puede cobrar.
  const { data: itemsRestantes } = await supabaseAdmin
    .from('pedido_items')
    .select('estado')
    .eq('pedido_id', pedidoId)
    .neq('estado', 'cancelado');

  if (!itemsRestantes || itemsRestantes.length === 0) {
    await supabaseAdmin.from('pedidos').update({ estado: 'cancelado' }).eq('id', pedidoId);
    if (pedido.mesa_id) {
      await supabaseAdmin.from('mesas').update({ estado: 'libre' }).eq('id', pedido.mesa_id);
    }
  } else {
    await sincronizarEstadoPedido(pedidoId);
  }

  return { ok: true, productosAnulados: cancelables.length };
}

// Distinto de "anular": esto es para cuando el producto YA se entregó,
// pero el cliente se fue sin pagar y lo devolvió físicamente a la barra
// (ej. decidió irse a otro negocio). A propósito exige un motivo escrito
// y queda marcado de forma separada en la auditoría — para que el admin
// pueda revisar devoluciones específicamente, sin que se mezclen con
// anulaciones comunes de "me equivoqué antes de despachar".
export async function registrarDevolucion(pedidoId, barraId, motivo) {
  if (!motivo || !motivo.trim()) {
    throw new AppError('Escribe el motivo de la devolución antes de registrarla.', 422);
  }

  const { data: pedido, error: errorPedido } = await supabaseAdmin
    .from('pedidos')
    .select('id, estado, mesa_id')
    .eq('id', pedidoId)
    .single();
  if (errorPedido || !pedido) throw new AppError('Pedido no encontrado.', 404);
  if (['pagado', 'cancelado'].includes(pedido.estado)) {
    throw new AppError('Este pedido ya fue cobrado o ya está cancelado.', 409);
  }

  const { data: itemsDeLaBarra } = await supabaseAdmin
    .from('pedido_items')
    .select('id, producto_id, cantidad, estado')
    .eq('pedido_id', pedidoId)
    .eq('barra_id', barraId)
    .eq('estado', 'entregado');

  if (!itemsDeLaBarra || itemsDeLaBarra.length === 0) {
    throw new AppError('Tu barra no tiene productos entregados en este pedido para devolver.', 404);
  }

  for (const item of itemsDeLaBarra) {
    const { data: receta } = await supabaseAdmin
      .from('producto_insumos')
      .select('insumo_id, cantidad')
      .eq('producto_id', item.producto_id);

    for (const ingrediente of receta || []) {
      const cantidadADevolver = Number(ingrediente.cantidad) * Number(item.cantidad);
      const { data: stockActual } = await supabaseAdmin
        .from('insumo_stock_barra')
        .select('id, stock')
        .eq('insumo_id', ingrediente.insumo_id)
        .eq('barra_id', barraId)
        .maybeSingle();
      if (stockActual) {
        await supabaseAdmin
          .from('insumo_stock_barra')
          .update({ stock: Number(stockActual.stock) + cantidadADevolver })
          .eq('id', stockActual.id);
      }
    }
  }

  await supabaseAdmin
    .from('pedido_items')
    .update({ estado: 'cancelado' })
    .in('id', itemsDeLaBarra.map((i) => i.id));

  const { data: itemsRestantes } = await supabaseAdmin
    .from('pedido_items')
    .select('estado')
    .eq('pedido_id', pedidoId)
    .neq('estado', 'cancelado');

  if (!itemsRestantes || itemsRestantes.length === 0) {
    await supabaseAdmin.from('pedidos').update({ estado: 'cancelado' }).eq('id', pedidoId);
    if (pedido.mesa_id) {
      await supabaseAdmin.from('mesas').update({ estado: 'libre' }).eq('id', pedido.mesa_id);
    }
  } else {
    await sincronizarEstadoPedido(pedidoId);
  }

  return { ok: true, productosDevueltos: itemsDeLaBarra.length };
}

const ORDEN_ESTADO = { pendiente: 0, preparando: 1, listo: 2, entregado: 3 };
const SIGUIENTE_ESTADO_ITEM = { pendiente: 'preparando', preparando: 'listo', listo: 'entregado' };

// Un solo botón para TODOS los productos que le corresponden a una barra
// dentro de un pedido — en vez de un botón por producto. Si el grupo está
// parejo (lo normal), los mueve a todos juntos al siguiente estado. Si
// quedó mezclado (ej. se agregó un producto nuevo mientras otro ya iba
// más adelante), avanza primero a los que van más atrás, para que un
// segundo clic termine de emparejar al resto.
export async function avanzarEstadoPorBarra(pedidoId, barraId) {
  const { data: items, error } = await supabaseAdmin
    .from('pedido_items')
    .select('id, estado')
    .eq('pedido_id', pedidoId)
    .eq('barra_id', barraId)
    .neq('estado', 'cancelado');
  if (error) throw new AppError('No se pudo leer el pedido.', 500, error.message);

  const activos = (items || []).filter((i) => i.estado !== 'entregado');
  if (activos.length === 0) {
    throw new AppError('Los productos de tu barra en este pedido ya están entregados.', 409);
  }

  const estadoMenosAvanzado = activos.reduce(
    (min, i) => (ORDEN_ESTADO[i.estado] < ORDEN_ESTADO[min] ? i.estado : min),
    activos[0].estado
  );
  const siguiente = SIGUIENTE_ESTADO_ITEM[estadoMenosAvanzado];
  const idsAAvanzar = activos.filter((i) => i.estado === estadoMenosAvanzado).map((i) => i.id);

  const { error: errorUpdate } = await supabaseAdmin.from('pedido_items').update({ estado: siguiente }).in('id', idsAAvanzar);
  if (errorUpdate) throw new AppError('No se pudo actualizar el pedido.', 500, errorUpdate.message);

  await sincronizarEstadoPedido(pedidoId);
  return obtenerPedidoPorId(pedidoId);
}

export async function actualizarEstadoItem(itemId, estado) {
  const { data, error } = await supabaseAdmin
    .from('pedido_items')
    .update({ estado })
    .eq('id', itemId)
    .select('pedido_id')
    .single();
  if (error) throw new AppError('No se pudo actualizar el estado del producto.', 500, error.message);

  // Si todos los items del pedido están 'listo' o superior, marcar pedido como 'listo'
  await sincronizarEstadoPedido(data.pedido_id);
  return obtenerPedidoPorId(data.pedido_id);
}

async function sincronizarEstadoPedido(pedidoId) {
  const { data: items } = await supabaseAdmin
    .from('pedido_items')
    .select('estado')
    .eq('pedido_id', pedidoId)
    .neq('estado', 'cancelado');

  if (!items || items.length === 0) return;

  const estados = items.map((i) => i.estado);
  let nuevoEstado = null;

  if (estados.every((e) => e === 'entregado')) nuevoEstado = 'entregado';
  else if (estados.every((e) => e === 'listo' || e === 'entregado')) nuevoEstado = 'listo';
  else if (estados.some((e) => e === 'preparando')) nuevoEstado = 'preparando';

  if (nuevoEstado) {
    await supabaseAdmin
      .from('pedidos')
      .update({ estado: nuevoEstado })
      .eq('id', pedidoId)
      .in('estado', ['pendiente', 'preparando', 'listo']);
  }
}

// Asigna o cambia la mesa de un pedido abierto (ej. alguien que compró en el
// mostrador y luego decide sentarse). La mesa destino debe estar libre o
// reservada, para no mezclar dos cuentas en una mesa; la mesa anterior, si
// ya no tiene otra cuenta abierta, queda libre.
export async function cambiarMesaPedido(negocioId, pedidoId, mesaId) {
  if (!mesaId) throw new AppError('Elige la mesa.', 422);
  const { data: pedido } = await supabaseAdmin
    .from('pedidos').select('id, negocio_id, estado, mesa_id').eq('id', pedidoId).eq('negocio_id', negocioId).maybeSingle();
  if (!pedido) throw new AppError('Pedido no encontrado.', 404);
  if (['pagado', 'cancelado'].includes(pedido.estado)) throw new AppError('Este pedido ya está cerrado.', 409);
  if (pedido.mesa_id === mesaId) return obtenerPedidoPorId(pedidoId);

  const { data: mesa } = await supabaseAdmin
    .from('mesas').select('id, nombre, estado').eq('id', mesaId).eq('negocio_id', negocioId).maybeSingle();
  if (!mesa) throw new AppError('La mesa no existe.', 404);
  const { count } = await supabaseAdmin
    .from('pedidos').select('id', { count: 'exact', head: true })
    .eq('negocio_id', negocioId).eq('mesa_id', mesaId).in('estado', ['pendiente', 'preparando', 'listo', 'entregado']);
  if (count > 0 || mesa.estado === 'ocupada') {
    throw new AppError(`"${mesa.nombre}" ya tiene una cuenta abierta. Elige una mesa libre.`, 409);
  }

  const { error } = await supabaseAdmin.from('pedidos').update({ mesa_id: mesaId }).eq('id', pedidoId);
  if (error) throw new AppError('No se pudo cambiar la mesa.', 500, error.message);
  await supabaseAdmin.from('mesas').update({ estado: 'ocupada' }).eq('id', mesaId);

  if (pedido.mesa_id) {
    const { count: otros } = await supabaseAdmin
      .from('pedidos').select('id', { count: 'exact', head: true })
      .eq('mesa_id', pedido.mesa_id).in('estado', ['pendiente', 'preparando', 'listo', 'entregado']);
    if (!otros) await supabaseAdmin.from('mesas').update({ estado: 'libre' }).eq('id', pedido.mesa_id);
  }
  return obtenerPedidoPorId(pedidoId);
}

export async function combinarMesas(mesaPrincipalId, mesasSecundariasIds) {
  // Mueve todos los pedidos abiertos de las mesas secundarias a la principal
  const { error } = await supabaseAdmin
    .from('pedidos')
    .update({ mesa_id: mesaPrincipalId })
    .in('mesa_id', mesasSecundariasIds)
    .not('estado', 'in', '(pagado,cancelado)');
  if (error) throw new AppError('No se pudieron combinar las mesas.', 500, error.message);

  await supabaseAdmin.from('mesas').update({ estado: 'limpieza' }).in('id', mesasSecundariasIds);
  await supabaseAdmin
    .from('mesas')
    .update({ mesa_combinada_con: mesasSecundariasIds })
    .eq('id', mesaPrincipalId);

  return { ok: true };
}

// pagos: [{ metodo: 'efectivo'|'tarjeta'|'transferencia', monto: number }]
// El monto de cada línea es lo que cubre de LA CUENTA (subtotal -
// descuento + propina) — si alguna línea es "tarjeta" y el negocio tiene
// activado el recargo, ese recargo se SUMA aparte (es plata adicional
// que paga el cliente, no parte de la cuenta original).
export async function cerrarCuenta(pedidoId, { pagos, propina, descuento, barraId, nota, clienteId, forzarCupo, usuarioId }) {
  const { data: pedidoActual, error: errorPedido } = await supabaseAdmin
    .from('pedidos')
    .select('negocio_id, subtotal, cliente_id')
    .eq('id', pedidoId)
    .single();
  if (errorPedido) throw new AppError('Pedido no encontrado.', 404, errorPedido.message);

  // El dinero (o comprobante de Nequi) siempre lo recibe una barra/caja
  // física concreta — sin caja abierta en esa barra no hay dónde
  // registrar el cobro, así que lo bloqueamos con un mensaje claro en
  // vez de dejar que se pierda en silencio.
  let cajaQuery = supabaseAdmin
    .from('cajas')
    .select('id')
    .eq('negocio_id', pedidoActual.negocio_id)
    .is('cerrada_at', null);
  cajaQuery = barraId ? cajaQuery.eq('barra_id', barraId) : cajaQuery.is('barra_id', null);
  const { data: cajaAbierta } = await cajaQuery.maybeSingle();

  if (!cajaAbierta) {
    throw new AppError('No hay una caja abierta en esa barra. Pide al cajero que la abra antes de cobrar.', 409);
  }

  if (!pagos || pagos.length === 0) {
    throw new AppError('Indica al menos un método de pago.', 422);
  }

  // El total "de la cuenta" (lo que se le cobra al cliente por lo que
  // consumió) sigue siendo subtotal - descuento + propina, igual que
  // siempre. Lo que cambia es que ahora puede venir repartido en varias
  // líneas de pago en vez de un solo método.
  const totalCuenta = Number(pedidoActual.subtotal) - Number(descuento || 0) + Number(propina || 0);
  const sumaPagos = pagos.reduce((s, p) => s + Number(p.monto), 0);

  // Margen de 1 peso para evitar falsos rechazos por redondeo de decimales.
  if (Math.abs(sumaPagos - totalCuenta) > 1) {
    throw new AppError(`La suma de los pagos (${sumaPagos}) no coincide con el total de la cuenta (${totalCuenta}).`, 422);
  }

  // Crédito ("fiado"): una línea de pago más, pero no entra dinero a la
  // caja — queda como deuda del cliente. Exige elegir el cliente y respeta
  // su cupo (si tiene uno) salvo autorización del administrador.
  const lineasCredito = pagos.filter((p) => p.metodo === 'credito');
  if (lineasCredito.length > 1) throw new AppError('Solo puede haber una línea de crédito por cuenta.', 422);
  const montoCredito = lineasCredito.reduce((s, p) => s + Number(p.monto), 0);
  let clienteCredito = null;
  if (montoCredito > 0) {
    const idCliente = clienteId || pedidoActual.cliente_id;
    if (!idCliente) throw new AppError('Elige el cliente al que se le fía la cuenta.', 422);
    const { data: cli } = await supabaseAdmin
      .from('clientes')
      .select('id, nombre, apellido, cupo_credito')
      .eq('id', idCliente)
      .eq('negocio_id', pedidoActual.negocio_id)
      .single();
    if (!cli) throw new AppError('Cliente no encontrado.', 404);
    if (cli.cupo_credito !== null && cli.cupo_credito !== undefined && !forzarCupo) {
      const saldoActual = await saldoCliente(cli.id);
      if (saldoActual + montoCredito > Number(cli.cupo_credito) + 0.5) {
        throw new AppError(
          `Con esta cuenta ${cli.nombre} superaría su cupo de crédito (${cli.cupo_credito}). Debe ${saldoActual}. Pide autorización al administrador.`,
          409
        );
      }
    }
    clienteCredito = cli;
  }

  const config = await obtenerConfiguracion(pedidoActual.negocio_id);
  const recargoConfig = config.recargo_tarjeta || { activo: false };

  function calcularRecargo(montoTarjeta) {
    if (!recargoConfig.activo) return 0;
    if (recargoConfig.tipo === 'porcentaje') return Math.round((Number(montoTarjeta) * Number(recargoConfig.valor)) / 100);
    return Number(recargoConfig.valor) || 0;
  }

  const lineasConRecargo = pagos.map((p) => ({
    metodo: p.metodo,
    monto_base: Number(p.monto),
    recargo: p.metodo === 'tarjeta' ? calcularRecargo(p.monto) : 0,
  }));
  const totalRecargos = lineasConRecargo.reduce((s, l) => s + l.recargo, 0);
  const totalFinal = totalCuenta + totalRecargos;

  // metodo_pago (el campo viejo, de un solo valor) se mantiene por
  // compatibilidad con reportes existentes: si solo hubo un método se
  // guarda ese, si hubo varios se guarda "mixto".
  // Con crédito también se guarda "mixto": el detalle real está en pedido_pagos.
  const metodoResumen = pagos.length > 1 || montoCredito > 0 ? 'mixto' : pagos[0].metodo;
  const clienteDelPedido = clienteCredito?.id || clienteId || undefined;

  const { data, error } = await supabaseAdmin
    .from('pedidos')
    .update({
      metodo_pago: metodoResumen,
      propina,
      descuento,
      total: totalFinal,
      barra_id: barraId || null,
      observaciones: nota !== undefined ? nota : undefined,
      cliente_id: clienteDelPedido,
      estado: 'pagado',
    })
    .eq('id', pedidoId)
    .select()
    .single();
  if (error) throw new AppError('No se pudo cerrar la cuenta.', 500, error.message);

  // Guarda el desglose de pagos
  const filasPagos = lineasConRecargo.map((l) => ({
    negocio_id: pedidoActual.negocio_id,
    pedido_id: pedidoId,
    metodo: l.metodo,
    monto_base: l.monto_base,
    recargo: l.recargo,
  }));
  const { error: errorPagos } = await supabaseAdmin.from('pedido_pagos').insert(filasPagos);
  if (errorPagos) throw new AppError('No se pudo guardar el desglose de pagos.', 500, errorPagos.message);

  // Un movimiento de caja POR CADA método usado, ya con el método
  // correcto marcado — así el cierre de caja puede diferenciar lo que
  // fue efectivo real de lo que llegó por tarjeta o transferencia.
  const movimientos = lineasConRecargo.filter((l) => l.metodo !== 'credito').map((l) => ({
    caja_id: cajaAbierta.id,
    negocio_id: pedidoActual.negocio_id,
    tipo: 'venta',
    monto: l.monto_base + l.recargo,
    metodo_pago: l.metodo,
    descripcion: l.recargo > 0 ? `Pago pedido (incluye recargo de ${l.recargo})` : 'Pago pedido',
    pedido_id: pedidoId,
    usuario_id: data.mesero_id,
  }));
  if (movimientos.length) await supabaseAdmin.from('movimientos_caja').insert(movimientos);

  // La deuda queda en el libro de crédito del cliente, ligada a este pedido
  // (de ahí sale el detalle de qué consumió y a qué precio) y a la caja
  // donde se cerró, para mostrarlo en el cierre como "venta a crédito".
  if (clienteCredito) {
    const { error: errorCredito } = await supabaseAdmin.from('credito_movimientos').insert({
      negocio_id: pedidoActual.negocio_id,
      cliente_id: clienteCredito.id,
      tipo: 'cargo',
      monto: montoCredito,
      pedido_id: pedidoId,
      caja_id: cajaAbierta.id,
      registrado_por: usuarioId || data.mesero_id,
    });
    if (errorCredito) throw new AppError('La cuenta se cerró pero no se pudo registrar el crédito. Avísale al administrador.', 500, errorCredito.message);
  }

  return obtenerPedidoPorId(data.id);
}

// El cajero de la barra confirma que ya recibió físicamente el efectivo
// o el comprobante de transferencia que le llevó el mesero.
export async function verificarPago(pedidoId, usuarioId) {
  const { data, error } = await supabaseAdmin
    .from('pedidos')
    .update({ pago_verificado: true, verificado_por: usuarioId, verificado_at: new Date().toISOString() })
    .eq('id', pedidoId)
    .eq('estado', 'pagado')
    .select()
    .single();
  if (error) throw new AppError('No se pudo confirmar el pago.', 500, error.message);
  return obtenerPedidoPorId(data.id);
}

// Pagos ya cobrados por el mesero pero que el cajero todavía no ha
// confirmado que recibió — para la pantalla de la barra.
export async function pagosPorVerificar(negocioId, barraId) {
  let query = supabaseAdmin
    .from('pedidos')
    .select(SELECT_PEDIDO_COMPLETO)
    .eq('negocio_id', negocioId)
    .eq('estado', 'pagado')
    .eq('pago_verificado', false)
    .order('cerrado_at', { ascending: true });
  if (barraId) query = query.eq('barra_id', barraId);
  const { data, error } = await query;
  if (error) throw new AppError('No se pudieron obtener los pagos por verificar.', 500, error.message);
  return data;
}

export async function dividirCuenta(pedidoId, gruposDeItemIds) {
  const pedidoOriginal = await obtenerPedidoPorId(pedidoId);

  const nuevosPedidos = [];
  for (const grupoIds of gruposDeItemIds) {
    const { data: nuevoPedido, error } = await supabaseAdmin
      .from('pedidos')
      .insert({
        negocio_id: pedidoOriginal.negocio_id,
        mesero_id: pedidoOriginal.mesero_id,
        mesa_id: pedidoOriginal.mesa_id,
        cliente_id: pedidoOriginal.cliente_id,
        origen: pedidoOriginal.origen,
        estado: 'listo',
      })
      .select()
      .single();
    if (error) throw new AppError('No se pudo dividir la cuenta.', 500, error.message);

    await supabaseAdmin.from('pedido_items').update({ pedido_id: nuevoPedido.id }).in('id', grupoIds);
    nuevosPedidos.push(await obtenerPedidoPorId(nuevoPedido.id));
  }

  // Si ya no quedan items en el pedido original, cancelarlo
  const { data: itemsRestantes } = await supabaseAdmin
    .from('pedido_items')
    .select('id')
    .eq('pedido_id', pedidoId);
  if (!itemsRestantes || itemsRestantes.length === 0) {
    await supabaseAdmin.from('pedidos').update({ estado: 'cancelado' }).eq('id', pedidoId);
  }

  return nuevosPedidos;
}

export async function historialPorMesa(mesaId) {
  const { data, error } = await supabaseAdmin
    .from('pedidos')
    .select(SELECT_PEDIDO_COMPLETO)
    .eq('mesa_id', mesaId)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw new AppError('No se pudo obtener el historial de la mesa.', 500, error.message);
  return data;
}

// Trae los pedidos "vivos" de una barra: por preparar (pendiente/
// preparando/listo) Y también los ya entregados que todavía no se han
// cobrado (para poder anular el pedido completo si el cliente lo
// devuelve justo después de servirlo, antes de que el mesero cobre).
// Desaparecen de aquí solo cuando el pedido queda pagado o cancelado.
export async function pedidosPorBarra(negocioId, barraId) {
  const { data, error } = await supabaseAdmin
    .from('pedido_items')
    .select(`
      id, cantidad, observaciones, estado, created_at, combo_instancia, combo_nombre, es_cortesia,
      producto:productos(nombre),
      pedido:pedidos!inner(id, negocio_id, estado, created_at, origen, observaciones, mesa:mesas(nombre), mesero:usuarios!pedidos_mesero_id_fkey(nombre))
    `)
    .eq('barra_id', barraId)
    .eq('pedido.negocio_id', negocioId)
    .not('pedido.estado', 'in', '(pagado,cancelado)')
    .in('estado', ['pendiente', 'preparando', 'listo', 'entregado'])
    .order('created_at', { ascending: true });

  if (error) throw new AppError('No se pudieron obtener los pedidos de la barra.', 500, error.message);
  return data;
}

// Todos los ítems que ha despachado una barra (para sus propias
// estadísticas de rendimiento: origen, tiempo de despacho, productos).
export async function itemsPorBarraParaEstadisticas(negocioId, barraId, { desde, hasta } = {}) {
  let query = supabaseAdmin
    .from('pedido_items')
    .select(`
      id, cantidad, precio_unitario, estado, created_at, updated_at, producto_id,
      producto:productos(nombre),
      pedido:pedidos!inner(id, negocio_id, estado, origen, total, cerrado_at, created_at)
    `)
    .eq('barra_id', barraId)
    .eq('pedido.negocio_id', negocioId)
    .neq('estado', 'cancelado');

  if (desde) query = query.gte('created_at', desde);
  if (hasta) query = query.lte('created_at', hasta);

  const { data, error } = await query;
  if (error) throw new AppError('No se pudieron obtener las estadísticas de la barra.', 500, error.message);
  return data;
}
