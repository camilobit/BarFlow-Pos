import { asyncHandler } from '../../middlewares/errorHandler.middleware.js';
import { response } from '../../utils/response.utils.js';
import * as combosService from './combos.service.js';

export const listar = asyncHandler(async (req, res) => {
  // El admin ve también los desactivados; el resto (meseros, barra) solo los activos.
  const esAdmin = ['admin_negocio', 'super_admin'].includes(req.usuario.rol);
  const soloActivos = !(esAdmin && req.query.todos === 'true');
  const combos = await combosService.listarCombos(req.usuario.negocio_id, { soloActivos });
  return response.success(res, combos);
});

export const crear = asyncHandler(async (req, res) => {
  const combo = await combosService.crearCombo(req.usuario.negocio_id, req.body);
  return response.created(res, combo, 'Combo creado');
});

export const actualizar = asyncHandler(async (req, res) => {
  const combo = await combosService.actualizarCombo(req.usuario.negocio_id, req.params.id, req.body);
  return response.success(res, combo, 'Combo actualizado');
});

export const cambiarEstado = asyncHandler(async (req, res) => {
  const combo = await combosService.cambiarEstadoCombo(req.usuario.negocio_id, req.params.id, req.body.activo);
  return response.success(res, combo, req.body.activo ? 'Combo activado' : 'Combo desactivado');
});

export const eliminar = asyncHandler(async (req, res) => {
  await combosService.eliminarCombo(req.usuario.negocio_id, req.params.id);
  return response.success(res, null, 'Combo eliminado');
});
