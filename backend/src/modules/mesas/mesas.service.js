import { supabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../utils/AppError.js';

// Estados de pedido que significan "la cuenta de la mesa sigue abierta".
const ESTADOS_ABIERTOS = ['pendiente', 'preparando', 'listo', 'entregado'];

const normalizar = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();

export async function listarMesas(negocioId) {
  const { data, error } = await supabaseAdmin
    .from('mesas')
    .select('*')
    .eq('negocio_id', negocioId)
    .order('zona')
    .order('nombre');
  if (error) throw new AppError('No se pudieron listar las mesas.', 500, error.message);
  return data;
}

// Trae la mesa SOLO si es del negocio del usuario (antes se podía tocar una
// mesa de otro negocio conociendo su id).
async function obtenerMesaDelNegocio(negocioId, mesaId) {
  const { data, error } = await supabaseAdmin
    .from('mesas')
    .select('*')
    .eq('id', mesaId)
    .eq('negocio_id', negocioId)
    .maybeSingle();
  if (error) throw new AppError('No se pudo consultar la mesa.', 500, error.message);
  if (!data) throw new AppError('La mesa no existe.', 404);
  return data;
}

// Evita mesas duplicadas ("Mesa 1" y "mesa  1" en la misma zona).
async function asegurarNombreLibre(negocioId, { nombre, zona }, ignorarId = null) {
  const { data, error } = await supabaseAdmin
    .from('mesas')
    .select('id, nombre, zona')
    .eq('negocio_id', negocioId);
  if (error) throw new AppError('No se pudo validar el nombre de la mesa.', 500, error.message);
  const repetida = (data || []).find(
    (m) => m.id !== ignorarId && normalizar(m.nombre) === normalizar(nombre) && normalizar(m.zona) === normalizar(zona),
  );
  if (repetida) {
    throw new AppError(`Ya existe una mesa "${repetida.nombre}" en la zona "${repetida.zona}".`, 409);
  }
}

export async function crearMesa(negocioId, payload) {
  const datos = {
    ...payload,
    nombre: String(payload.nombre).trim().replace(/\s+/g, ' '),
    zona: String(payload.zona || 'Salón').trim() || 'Salón',
  };
  await asegurarNombreLibre(negocioId, datos);
  const { data, error } = await supabaseAdmin
    .from('mesas')
    .insert({ ...datos, negocio_id: negocioId })
    .select()
    .single();
  if (error) throw new AppError('No se pudo crear la mesa.', 500, error.message);
  return data;
}

export async function actualizarMesa(negocioId, mesaId, payload) {
  const actual = await obtenerMesaDelNegocio(negocioId, mesaId);
  const cambios = { ...payload };
  if (cambios.nombre !== undefined) cambios.nombre = String(cambios.nombre).trim().replace(/\s+/g, ' ');
  if (cambios.zona !== undefined) cambios.zona = String(cambios.zona).trim() || 'Salón';

  if (cambios.nombre !== undefined || cambios.zona !== undefined) {
    await asegurarNombreLibre(
      negocioId,
      { nombre: cambios.nombre ?? actual.nombre, zona: cambios.zona ?? actual.zona },
      mesaId,
    );
  }
  const { data, error } = await supabaseAdmin
    .from('mesas')
    .update(cambios)
    .eq('id', mesaId)
    .eq('negocio_id', negocioId)
    .select()
    .single();
  if (error) throw new AppError('No se pudo actualizar la mesa.', 500, error.message);
  return data;
}

// Cuántas cuentas abiertas tiene una mesa (para impedir borrarla con gente sentada).
async function pedidosAbiertosDeMesa(negocioId, mesaId) {
  const { count, error } = await supabaseAdmin
    .from('pedidos')
    .select('id', { count: 'exact', head: true })
    .eq('negocio_id', negocioId)
    .eq('mesa_id', mesaId)
    .in('estado', ESTADOS_ABIERTOS);
  if (error) throw new AppError('No se pudo validar la mesa.', 500, error.message);
  return count || 0;
}

export async function eliminarMesa(negocioId, mesaId) {
  const mesa = await obtenerMesaDelNegocio(negocioId, mesaId);
  const abiertos = await pedidosAbiertosDeMesa(negocioId, mesaId);
  if (abiertos > 0) {
    throw new AppError(
      `"${mesa.nombre}" tiene una cuenta abierta. Cóbrala o cámbiala de mesa antes de eliminarla.`,
      409,
    );
  }
  const { error } = await supabaseAdmin.from('mesas').delete().eq('id', mesaId).eq('negocio_id', negocioId);
  if (error) throw new AppError('No se pudo eliminar la mesa.', 500, error.message);
  return { ok: true };
}
