import { asyncHandler } from '../../middlewares/errorHandler.middleware.js';
import { response } from '../../utils/response.utils.js';
import * as mesasService from './mesas.service.js';

export const listar = asyncHandler(async (req, res) => {
  const mesas = await mesasService.listarMesas(req.usuario.negocio_id);
  return response.success(res, mesas);
});

export const crear = asyncHandler(async (req, res) => {
  const mesa = await mesasService.crearMesa(req.usuario.negocio_id, req.body);
  return response.created(res, mesa, 'Mesa creada');
});

export const actualizar = asyncHandler(async (req, res) => {
  // Mesero y cajero solo pueden cambiar el ESTADO (ej. liberar una mesa en
  // limpieza); renombrar, mover o cambiar capacidad es del administrador.
  const esAdmin = ['admin_negocio', 'super_admin'].includes(req.usuario.rol);
  const cambios = esAdmin ? req.body : (req.body.estado ? { estado: req.body.estado } : {});
  if (!esAdmin && !cambios.estado) {
    return response.error(res, 'Solo el administrador puede editar los datos de la mesa.', 403);
  }
  const mesa = await mesasService.actualizarMesa(req.usuario.negocio_id, req.params.id, cambios);
  return response.success(res, mesa, 'Mesa actualizada');
});

export const eliminar = asyncHandler(async (req, res) => {
  await mesasService.eliminarMesa(req.usuario.negocio_id, req.params.id);
  return response.noContent(res);
});
