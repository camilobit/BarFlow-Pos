import { useMemo, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import Modal from '../common/Modal.jsx';

const formatoCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

const total = (obj) => Object.values(obj).reduce((a, b) => a + b, 0);

/**
 * Armar un combo (cubetazo, combo botella…). Cada espacio del combo tiene una
 * cantidad exacta y una lista de opciones autorizadas por el administrador.
 *  - Espacio de 1 unidad: se elige con botones (una sola opción).
 *  - Espacio de varias: contadores +/− con barra de avance (ej. 4/6).
 * Si el espacio es una cortesía de 1 unidad, se sugiere sola según la botella
 * elegida (producto.cortesia_producto_id).
 */
export default function ComboModal({ combo, productos = [], onConfirm, onClose }) {
  const [sel, setSel] = useState(() => Object.fromEntries(combo.grupos.map((g) => [g.id, {}])));
  const porId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);

  const opcionesDe = (g) => g.opciones.map((o) => o.producto).filter((p) => p && p.activo !== false);
  const completo = combo.grupos.every((g) => total(sel[g.id]) === g.cantidad);

  function sugerirCortesias(nuevoSel, productoElegido) {
    const cortesiaId = porId.get(productoElegido)?.cortesia_producto_id;
    if (!cortesiaId) return nuevoSel;
    const resultado = { ...nuevoSel };
    for (const g of combo.grupos) {
      if (g.es_cortesia && g.cantidad === 1 && g.opciones.some((o) => o.producto_id === cortesiaId)) {
        resultado[g.id] = { [cortesiaId]: 1 };
      }
    }
    return resultado;
  }

  function elegirUnico(g, productoId) {
    setSel((prev) => sugerirCortesias({ ...prev, [g.id]: { [productoId]: 1 } }, productoId));
  }

  function cambiar(g, productoId, delta) {
    setSel((prev) => {
      const actual = { ...prev[g.id] };
      const nueva = (actual[productoId] || 0) + delta;
      if (nueva < 0) return prev;
      if (delta > 0 && total(actual) >= g.cantidad) return prev;
      if (nueva === 0) delete actual[productoId];
      else actual[productoId] = nueva;
      return { ...prev, [g.id]: actual };
    });
  }

  function confirmar() {
    const selecciones = [];
    for (const g of combo.grupos) {
      for (const [producto_id, cantidad] of Object.entries(sel[g.id])) selecciones.push({ grupo_id: g.id, producto_id, cantidad });
    }
    onConfirm({ combo_id: combo.id, selecciones });
  }

  return (
    <Modal title={`${combo.nombre} · ${formatoCOP.format(combo.precio)}`} onClose={onClose}>
      <div className="space-y-5">
        {combo.grupos.map((g, idx) => {
          const opciones = opcionesDe(g);
          const elegidos = total(sel[g.id]);
          return (
            <div key={g.id}>
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-petrol-600">
                {idx + 1} · {g.es_cortesia ? `${g.nombre} (cortesía, sin costo)` : `Elige ${g.cantidad > 1 ? `las ${g.cantidad}` : 'la'} ${g.nombre.toLowerCase()}`}
              </p>

              {g.cantidad === 1 ? (
                <div className="flex flex-wrap gap-2">
                  {opciones.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => elegirUnico(g, p.id)}
                      className={`rounded-full border-2 px-3.5 py-2 text-sm font-semibold transition ${
                        sel[g.id][p.id] ? 'border-petrol-600 bg-petrol-50 text-petrol-700' : 'border-mist-200 bg-white text-ink-800'
                      }`}
                    >
                      {p.nombre}
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <div className="divide-y divide-mist-100">
                    {opciones.map((p) => (
                      <div key={p.id} className="flex items-center justify-between py-2">
                        <span className="text-sm font-semibold text-ink-900">{p.nombre}</span>
                        <div className="flex items-center gap-3">
                          <button type="button" onClick={() => cambiar(g, p.id, -1)} aria-label={`Quitar ${p.nombre}`} className="flex h-9 w-9 items-center justify-center rounded-full border border-mist-200 bg-white">
                            <Minus size={15} />
                          </button>
                          <span className="w-5 text-center font-display text-lg font-bold">{sel[g.id][p.id] || 0}</span>
                          <button type="button" onClick={() => cambiar(g, p.id, 1)} aria-label={`Agregar ${p.nombre}`} className="flex h-9 w-9 items-center justify-center rounded-full border border-mist-200 bg-white">
                            <Plus size={15} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-mist-100">
                    <div className={`h-full transition-all ${elegidos === g.cantidad ? 'bg-emerald-500' : 'bg-petrol-600'}`} style={{ width: `${(elegidos / g.cantidad) * 100}%` }} />
                  </div>
                  <div className="mt-1 flex justify-between text-xs text-mist-500">
                    <span>Solo opciones autorizadas para este combo</span>
                    <span className="font-bold text-ink-900">{elegidos}/{g.cantidad}</span>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-6 flex gap-2">
        <button type="button" onClick={onClose} className="btn-secondary">Cancelar</button>
        <button type="button" onClick={confirmar} disabled={!completo} className="btn-lg btn-primary flex-1">
          Agregar al pedido
        </button>
      </div>
    </Modal>
  );
}
