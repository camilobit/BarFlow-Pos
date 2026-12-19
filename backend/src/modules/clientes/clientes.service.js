import { supabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../utils/AppError.js';
import { obtenerCajaAbierta } from '../caja/caja.service.js';

export async function listarClientes(negocioId, { busqueda } = {}) {
  let query = supabaseAdmin.from('clientes').select('*').eq('negocio_id', negocioId);
  if (busqueda) {
    query = query.or(
      `nombre.ilike.%${busqueda}%,apellido.ilike.%${busqueda}%,celular.ilike.%${busqueda}%,correo.ilike.%${busqueda}%`
    );
  }
  const { data, error } = await query.order('nombre');
  if (error) throw new AppError('No se pudieron listar los clientes.', 500, error.message);

  // Saldo de crédito de cada cliente (cargos - abonos).
  const { data: movs } = await supabaseAdmin
    .from('credito_movimientos')
    .select('cliente_id, tipo, monto, created_at')
    .eq('negocio_id', negocioId);
  const saldos = new Map();
  for (const m of movs || []) {
    const e = saldos.get(m.cliente_id) || { saldo: 0, primerCargo: null };
    e.saldo += (m.tipo === 'cargo' ? 1 : -1) * Number(m.monto);
    if (m.tipo === 'cargo' && (!e.primerCargo || m.created_at < e.primerCargo)) e.primerCargo = m.created_at;
    saldos.set(m.cliente_id, e);
  }
  return data.map((c) => ({ ...c, saldo_credito: Math.max(0, saldos.get(c.id)?.saldo || 0) }));
}

export async function saldoCliente(clienteId) {
  const { data, error } = await supabaseAdmin.from('credito_movimientos').select('tipo, monto').eq('cliente_id', clienteId);
  if (error) throw new AppError('No se pudo calcular el saldo del cliente.', 500, error.message);
  return (data || []).reduce((s, m) => s + (m.tipo === 'cargo' ? 1 : -1) * Number(m.monto), 0);
}

// Ficha de crédito: saldo, cupo y todos los movimientos. Cada cargo trae
// el detalle de lo que se consumió y a qué precio quedó.
export async function detalleCredito(negocioId, clienteId) {
  const { data: cliente, error } = await supabaseAdmin
    .from('clientes')
    .select('id, nombre, apellido, celular, cupo_credito')
    .eq('id', clienteId)
    .eq('negocio_id', negocioId)
    .single();
  if (error || !cliente) throw new AppError('Cliente no encontrado.', 404, error?.message);

  const { data: movimientos, error: errorMov } = await supabaseAdmin
    .from('credito_movimientos')
    .select('id, tipo, monto, pedido_id, metodo_pago, nota, created_at')
    .eq('cliente_id', clienteId)
    .order('created_at', { ascending: false });
  if (errorMov) throw new AppError('No se pudo obtener el crédito del cliente.', 500, errorMov.message);

  const idsPedidos = [...new Set(movimientos.filter((m) => m.pedido_id).map((m) => m.pedido_id))];
  const pedidos = new Map();
  if (idsPedidos.length) {
    const { data } = await supabaseAdmin
      .from('pedidos')
      .select(`id, subtotal, descuento, propina, total, cerrado_at, mesa:mesas(nombre),
        items:pedido_items(cantidad, precio_unitario, precio_lista, es_cortesia, combo_nombre, estado, producto:productos(nombre))`)
      .in('id', idsPedidos);
    (data || []).forEach((p) => pedidos.set(p.id, { ...p, items: (p.items || []).filter((i) => i.estado !== 'cancelado') }));
  }

  const saldo = movimientos.reduce((s, m) => s + (m.tipo === 'cargo' ? 1 : -1) * Number(m.monto), 0);
  return {
    cliente,
    saldo: Math.max(0, saldo),
    movimientos: movimientos.map((m) => ({ ...m, pedido: m.pedido_id ? pedidos.get(m.pedido_id) || null : null })),
  };
}

// Registra un abono. Si hay una caja abierta (la de la barra de quien cobra)
// el dinero entra a esa caja como ingreso marcado como abono de crédito;
// si no hay caja (ej. el dueño recibe el pago directo), solo baja la deuda.
export async function registrarAbono(negocioId, usuario, clienteId, { monto, metodo_pago = 'efectivo', barra_id = null, nota }) {
  const valor = Number(monto);
  if (!(valor > 0)) throw new AppError('El abono debe ser mayor a cero.', 422);
  if (!['efectivo', 'tarjeta', 'transferencia'].includes(metodo_pago)) throw new AppError('Método de pago inválido.', 422);

  const { data: cliente } = await supabaseAdmin
    .from('clientes').select('id, nombre, apellido').eq('id', clienteId).eq('negocio_id', negocioId).single();
  if (!cliente) throw new AppError('Cliente no encontrado.', 404);

  const saldo = await saldoCliente(clienteId);
  if (saldo <= 0) throw new AppError('Este cliente no tiene deuda.', 409);
  if (valor > saldo + 0.5) throw new AppError(`El abono supera la deuda (${saldo}).`, 422);

  const caja = await obtenerCajaAbierta(negocioId, barra_id);
  if (!caja && usuario.rol === 'barra') {
    throw new AppError('Abre la caja de tu barra para recibir el abono.', 409);
  }

  if (caja) {
    const { error: errorMov } = await supabaseAdmin.from('movimientos_caja').insert({
      caja_id: caja.id,
      negocio_id: negocioId,
      tipo: 'ingreso',
      monto: valor,
      metodo_pago,
      descripcion: `Abono de crédito · ${cliente.nombre} ${cliente.apellido || ''}`.trim(),
      usuario_id: usuario.id,
      es_abono_credito: true,
    });
    if (errorMov) throw new AppError('No se pudo registrar el ingreso en caja.', 500, errorMov.message);
  }

  const { error } = await supabaseAdmin.from('credito_movimientos').insert({
    negocio_id: negocioId,
    cliente_id: clienteId,
    tipo: 'abono',
    monto: valor,
    caja_id: caja?.id || null,
    metodo_pago,
    nota: nota || null,
    registrado_por: usuario.id,
  });
  if (error) throw new AppError('No se pudo registrar el abono.', 500, error.message);

  return detalleCredito(negocioId, clienteId);
}

const CAMPOS_EDITABLES = [
  'nombre', 'apellido', 'celular', 'correo', 'fecha_cumpleanos', 'genero', 'preferencias', 'observaciones', 'cupo_credito',
];

// Solo campos permitidos, y "" (campo vacío del formulario) pasa a null:
// una fecha vacía como texto hace fallar a la base de datos.
function limpiarCampos(payload) {
  const limpio = {};
  for (const campo of CAMPOS_EDITABLES) {
    if (payload[campo] === undefined) continue;
    limpio[campo] = typeof payload[campo] === 'string' && payload[campo].trim() === '' ? null : payload[campo];
  }
  if (limpio.nombre === null) delete limpio.nombre; // el nombre es obligatorio
  return limpio;
}

export async function crearCliente(negocioId, payload) {
  const { data, error } = await supabaseAdmin
    .from('clientes')
    .insert({ ...limpiarCampos(payload), negocio_id: negocioId })
    .select()
    .single();
  if (error) throw new AppError('No se pudo crear el cliente.', 500, error.message);
  return data;
}

export async function actualizarCliente(negocioId, clienteId, payload) {
  const { data, error } = await supabaseAdmin
    .from('clientes')
    .update(limpiarCampos(payload))
    .eq('id', clienteId)
    .eq('negocio_id', negocioId)
    .select()
    .single();
  if (error) throw new AppError('No se pudo actualizar el cliente.', 500, error.message);
  return data;
}

export async function obtenerCliente(negocioId, clienteId) {
  const { data, error } = await supabaseAdmin
    .from('clientes').select('*').eq('id', clienteId).eq('negocio_id', negocioId).single();
  if (error) throw new AppError('Cliente no encontrado.', 404, error.message);
  return data;
}

export async function historialConsumoCliente(negocioId, clienteId) {
  const { data, error } = await supabaseAdmin
    .from('pedidos')
    .select('id, total, propina, metodo_pago, cerrado_at')
    .eq('negocio_id', negocioId)
    .eq('cliente_id', clienteId)
    .eq('estado', 'pagado')
    .order('cerrado_at', { ascending: false });
  if (error) throw new AppError('No se pudo obtener el historial del cliente.', 500, error.message);
  return data;
}

export async function rankingClientes(negocioId, limite = 20) {
  const { data, error } = await supabaseAdmin
    .from('clientes')
    .select('id, nombre, apellido, consumo_total, visitas, puntos, nivel_fidelizacion')
    .eq('negocio_id', negocioId)
    .order('consumo_total', { ascending: false })
    .limit(limite);
  if (error) throw new AppError('No se pudo obtener el ranking de clientes.', 500, error.message);
  return data;
}

export async function proximosCumpleanos(negocioId) {
  // Trae todos y filtra en memoria por mes/día (evita depender de funciones SQL específicas)
  const { data, error } = await supabaseAdmin
    .from('clientes')
    .select('id, nombre, apellido, celular, fecha_cumpleanos')
    .eq('negocio_id', negocioId)
    .not('fecha_cumpleanos', 'is', null);
  if (error) throw new AppError('No se pudo consultar cumpleaños.', 500, error.message);

  const hoy = new Date();
  return data
    .map((c) => {
      const fecha = new Date(c.fecha_cumpleanos);
      const proximo = new Date(hoy.getFullYear(), fecha.getMonth(), fecha.getDate());
      if (proximo < hoy) proximo.setFullYear(hoy.getFullYear() + 1);
      const diasFaltantes = Math.ceil((proximo - hoy) / (1000 * 60 * 60 * 24));
      return { ...c, diasFaltantes };
    })
    .filter((c) => c.diasFaltantes <= 30)
    .sort((a, b) => a.diasFaltantes - b.diasFaltantes);
}
