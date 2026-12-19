import { supabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../utils/AppError.js';

const SELECT_COMBO = `
  id, nombre, precio, activo, orden, created_at,
  grupos:combo_grupos(
    id, nombre, cantidad, es_cortesia, orden,
    opciones:combo_grupo_opciones(producto_id, producto:productos(id, nombre, precio, activo))
  )
`;

function ordenar(combo) {
  return { ...combo, grupos: (combo.grupos || []).sort((a, b) => a.orden - b.orden) };
}

export async function listarCombos(negocioId, { soloActivos = false } = {}) {
  let query = supabaseAdmin.from('combos').select(SELECT_COMBO).eq('negocio_id', negocioId);
  if (soloActivos) query = query.eq('activo', true);
  const { data, error } = await query.order('orden').order('created_at');
  if (error) throw new AppError('No se pudieron listar los combos.', 500, error.message);
  return data.map(ordenar);
}

export async function obtenerCombo(negocioId, comboId) {
  const { data, error } = await supabaseAdmin
    .from('combos')
    .select(SELECT_COMBO)
    .eq('id', comboId)
    .eq('negocio_id', negocioId)
    .single();
  if (error || !data) throw new AppError('Combo no encontrado.', 404, error?.message);
  return ordenar(data);
}

// Verifica que todos los productos de las opciones sean del negocio.
async function validarProductos(negocioId, grupos) {
  const ids = [...new Set(grupos.flatMap((g) => g.opciones))];
  const { data, error } = await supabaseAdmin.from('productos').select('id').eq('negocio_id', negocioId).in('id', ids);
  if (error) throw new AppError('No se pudieron validar los productos del combo.', 500, error.message);
  if ((data || []).length !== ids.length) throw new AppError('Alguno de los productos del combo no existe.', 422);
}

const limpiar = (t) => String(t || '').trim().replace(/\s+/g, ' ');

// Dos combos con el mismo nombre confunden al cajero: se impide.
async function asegurarNombreLibre(negocioId, nombre, ignorarId = null) {
  const { data, error } = await supabaseAdmin.from('combos').select('id, nombre').eq('negocio_id', negocioId);
  if (error) throw new AppError('No se pudo validar el nombre del combo.', 500, error.message);
  const repetido = (data || []).find((c) => c.id !== ignorarId && limpiar(c.nombre).toLowerCase() === limpiar(nombre).toLowerCase());
  if (repetido) throw new AppError(`Ya existe un combo llamado "${repetido.nombre}".`, 409);
}

async function guardarGrupos(comboId, grupos) {
  for (const [orden, g] of grupos.entries()) {
    const { data: grupo, error } = await supabaseAdmin
      .from('combo_grupos')
      .insert({ combo_id: comboId, nombre: g.nombre, cantidad: g.cantidad, es_cortesia: !!g.es_cortesia, orden })
      .select()
      .single();
    if (error) throw new AppError('No se pudieron guardar los espacios del combo.', 500, error.message);
    const filas = g.opciones.map((producto_id) => ({ grupo_id: grupo.id, producto_id }));
    const { error: errorOpc } = await supabaseAdmin.from('combo_grupo_opciones').insert(filas);
    if (errorOpc) throw new AppError('No se pudieron guardar las opciones del combo.', 500, errorOpc.message);
  }
}

export async function crearCombo(negocioId, { nombre, precio, grupos }) {
  await validarProductos(negocioId, grupos);
  await asegurarNombreLibre(negocioId, nombre);
  const { data: combo, error } = await supabaseAdmin
    .from('combos')
    .insert({ negocio_id: negocioId, nombre: limpiar(nombre), precio })
    .select()
    .single();
  if (error) throw new AppError('No se pudo crear el combo.', 500, error.message);
  try {
    await guardarGrupos(combo.id, grupos);
  } catch (e) {
    await supabaseAdmin.from('combos').delete().eq('id', combo.id);
    throw e;
  }
  return obtenerCombo(negocioId, combo.id);
}

// Editar un combo reemplaza sus espacios. Los pedidos ya hechos no se
// afectan: guardan los productos reales que se vendieron, no el combo.
// Si algo falla a mitad de camino se restauran los espacios anteriores para
// que el combo nunca quede vacío (la base no ofrece transacción desde aquí).
export async function actualizarCombo(negocioId, comboId, { nombre, precio, activo, grupos }) {
  const anterior = await obtenerCombo(negocioId, comboId);
  await validarProductos(negocioId, grupos);
  await asegurarNombreLibre(negocioId, nombre, comboId);

  const cambios = { nombre: limpiar(nombre), precio, updated_at: new Date().toISOString() };
  if (activo !== undefined) cambios.activo = activo;
  const { error } = await supabaseAdmin.from('combos').update(cambios).eq('id', comboId).eq('negocio_id', negocioId);
  if (error) throw new AppError('No se pudo actualizar el combo.', 500, error.message);

  await supabaseAdmin.from('combo_grupos').delete().eq('combo_id', comboId);
  try {
    await guardarGrupos(comboId, grupos);
  } catch (e) {
    await supabaseAdmin.from('combo_grupos').delete().eq('combo_id', comboId);
    await guardarGrupos(
      comboId,
      anterior.grupos.map((g) => ({
        nombre: g.nombre, cantidad: g.cantidad, es_cortesia: g.es_cortesia, opciones: g.opciones.map((o) => o.producto_id),
      })),
    ).catch(() => {});
    await supabaseAdmin.from('combos').update({ nombre: anterior.nombre, precio: anterior.precio, activo: anterior.activo }).eq('id', comboId);
    throw e;
  }
  return obtenerCombo(negocioId, comboId);
}

export async function cambiarEstadoCombo(negocioId, comboId, activo) {
  await obtenerCombo(negocioId, comboId);
  const { error } = await supabaseAdmin
    .from('combos').update({ activo, updated_at: new Date().toISOString() }).eq('id', comboId).eq('negocio_id', negocioId);
  if (error) throw new AppError('No se pudo cambiar el estado del combo.', 500, error.message);
  return obtenerCombo(negocioId, comboId);
}

// Elimina el combo del todo. Es seguro para el historial: los pedidos
// guardan los productos reales y el nombre del combo como texto, no una
// referencia al combo. (Para ocultarlo sin borrar se usa "desactivar".)
export async function eliminarCombo(negocioId, comboId) {
  await obtenerCombo(negocioId, comboId);
  const { error } = await supabaseAdmin.from('combos').delete().eq('id', comboId).eq('negocio_id', negocioId);
  if (error) throw new AppError('No se pudo eliminar el combo.', 500, error.message);
}
