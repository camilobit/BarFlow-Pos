import { z } from 'zod';

export const crearClienteSchema = z.object({
  nombre: z.string().min(1),
  apellido: z.string().optional(),
  celular: z.string().optional(),
  correo: z.string().email().optional().or(z.literal('')),
  fecha_cumpleanos: z.string().optional(),
  genero: z.string().optional(),
  preferencias: z.string().optional(),
  observaciones: z.string().optional(),
  cupo_credito: z.number().nonnegative().nullable().optional(),
});

export const abonoSchema = z.object({
  monto: z.number().positive(),
  metodo_pago: z.enum(['efectivo', 'tarjeta', 'transferencia']).default('efectivo'),
  barra_id: z.string().uuid().nullable().optional(),
  nota: z.string().max(300).optional(),
});
