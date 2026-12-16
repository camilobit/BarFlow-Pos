import { useEffect, useState, useCallback, Fragment } from 'react';
import { Plus, TriangleAlert, PackagePlus, ChevronDown, ChevronUp, Trash2, ArrowLeftRight } from 'lucide-react';
import toast from 'react-hot-toast';
import { productosApi, barrasApi, movimientosApi } from '../../services/endpoints.js';
import Modal from '../../components/common/Modal.jsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.jsx';
import { useConfirm } from '../../hooks/useConfirm.js';
import { SkeletonLista } from '../../components/common/Skeleton.jsx';

const FORM_VACIO = { nombre: '', unidad: 'unidad', costo_unitario: '', venderComoProducto: false, precio: '', categoria_id: '', barra_id: '' };
const FORM_ASIGNAR = { barra_id: '', cantidad: '', stock_minimo: '' };

export default function AdminInventarioPage() {
  const [insumos, setInsumos] = useState(null);
  const [barras, setBarras] = useState([]);
  const [categorias, setCategorias] = useState([]);
  const [expandido, setExpandido] = useState(null);
  const [modalAbierto, setModalAbierto] = useState(false);
  const [modalHistorial, setModalHistorial] = useState(false);
  const [historial, setHistorial] = useState(null);
  const [modalAsignar, setModalAsignar] = useState(null); // insumo seleccionado
  const [form, setForm] = useState(FORM_VACIO);
  const [formAsignar, setFormAsignar] = useState(FORM_ASIGNAR);
  const { confirmar, estaAbierto, opciones, onConfirmar, onCancelar } = useConfirm();

  const cargar = useCallback(async () => {
    const [ins, brs, cats] = await Promise.all([productosApi.insumos(), barrasApi.listar(), productosApi.categorias().catch(() => [])]);
    setCategorias(cats);
    setInsumos(ins);
    setBarras(brs);
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  async function abrirHistorial() {
    setModalHistorial(true);
    setHistorial(await movimientosApi.historial());
  }

  async function crearInsumo(e) {
    e.preventDefault();
    try {
      const { venderComoProducto, precio, categoria_id, barra_id, ...datosInsumo } = form;
      const payload = { ...datosInsumo, costo_unitario: Number(form.costo_unitario) || 0 };
      if (venderComoProducto) {
        if (!(Number(precio) >= 0) || precio === '') return toast.error('Indica el precio de venta del producto.');
        payload.producto = { precio: Number(precio), categoria_id: categoria_id || null, barra_id: barra_id || null };
      }
      await productosApi.crearInsumo(payload);
      toast.success(venderComoProducto
        ? 'Insumo y producto creados y enlazados. Ahora asígnale stock a cada barra.'
        : 'Insumo creado. Ahora asígnale stock a cada barra.');
      setModalAbierto(false);
      setForm(FORM_VACIO);
      cargar();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function eliminarInsumo(insumo) {
    const ok = await confirmar({
      titulo: 'Eliminar insumo',
      mensaje: `¿Eliminar "${insumo.nombre}"? Si está en uso en alguna receta, se desactivará en vez de borrarse, para no dañar esa receta.`,
      textoConfirmar: 'Eliminar',
      peligroso: true,
    });
    if (!ok) return;
    try {
      const resultado = await productosApi.eliminarInsumo(insumo.id);
      if (resultado.accion === 'desactivado') {
        toast.success(resultado.mensaje, { duration: 6000 });
      } else {
        toast.success('Insumo eliminado');
      }
      cargar();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function actualizarStock(e) {
    e.preventDefault();
    try {
      await productosApi.establecerStockBarra(modalAsignar.id, {
        barra_id: formAsignar.barra_id,
        cantidad: Number(formAsignar.cantidad),
        ...(formAsignar.stock_minimo !== '' && { stock_minimo: Number(formAsignar.stock_minimo) }),
      });
      toast.success('Cantidad actualizada');
      setModalAsignar(null);
      setFormAsignar(FORM_ASIGNAR);
      cargar();
    } catch (err) {
      toast.error(err.message);
    }
  }

  // Al elegir la barra, precarga la cantidad ACTUAL de esa barra para ese
  // insumo — así el admin edita el número directamente (lo que ve es lo
  // que hay), en vez de tener que calcular una diferencia a mano.
  function alElegirBarra(barraId) {
    const actual = (modalAsignar?.stock_por_barra || []).find((s) => s.barra_id === barraId);
    setFormAsignar({
      barra_id: barraId,
      cantidad: actual ? String(actual.stock) : '0',
      stock_minimo: actual ? String(actual.stock_minimo) : '',
    });
  }

  if (!insumos) return <SkeletonLista filas={4} />;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-ink-900">Inventario</h1>
          <p className="text-sm text-mist-500">Cada insumo se asigna con una cantidad específica a cada barra</p>
        </div>
        <div className="flex gap-2">
          <button onClick={abrirHistorial} className="btn-secondary"><ArrowLeftRight size={16} /> Historial de traslados</button>
          <button onClick={() => setModalAbierto(true)} className="btn-primary"><Plus size={16} /> Nuevo insumo</button>
        </div>
      </div>

      {/* Escritorio: tabla expandible */}
      <div className="card hidden overflow-hidden md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-mist-200 text-left text-xs uppercase tracking-wide text-mist-400">
              <th className="px-4 py-3">Insumo</th>
              <th className="px-4 py-3">Stock total</th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {insumos.map((i) => {
              const stockTotal = (i.stock_por_barra || []).reduce((sum, s) => sum + Number(s.stock), 0);
              const hayAlerta = (i.stock_por_barra || []).some((s) => Number(s.stock) <= Number(s.stock_minimo));
              const abierto = expandido === i.id;
              return (
                <Fragment key={i.id}>
                  <tr className={`border-b border-mist-100 last:border-0 ${!i.activo && 'opacity-50'}`}>
                    <td className="px-4 py-3 font-medium text-ink-900">
                      {i.nombre}
                      {!i.activo && <span className="badge ml-2 bg-mist-100 text-mist-500">Inactivo</span>}
                    </td>
                    <td className="px-4 py-3">
                      <span className={hayAlerta ? 'flex items-center gap-1 font-semibold text-red-500' : 'text-ink-800'}>
                        {hayAlerta && <TriangleAlert size={14} />}
                        {stockTotal} {i.unidad}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => { setModalAsignar(i); setFormAsignar(FORM_ASIGNAR); }}
                          className="btn-secondary !px-2.5 !py-1 text-xs"
                        >
                          <PackagePlus size={13} /> Cantidad
                        </button>
                        <button onClick={() => setExpandido(abierto ? null : i.id)} className="rounded-lg p-1.5 text-mist-400 hover:bg-mist-100">
                          {abierto ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </button>
                        <button onClick={() => eliminarInsumo(i)} className="btn-icon-danger" aria-label={`Eliminar ${i.nombre}`}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                  {abierto && (
                    <tr className="bg-mist-50">
                      <td colSpan={3} className="px-4 py-3">
                        {(i.stock_por_barra || []).length === 0 ? (
                          <p className="text-xs text-mist-500">Todavía no se ha asignado stock a ninguna barra.</p>
                        ) : (
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {i.stock_por_barra.map((s) => (
                              <div key={s.id} className="rounded-xl bg-white px-3 py-2 shadow-soft">
                                <p className="text-xs font-semibold text-mist-500">{s.barra?.nombre}</p>
                                <p className={`text-sm font-bold ${Number(s.stock) <= Number(s.stock_minimo) ? 'text-red-500' : 'text-ink-900'}`}>
                                  {s.stock} {i.unidad}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {insumos.length === 0 && (
              <tr>
                <td colSpan={3} className="px-4 py-6 text-center text-sm text-mist-500">Todavía no has creado ningún insumo.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Móvil: tarjetas — pensadas para tocar "Asignar" rápido desde el celular */}
      <div className="space-y-2.5 md:hidden">
        {insumos.map((i) => {
          const stockTotal = (i.stock_por_barra || []).reduce((sum, s) => sum + Number(s.stock), 0);
          const hayAlerta = (i.stock_por_barra || []).some((s) => Number(s.stock) <= Number(s.stock_minimo));
          const abierto = expandido === i.id;
          return (
            <div key={i.id} className={`card p-4 ${!i.activo && 'opacity-60'}`}>
              <div className="mb-2 flex items-start justify-between gap-2">
                <p className="font-semibold text-ink-900">
                  {i.nombre}
                  {!i.activo && <span className="badge ml-2 bg-mist-100 text-mist-500">Inactivo</span>}
                </p>
                <span className={`shrink-0 text-sm font-bold ${hayAlerta ? 'flex items-center gap-1 text-red-500' : 'text-ink-800'}`}>
                  {hayAlerta && <TriangleAlert size={14} />}
                  {stockTotal} {i.unidad}
                </span>
              </div>

              {(i.stock_por_barra || []).length > 0 && (
                <button onClick={() => setExpandido(abierto ? null : i.id)} className="mb-2 flex items-center gap-1 text-xs font-semibold text-petrol-600">
                  {abierto ? 'Ocultar por barra' : 'Ver por barra'} {abierto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
              )}
              {abierto && (
                <div className="mb-3 grid grid-cols-2 gap-2">
                  {i.stock_por_barra.map((s) => (
                    <div key={s.id} className="rounded-xl bg-mist-50 px-3 py-2">
                      <p className="text-xs font-semibold text-mist-500">{s.barra?.nombre}</p>
                      <p className={`text-sm font-bold ${Number(s.stock) <= Number(s.stock_minimo) ? 'text-red-500' : 'text-ink-900'}`}>
                        {s.stock} {i.unidad}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-2">
                <button
                  onClick={() => { setModalAsignar(i); setFormAsignar(FORM_ASIGNAR); }}
                  className="btn-primary flex-1 !py-2 text-sm"
                >
                  <PackagePlus size={15} /> Actualizar cantidad
                </button>
                <button onClick={() => eliminarInsumo(i)} className="btn-icon-danger border border-mist-200" aria-label={`Eliminar ${i.nombre}`}>
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          );
        })}
        {insumos.length === 0 && <p className="py-8 text-center text-sm text-mist-500">Todavía no has creado ningún insumo.</p>}
      </div>

      {modalAbierto && (
        <Modal title="Nuevo insumo" onClose={() => setModalAbierto(false)}>
          <form onSubmit={crearInsumo} className="space-y-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-mist-500">Nombre</label>
              <input required className="input" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-mist-500">Unidad</label>
              <select className="input" value={form.unidad} onChange={(e) => setForm({ ...form, unidad: e.target.value })}>
                <option value="unidad">unidad</option>
                <option value="ml">ml</option>
                <option value="l">l</option>
                <option value="g">g</option>
                <option value="kg">kg</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-mist-500">Costo unitario</label>
              <input type="number" min="0" className="input" value={form.costo_unitario} onChange={(e) => setForm({ ...form, costo_unitario: e.target.value })} />
              <p className="mt-1 text-xs text-mist-500">Se usa para calcular el costo automático de los productos que lo lleven en su receta.</p>
            </div>
            <label className="flex items-start gap-2.5 rounded-xl bg-mist-50 p-3">
              <input
                type="checkbox" className="mt-0.5 h-4 w-4 rounded border-mist-300"
                checked={form.venderComoProducto}
                onChange={(e) => setForm({ ...form, venderComoProducto: e.target.checked })}
              />
              <span className="text-xs text-ink-800">
                <span className="font-semibold text-ink-900">También venderlo como producto</span>
                <br />
                Crea en Productos un producto con este mismo nombre, enlazado a este inventario (1 venta = 1 unidad).
              </span>
            </label>
            {form.venderComoProducto && (
              <div className="space-y-3 rounded-xl border border-mist-200 p-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-mist-500">Precio de venta</label>
                  <input type="number" min="0" required className="input" value={form.precio} onChange={(e) => setForm({ ...form, precio: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-mist-500">Categoría</label>
                    <select className="input" value={form.categoria_id} onChange={(e) => setForm({ ...form, categoria_id: e.target.value })}>
                      <option value="">Sin categoría</option>
                      {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-mist-500">Barra</label>
                    <select className="input" value={form.barra_id} onChange={(e) => setForm({ ...form, barra_id: e.target.value })}>
                      <option value="">Sin barra</option>
                      {barras.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
                    </select>
                  </div>
                </div>
              </div>
            )}
            <p className="text-xs text-mist-500">Después de crearlo, toca "Cantidad" para poner cuántas unidades tiene cada barra.</p>
            <button type="submit" className="btn-primary w-full">Crear insumo</button>
          </form>
        </Modal>
      )}

      {modalAsignar && (
        <Modal title={`Cantidad de "${modalAsignar.nombre}"`} onClose={() => setModalAsignar(null)}>
          <form onSubmit={actualizarStock} className="space-y-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-mist-500">Barra</label>
              <select required className="input" value={formAsignar.barra_id} onChange={(e) => alElegirBarra(e.target.value)}>
                <option value="">Selecciona una barra</option>
                {barras.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-mist-500">Cantidad en esta barra ahora mismo</label>
              <input
                required
                type="number"
                min="0"
                className="input"
                value={formAsignar.cantidad}
                onChange={(e) => setFormAsignar({ ...formAsignar, cantidad: e.target.value })}
                disabled={!formAsignar.barra_id}
              />
              <p className="mt-1 text-xs text-mist-500">
                Escribe el número real que hay — no se suma a lo anterior, esto reemplaza la cantidad guardada.
              </p>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-mist-500">Stock mínimo de alerta (opcional)</label>
              <input type="number" min="0" className="input" value={formAsignar.stock_minimo} onChange={(e) => setFormAsignar({ ...formAsignar, stock_minimo: e.target.value })} />
            </div>
            <button type="submit" className="btn-primary w-full" disabled={!formAsignar.barra_id}>Guardar cantidad</button>
          </form>
        </Modal>
      )}

      {modalHistorial && (
        <Modal title="Historial de traslados entre barras" onClose={() => setModalHistorial(false)} maxWidth="max-w-2xl">
          {!historial ? (
            <p className="py-6 text-center text-sm text-mist-500">Cargando…</p>
          ) : historial.length === 0 ? (
            <p className="py-6 text-center text-sm text-mist-500">Todavía no se ha hecho ningún traslado entre barras.</p>
          ) : (
            <div className="max-h-[60vh] space-y-2 overflow-y-auto">
              {historial.map((mov) => (
                <div key={mov.id} className="rounded-xl border border-mist-200 p-3">
                  <div className="mb-1 flex items-center justify-between">
                    <p className="text-sm font-semibold text-ink-900">
                      {mov.barra_origen?.nombre} → {mov.barra_destino?.nombre}
                    </p>
                    <span className={`badge ${mov.estado === 'aceptado' ? 'bg-petrol-100 text-petrol-700' : mov.estado === 'rechazado' ? 'bg-red-100 text-red-600' : 'bg-gold-200 text-gold-600'}`}>
                      {mov.estado}
                    </span>
                  </div>
                  <p className="text-xs text-mist-600">{mov.cantidad} {mov.insumo?.unidad} de {mov.insumo?.nombre}</p>
                  <p className="mt-1 text-xs text-mist-400">
                    Enviado por {mov.solicitante?.nombre} el {new Date(mov.created_at).toLocaleString('es-CO')}
                    {mov.resolutor && ` · ${mov.estado === 'aceptado' ? 'Aceptado' : 'Rechazado'} por ${mov.resolutor.nombre}`}
                  </p>
                  {mov.nota && <p className="mt-1 text-xs italic text-mist-500">"{mov.nota}"</p>}
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}

      {estaAbierto && <ConfirmDialog {...opciones} onConfirmar={onConfirmar} onCancelar={onCancelar} />}
    </div>
  );
}
