import { asyncHandler } from '../../middlewares/errorHandler.middleware.js';
import { response } from '../../utils/response.utils.js';
import * as clientesService from './clientes.service.js';

export const listar = asyncHandler(async (req, res) => {
  const clientes = await clientesService.listarClientes(req.usuario.negocio_id, { busqueda: req.query.q });
  return response.success(res, clientes);
});

export const crear = asyncHandler(async (req, res) => {
  const esAdmin = ['admin_negocio', 'super_admin'].includes(req.usuario.rol);
  const datos = { ...req.body };
  if (!esAdmin) delete datos.cupo_credito; // el cupo lo define solo el administrador
  const cliente = await clientesService.crearCliente(req.usuario.negocio_id, datos);
  return response.created(res, cliente, 'Cliente creado');
});

export const actualizar = asyncHandler(async (req, res) => {
  // Solo el administrador define cuánto crédito se le permite a un cliente.
  if (req.body.cupo_credito !== undefined && !['admin_negocio', 'super_admin'].includes(req.usuario.rol)) {
    return res.status(403).json({ success: false, message: 'Solo el administrador puede cambiar el cupo de crédito.', data: null });
  }
  const cliente = await clientesService.actualizarCliente(req.usuario.negocio_id, req.params.id, req.body);
  return response.success(res, cliente, 'Cliente actualizado');
});

export const obtener = asyncHandler(async (req, res) => {
  const cliente = await clientesService.obtenerCliente(req.usuario.negocio_id, req.params.id);
  return response.success(res, cliente);
});

export const historial = asyncHandler(async (req, res) => {
  const historial = await clientesService.historialConsumoCliente(req.usuario.negocio_id, req.params.id);
  return response.success(res, historial);
});

export const ranking = asyncHandler(async (req, res) => {
  const ranking = await clientesService.rankingClientes(req.usuario.negocio_id);
  return response.success(res, ranking);
});

export const cumpleanos = asyncHandler(async (req, res) => {
  const cumpleanos = await clientesService.proximosCumpleanos(req.usuario.negocio_id);
  return response.success(res, cumpleanos);
});

export const detalleCredito = asyncHandler(async (req, res) => {
  const detalle = await clientesService.detalleCredito(req.usuario.negocio_id, req.params.id);
  return response.success(res, detalle);
});

export const registrarAbono = asyncHandler(async (req, res) => {
  const detalle = await clientesService.registrarAbono(req.usuario.negocio_id, req.usuario, req.params.id, req.body);
  return response.success(res, detalle, 'Abono registrado');
});
