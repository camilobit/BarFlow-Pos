import { useEffect, useState, useCallback, useMemo } from 'react';
import { Plus, Trash2, Pencil, Layers, Search, X, Copy, Eye, EyeOff } from 'lucide-react';
import toast from 'react-hot-toast';
import { combosApi, productosApi } from '../../services/endpoints.js';
import Modal from '../../components/common/Modal.jsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.jsx';
import EmptyState from '../../components/common/EmptyState.jsx';
import { SkeletonTabla } from '../../components/common/Skeleton.jsx';

const formatoCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

const espacioVacio = () => ({ clave: crypto.randomUUID(), nombre: '', cantidad: 1, es_cortesia: false, opciones: [] });

const FORM_VACIO = () => ({
  nombre: '',
  precio: '',
  activo: true,
  grupos: [{ ...espacioVacio(), nombre: 'Cervezas', cantidad: 6 }],
});

export default function AdminCombosPage() {
  const [combos, setCombos] = useState(null);
  const [productos, setProductos] = useState([]);
  const [categorias, setCategorias] = useState([]);
  const [modal, setModal] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(FORM_VACIO());
  const [guardando, setGuardando] = useState(false);
  const [aQuitar, setAQuitar] = useState(null);

  const cargar = useCallback(async () => {
    const [c, p, cats] = await Promise.all([
      combosApi.listar(true),
      productosApi.listar({ activos: true }),
      productosApi.categorias(),
    ]);
    setCombos(c);
    setProductos(p);
    setCategorias(cats);
  }, []);

  useEffect(() => { cargar().catch((e) => toast.error(e.message)); }, [cargar]);

  const porId = useMemo(() => Object.fromEntries(productos.map((p) => [p.id, p])), [productos]);

  function abrirNuevo() {
    setEditando(null);
    setForm(FORM_VACIO());
    setModal(true);
  }

  // Abre el formulario con los datos de un combo. `copia` = true crea uno
  // nuevo a partir de él (útil para variantes: Cubetazo 6, Cubetazo 12…).
  function abrirEditar(combo, copia = false) {
    setEditando(copia ? null : combo);
    const idsActivos = new Set(productos.map((p) => p.id));
    const sinDisponibles = combo.grupos.some((g) => g.opciones.some((o) => !idsActivos.has(o.producto_id)));
    if (sinDisponibles) toast('Algunos productos de este combo ya no están activos; se quitaron de las opciones.', { icon: 'ℹ️' });
    setForm({
      nombre: copia ? `${combo.nombre} (copia)` : combo.nombre,
      precio: combo.precio,
      activo: combo.activo !== false,
      grupos: combo.grupos.map((g) => ({
        clave: copia ? crypto.randomUUID() : g.id,
        nombre: g.nombre,
        cantidad: g.cantidad,
        es_cortesia: g.es_cortesia,
        opciones: g.opciones.map((o) => o.producto_id).filter((id) => idsActivos.has(id)),
      })),
    });
    setModal(true);
  }

  function cambiarGrupo(clave, cambios) {
    setForm((f) => ({ ...f, grupos: f.grupos.map((g) => (g.clave === clave ? { ...g, ...cambios } : g)) }));
  }

  function alternarOpcion(clave, productoId) {
    setForm((f) => ({
      ...f,
      grupos: f.grupos.map((g) => {
        if (g.clave !== clave) return g;
        const ya = g.opciones.includes(productoId);
        return { ...g, opciones: ya ? g.opciones.filter((x) => x !== productoId) : [...g.opciones, productoId] };
      }),
    }));
  }

  // Valor "suelto": cuánto costaría pagar cada cosa por separado (usando la
  // opción más cara de cada espacio, ya que el cliente puede elegir cualquiera).
  // La cortesía no suma: se regala.
  const sueltoMax = form.grupos
    .filter((g) => !g.es_cortesia)
    .reduce((sum, g) => {
      const precios = g.opciones.map((id) => Number(porId[id]?.precio || 0));
      return sum + (precios.length ? Math.max(...precios) * g.cantidad : 0);
    }, 0);
  const ahorro = sueltoMax - Number(form.precio || 0);

  async function guardar(e) {
    e.preventDefault();
    if (guardando) return;
    for (const g of form.grupos) {
      if (!g.nombre.trim()) return toast.error('Cada espacio necesita un nombre (ej. "Cervezas").');
      if (g.opciones.length === 0) return toast.error(`"${g.nombre}": elige al menos un producto permitido.`);
    }
    if (!form.grupos.some((g) => !g.es_cortesia)) return toast.error('El combo necesita al menos un espacio que no sea cortesía.');
    setGuardando(true);
    try {
      const payload = {
        nombre: form.nombre.trim(),
        precio: Number(form.precio),
        activo: form.activo,
        grupos: form.grupos.map((g) => ({
          nombre: g.nombre.trim(),
          cantidad: Number(g.cantidad),
          es_cortesia: g.es_cortesia,
          opciones: g.opciones,
        })),
      };
      if (editando) await combosApi.actualizar(editando.id, payload);
      else await combosApi.crear(payload);
      toast.success(editando ? 'Combo actualizado' : 'Combo creado');
      setModal(false);
      cargar();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setGuardando(false);
    }
  }

  async function eliminar() {
    try {
      await combosApi.eliminar(aQuitar.id);
      toast.success('Combo eliminado');
      setAQuitar(null);
      cargar();
    } catch (err) {
      toast.error(err.message);
      setAQuitar(null);
    }
  }

  async function alternarActivo(combo) {
    try {
      await combosApi.cambiarEstado(combo.id, combo.activo === false);
      toast.success(combo.activo === false ? 'Combo activado' : 'Combo desactivado');
      cargar();
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (!combos) return <SkeletonTabla filas={4} columnas={3} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-ink-900">Combos</h1>
          <p className="text-sm text-mist-500">Cubetazos, combos de botella y promociones donde el cliente elige los productos.</p>
        </div>
        <button onClick={abrirNuevo} className="btn-primary"><Plus size={16} /> Nuevo combo</button>
      </div>

      {combos.length === 0 ? (
        <EmptyState icono={Layers} titulo="Aún no hay combos" descripcion="Crea el primero, por ejemplo un Cubetazo de 6 cervezas." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {combos.map((c) => (
            <div key={c.id} className={`card p-4 ${c.activo === false ? 'opacity-60' : ''}`}>
              <div className="mb-2 flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-ink-900">{c.nombre}</p>
                  <p className="text-sm font-bold text-petrol-600">{formatoCOP.format(c.precio)}</p>
                </div>
                {c.activo === false && <span className="badge bg-mist-100 text-mist-500">Inactivo</span>}
              </div>
              <ul className="mb-3 space-y-0.5 text-xs text-mist-500">
                {c.grupos.map((g) => (
                  <li key={g.id}>
                    <strong className="text-ink-800">{g.cantidad} × {g.nombre}</strong>
                    {g.es_cortesia && <span className="font-semibold text-emerald-600"> (cortesía)</span>}
                    {' — '}{g.opciones.map((o) => o.producto?.nombre).filter(Boolean).join(', ')}
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => abrirEditar(c)} className="btn-secondary !px-3 !py-1.5 text-xs"><Pencil size={13} /> Editar</button>
                <button onClick={() => abrirEditar(c, true)} className="btn-secondary !px-3 !py-1.5 text-xs"><Copy size={13} /> Duplicar</button>
                <button onClick={() => alternarActivo(c)} className="btn-secondary !px-3 !py-1.5 text-xs">
                  {c.activo === false ? <><Eye size={13} /> Activar</> : <><EyeOff size={13} /> Ocultar</>}
                </button>
                <button onClick={() => setAQuitar(c)} className="btn-secondary !px-3 !py-1.5 text-xs text-red-600"><Trash2 size={13} /> Eliminar</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {modal && (
        <Modal title={editando ? 'Editar combo' : 'Nuevo combo'} onClose={() => setModal(false)} maxWidth="max-w-2xl">
          <form onSubmit={guardar} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-mist-500">Nombre del combo</label>
                <input required className="input" placeholder="Cubetazo" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-mist-500">Precio de venta</label>
                <input required type="number" min="0" inputMode="numeric" className="input" placeholder="27000" value={form.precio} onChange={(e) => setForm({ ...form, precio: e.target.value })} />
              </div>
            </div>

            <div className="space-y-3">
              {form.grupos.map((g, i) => (
                <EspacioEditor
                  key={g.clave}
                  indice={i + 1}
                  grupo={g}
                  productos={productos}
                  categorias={categorias}
                  puedeQuitar={form.grupos.length > 1}
                  onCambiar={(c) => cambiarGrupo(g.clave, c)}
                  onAlternar={(pid) => alternarOpcion(g.clave, pid)}
                  onQuitar={() => setForm((f) => ({ ...f, grupos: f.grupos.filter((x) => x.clave !== g.clave) }))}
                />
              ))}
              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, grupos: [...f.grupos, espacioVacio()] }))}
                className="btn-secondary w-full"
              >
                <Plus size={15} /> Agregar espacio (ej. una gaseosa de cortesía)
              </button>
            </div>

            <div className="rounded-xl bg-mist-50 p-3 text-sm">
              <p className="font-semibold text-ink-900">Así lo verá el cliente</p>
              <p className="text-mist-600">
                {form.nombre || 'Combo'} · {formatoCOP.format(Number(form.precio) || 0)}
              </p>
              {sueltoMax > 0 && Number(form.precio) > 0 && (
                <p className={`text-xs ${ahorro >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                  Por separado (con la opción más cara) costaría {formatoCOP.format(sueltoMax)}
                  {ahorro >= 0 ? ` · el cliente ahorra ${formatoCOP.format(ahorro)}` : ` · ojo: el combo sale más caro que por separado`}
                </p>
              )}
            </div>

            <label className="flex items-center gap-2 text-sm text-ink-800">
              <input type="checkbox" checked={form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} />
              Combo activo (visible al tomar pedidos)
            </label>

            <button type="submit" disabled={guardando} className="btn-primary w-full">
              {guardando ? 'Guardando…' : editando ? 'Guardar cambios' : 'Crear combo'}
            </button>
          </form>
        </Modal>
      )}

      {aQuitar && (
        <ConfirmDialog
          titulo="Eliminar combo"
          mensaje={`¿Eliminar "${aQuitar.nombre}" para siempre? Las ventas anteriores no se tocan. Si solo quieres dejar de ofrecerlo por un tiempo, usa "Ocultar".`}
          textoConfirmar="Eliminar"
          peligroso
          onConfirmar={eliminar}
          onCancelar={() => setAQuitar(null)}
        />
      )}
    </div>
  );
}

function EspacioEditor({ indice, grupo, productos, categorias, puedeQuitar, onCambiar, onAlternar, onQuitar }) {
  const [categoria, setCategoria] = useState('');
  const [texto, setTexto] = useState('');

  const visibles = productos.filter(
    (p) => (!categoria || p.categoria_id === categoria) && (!texto || p.nombre.toLowerCase().includes(texto.toLowerCase())),
  );
  const todasMarcadas = visibles.length > 0 && visibles.every((p) => grupo.opciones.includes(p.id));

  function marcarVisibles() {
    const ids = visibles.map((p) => p.id);
    onCambiar({
      opciones: todasMarcadas
        ? grupo.opciones.filter((id) => !ids.includes(id))
        : [...new Set([...grupo.opciones, ...ids])],
    });
  }

  return (
    <div className="rounded-xl border border-mist-200 p-3">
      <div className="mb-3 flex items-end gap-2">
        <div className="flex-1">
          <label className="mb-1 block text-xs font-semibold text-mist-500">Espacio {indice}</label>
          <input className="input" placeholder="Cervezas" value={grupo.nombre} onChange={(e) => onCambiar({ nombre: e.target.value })} />
        </div>
        <div className="w-20">
          <label className="mb-1 block text-xs font-semibold text-mist-500">Cantidad</label>
          <input type="number" min="1" max="50" className="input" value={grupo.cantidad} onChange={(e) => onCambiar({ cantidad: Math.max(1, Number(e.target.value) || 1) })} />
        </div>
        {puedeQuitar && (
          <button type="button" onClick={onQuitar} className="btn-icon text-red-500" aria-label="Quitar espacio"><X size={18} /></button>
        )}
      </div>

      <label className="mb-3 flex items-center gap-2 text-sm text-ink-800">
        <input type="checkbox" checked={grupo.es_cortesia} onChange={(e) => onCambiar({ es_cortesia: e.target.checked })} />
        Es cortesía (se entrega sin cobrar, pero descuenta inventario)
      </label>

      <p className="mb-1.5 text-xs font-semibold text-mist-500">Productos que se pueden elegir ({grupo.opciones.length})</p>
      <div className="mb-2 flex gap-2">
        <div className="relative flex-1">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-mist-400" />
          <input className="input !py-1.5 !pl-8 text-sm" placeholder="Buscar…" value={texto} onChange={(e) => setTexto(e.target.value)} />
        </div>
        <select className="input !w-40 !py-1.5 text-sm" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
          <option value="">Todas</option>
          {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      </div>
      <button type="button" onClick={marcarVisibles} className="mb-2 text-xs font-semibold text-petrol-600">
        {todasMarcadas ? 'Quitar todas las mostradas' : 'Elegir todas las mostradas'}
      </button>
      <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
        {visibles.map((p) => {
          const on = grupo.opciones.includes(p.id);
          return (
            <button
              type="button"
              key={p.id}
              onClick={() => onAlternar(p.id)}
              aria-pressed={on}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${on ? 'bg-petrol-600 text-white' : 'bg-mist-100 text-ink-800'}`}
            >
              {p.nombre}
            </button>
          );
        })}
        {visibles.length === 0 && <p className="text-xs text-mist-500">Nada con ese filtro.</p>}
      </div>
    </div>
  );
}
