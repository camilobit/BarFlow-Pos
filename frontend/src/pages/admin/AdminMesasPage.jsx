import { useEffect, useState, useCallback } from 'react';
import { Plus, Grid3x3, ListChecks, Pencil, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { mesasApi, negociosApi } from '../../services/endpoints.js';
import { useRealtimeTable } from '../../hooks/useRealtimeTable.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import Modal from '../../components/common/Modal.jsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.jsx';
import { SkeletonKpis, SkeletonCard } from '../../components/common/Skeleton.jsx';

const ESTILO_ESTADO = {
  libre: 'bg-mist-100 text-ink-800',
  ocupada: 'bg-petrol-100 text-petrol-700',
  reservada: 'bg-gold-200 text-gold-600',
  limpieza: 'bg-mist-200 text-mist-500',
};

export default function AdminMesasPage() {
  const { negocioConfig, recargarNegocioConfig } = useAuth();
  const [mesas, setMesas] = useState(null);
  const [modalAbierto, setModalAbierto] = useState(false);
  const [cambiandoModo, setCambiandoModo] = useState(false);
  const [form, setForm] = useState({ nombre: '', capacidad: 4, zona: 'Salón' });
  const [editando, setEditando] = useState(null); // mesa en edición, o null si es nueva
  const [varias, setVarias] = useState(false); // crear varias de una vez: Mesa 1..N
  const [serie, setSerie] = useState({ prefijo: 'Mesa', desde: 1, hasta: 10 });
  const [guardando, setGuardando] = useState(false);
  const [aEliminar, setAEliminar] = useState(null);

  const cargar = useCallback(async () => setMesas(await mesasApi.listar()), []);
  useEffect(() => { cargar(); }, [cargar]);
  useRealtimeTable({ table: 'mesas', onChange: cargar });

  function abrirNueva() {
    setEditando(null);
    setVarias(false);
    setForm({ nombre: '', capacidad: 4, zona: 'Salón' });
    setModalAbierto(true);
  }

  function abrirEditar(mesa) {
    setEditando(mesa);
    setVarias(false);
    setForm({ nombre: mesa.nombre, capacidad: mesa.capacidad, zona: mesa.zona || 'Salón' });
    setModalAbierto(true);
  }

  async function guardarMesa(e) {
    e.preventDefault();
    if (guardando) return;
    setGuardando(true);
    try {
      const capacidad = Number(form.capacidad) || 1;
      if (editando) {
        await mesasApi.actualizar(editando.id, { nombre: form.nombre, capacidad, zona: form.zona });
        toast.success('Mesa actualizada');
      } else if (varias) {
        const desde = Number(serie.desde);
        const hasta = Number(serie.hasta);
        if (!(hasta >= desde) || hasta - desde > 99) throw new Error('Rango inválido (máximo 100 mesas a la vez).');
        let creadas = 0;
        const omitidas = [];
        for (let n = desde; n <= hasta; n += 1) {
          try {
            await mesasApi.crear({ nombre: `${serie.prefijo.trim()} ${n}`, capacidad, zona: form.zona });
            creadas += 1;
          } catch {
            omitidas.push(n); // ya existía
          }
        }
        toast.success(`${creadas} mesa(s) creada(s)${omitidas.length ? ` · ya existían: ${omitidas.join(', ')}` : ''}`);
      } else {
        await mesasApi.crear({ nombre: form.nombre, capacidad, zona: form.zona });
        toast.success('Mesa creada');
      }
      setModalAbierto(false);
      cargar();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setGuardando(false);
    }
  }

  async function eliminarMesa() {
    try {
      await mesasApi.eliminar(aEliminar.id);
      toast.success('Mesa eliminada');
      setAEliminar(null);
      cargar();
    } catch (err) {
      toast.error(err.message);
      setAEliminar(null);
    }
  }

  async function cambiarEstado(mesa, estado) {
    try {
      await mesasApi.actualizar(mesa.id, { estado });
      cargar();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function cambiarModoMesas(modo) {
    if (negocioConfig?.modo_mesas === modo) return;
    setCambiandoModo(true);
    try {
      await negociosApi.actualizarMiConfiguracion({ modo_mesas: modo });
      await recargarNegocioConfig();
      toast.success(
        modo === 'fijo'
          ? 'Ahora los meseros ven el plano de mesas.'
          : 'Ahora los meseros ven "Crear pedido" en vez del plano de mesas.'
      );
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCambiandoModo(false);
    }
  }

  if (!mesas || !negocioConfig) return <div className="space-y-6"><SkeletonKpis cantidad={2} /><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">{Array.from({ length: 5 }).map((_, i) => <SkeletonCard key={i} />)}</div></div>;

  const modoFijo = negocioConfig.modo_mesas === 'fijo';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-ink-900">Mesas</h1>
          <p className="text-sm text-mist-500">Distribución y estado del salón</p>
        </div>
        <button onClick={abrirNueva} className="btn-primary"><Plus size={16} /> Nueva mesa</button>
      </div>

      {/* Selector de cómo trabajan los meseros: plano fijo vs. pedidos libres */}
      <div className="card p-5">
        <p className="mb-1 text-sm font-semibold text-ink-900">¿Cómo trabajan tus meseros?</p>
        <p className="mb-4 text-xs text-mist-500">
          Puedes cambiarlo cuando quieras — no se pierde ningún pedido ni información al cambiar.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            onClick={() => cambiarModoMesas('fijo')}
            disabled={cambiandoModo}
            className={`flex items-start gap-3 rounded-2xl border-2 p-4 text-left transition ${
              modoFijo ? 'border-petrol-600 bg-petrol-50' : 'border-mist-200 hover:border-mist-300'
            }`}
          >
            <Grid3x3 size={20} className={modoFijo ? 'text-petrol-600' : 'text-mist-400'} />
            <div>
              <p className="text-sm font-semibold text-ink-900">Plano de mesas fijo</p>
              <p className="text-xs text-mist-500">El mesero elige la mesa desde un mapa (ideal si las mesas no se mueven).</p>
            </div>
          </button>
          <button
            onClick={() => cambiarModoMesas('libre')}
            disabled={cambiandoModo}
            className={`flex items-start gap-3 rounded-2xl border-2 p-4 text-left transition ${
              !modoFijo ? 'border-petrol-600 bg-petrol-50' : 'border-mist-200 hover:border-mist-300'
            }`}
          >
            <ListChecks size={20} className={!modoFijo ? 'text-petrol-600' : 'text-mist-400'} />
            <div>
              <p className="text-sm font-semibold text-ink-900">Pedidos libres</p>
              <p className="text-xs text-mist-500">El mesero toca "Crear pedido" y escribe una referencia libre (ideal si las mesas se mueven mucho).</p>
            </div>
          </button>
        </div>
      </div>

      {(
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {mesas.map((mesa) => (
            <div key={mesa.id} className="card p-4">
              <div className="flex items-start justify-between gap-1">
                <p className="font-display text-base font-bold text-ink-900">{mesa.nombre}</p>
                <div className="-mr-1.5 -mt-1 flex">
                  <button onClick={() => abrirEditar(mesa)} className="btn-icon" aria-label={`Editar ${mesa.nombre}`}><Pencil size={15} /></button>
                  <button onClick={() => setAEliminar(mesa)} className="btn-icon text-red-500" aria-label={`Eliminar ${mesa.nombre}`}><Trash2 size={15} /></button>
                </div>
              </div>
              <p className="mb-2 text-xs text-mist-500">{mesa.zona} · {mesa.capacidad} pers.</p>
              <select
                value={mesa.estado}
                onChange={(e) => cambiarEstado(mesa, e.target.value)}
                className={`w-full rounded-lg border-0 px-2 py-1.5 text-xs font-semibold ${ESTILO_ESTADO[mesa.estado]}`}
              >
                <option value="libre">Libre</option>
                <option value="ocupada">Ocupada</option>
                <option value="reservada">Reservada</option>
                <option value="limpieza">En limpieza</option>
              </select>
            </div>
          ))}
          {mesas.length === 0 && (
            <p className="col-span-full py-6 text-center text-sm text-mist-500">
              Aún no has creado ninguna mesa — usa "Nueva mesa" arriba.
            </p>
          )}
        </div>
      )}

      {!modoFijo && (
        <div className="card p-4 text-center text-sm text-mist-500">
          Estás en modo "Pedidos libres" — tus meseros y el cajero no ven el plano de mesas, ven "Crear pedido".
          Las mesas de abajo quedan guardadas por si cambias a "Plano fijo".
        </div>
      )}

      {modalAbierto && (
        <Modal title={editando ? `Editar ${editando.nombre}` : 'Nueva mesa'} onClose={() => setModalAbierto(false)}>
          <form onSubmit={guardarMesa} className="space-y-3">
            {!editando && (
              <label className="flex items-center gap-2 text-sm text-ink-800">
                <input type="checkbox" checked={varias} onChange={(e) => setVarias(e.target.checked)} />
                Crear varias de una vez (Mesa 1, Mesa 2, Mesa 3…)
              </label>
            )}
            {varias && !editando ? (
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-3 sm:col-span-1">
                  <label className="mb-1.5 block text-xs font-semibold text-mist-500">Nombre base</label>
                  <input required className="input" value={serie.prefijo} onChange={(e) => setSerie({ ...serie, prefijo: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-mist-500">Desde</label>
                  <input type="number" min="1" className="input" value={serie.desde} onChange={(e) => setSerie({ ...serie, desde: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-mist-500">Hasta</label>
                  <input type="number" min="1" className="input" value={serie.hasta} onChange={(e) => setSerie({ ...serie, hasta: e.target.value })} />
                </div>
              </div>
            ) : (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-mist-500">Nombre</label>
                <input required className="input" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
              </div>
            )}
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-mist-500">Capacidad</label>
              <input type="number" min="1" className="input" value={form.capacidad} onChange={(e) => setForm({ ...form, capacidad: e.target.value })} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-mist-500">Zona</label>
              <input className="input" value={form.zona} onChange={(e) => setForm({ ...form, zona: e.target.value })} />
            </div>
            <button type="submit" disabled={guardando} className="btn-primary w-full">
              {guardando ? 'Guardando…' : editando ? 'Guardar cambios' : varias ? 'Crear mesas' : 'Crear mesa'}
            </button>
          </form>
        </Modal>
      )}

      {aEliminar && (
        <ConfirmDialog
          titulo="Eliminar mesa"
          mensaje={`¿Eliminar "${aEliminar.nombre}"? Los pedidos ya cobrados se conservan en los reportes, pero sin el nombre de la mesa. No se puede eliminar una mesa con cuenta abierta.`}
          textoConfirmar="Eliminar"
          peligroso
          onConfirmar={eliminarMesa}
          onCancelar={() => setAEliminar(null)}
        />
      )}
    </div>
  );
}
