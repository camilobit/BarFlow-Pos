import { Router } from 'express';
import { requireAuth, requireRole } from '../../middlewares/auth.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import * as ctrl from './clientes.controller.js';
import { crearClienteSchema, abonoSchema } from './clientes.validator.js';

const router = Router();
router.use(requireAuth);

router.get('/', ctrl.listar);
router.get('/ranking', ctrl.ranking);
router.get('/cumpleanos', ctrl.cumpleanos);
router.get('/:id', ctrl.obtener);
router.get('/:id/credito', requireRole('barra', 'admin_negocio', 'super_admin'), ctrl.detalleCredito);
router.post('/:id/abonos', requireRole('barra', 'admin_negocio', 'super_admin'), validate(abonoSchema), ctrl.registrarAbono);
router.get('/:id/historial', ctrl.historial);
router.post('/', validate(crearClienteSchema), ctrl.crear);
router.patch('/:id', ctrl.actualizar);

export default router;
