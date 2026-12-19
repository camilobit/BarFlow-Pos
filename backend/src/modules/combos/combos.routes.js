import { Router } from 'express';
import { requireAuth, requireRole } from '../../middlewares/auth.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import * as ctrl from './combos.controller.js';
import { comboSchema, estadoComboSchema } from './combos.validator.js';

const router = Router();
router.use(requireAuth);

router.get('/', ctrl.listar);
router.post('/', requireRole('admin_negocio', 'super_admin'), validate(comboSchema), ctrl.crear);
router.put('/:id', requireRole('admin_negocio', 'super_admin'), validate(comboSchema), ctrl.actualizar);
router.patch('/:id/estado', requireRole('admin_negocio', 'super_admin'), validate(estadoComboSchema), ctrl.cambiarEstado);
router.delete('/:id', requireRole('admin_negocio', 'super_admin'), ctrl.eliminar);

export default router;
