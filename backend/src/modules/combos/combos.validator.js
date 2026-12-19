import { z } from 'zod';

const grupoSchema = z.object({
  nombre: z.string().min(1, 'Cada espacio necesita un nombre').max(60),
  cantidad: z.number().int().min(1).max(50),
  es_cortesia: z.boolean().default(false),
  opciones: z.array(z.string().uuid()).min(1, 'Cada espacio necesita al menos una opción'),
});

export const comboSchema = z.object({
  nombre: z.string().min(1, 'El combo necesita un nombre').max(80),
  precio: z.number().nonnegative(),
  activo: z.boolean().optional(),
  grupos: z.array(grupoSchema).min(1, 'El combo necesita al menos un espacio').max(12, 'Máximo 12 espacios por combo'),
}).refine((d) => d.grupos.some((g) => !g.es_cortesia), {
  message: 'El combo necesita al menos un espacio que no sea cortesía',
  path: ['grupos'],
});

export const estadoComboSchema = z.object({ activo: z.boolean() });
