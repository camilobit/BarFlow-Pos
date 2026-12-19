import { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, UserPlus, ChevronRight } from 'lucide-react';
import toast from 'react-hot-toast';
import { clientesApi } from '../../services/endpoints.js';
import CreditoClienteModal from '../common/CreditoClienteModal.jsx';
import Modal from '../common/Modal.jsx';
import EmptyState from '../common/EmptyState.jsx';

const formatoCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const FORM_VACIO = { nombre: '', apellido: '', celular: '', correo: '' };

// Directorio de clientes del cajero: todos los clientes, con cuánto deben y
// cuánto han consumido. Desde aquí puede crear un cliente nuevo, abrir su
// ficha (deuda, historial, abonos) o iniciar un pedido a su nombre.
export default function CarteraCajero({ barraId }) {
  const navigate = useNavigate();
  const [clientes, setClientes] = useState(null);
  const [busqueda, setBusqueda] = useState('');
  const [soloDeuda, setSoloDeuda] = useState(false);
  const [abierto, setAbierto] = useState(null);
  const [modalNuevo, setModalNuevo] = useState(false);
  const [form, setForm] = useState(FORM_VACIO);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    setClientes(await clientesApi.listar());
  }, []);
  useEffect(() => { cargar().catch((e) => { toast.error(e.message); setClientes([]); }); }, [cargar]);

  const lista = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return (clientes || [])
      .filter((c) => !soloDeuda || Number(c.saldo_credito) > 0)
      .filter((c) => !q || `${c.nombre} ${c.apellido || ''} ${c.celular || ''} ${c.correo || ''}`.toLowerCase().includes(q))
      .sort((a, b) => Number(b.saldo_credito || 0) - Number(a.saldo_credito || 0) || a.nombre.localeCompare(b.nombre));
  }, [clientes, busqueda, soloDeuda]);

  const deuda = (clientes || []).reduce((s, c) => s + Number(c.saldo_credito || 0), 0);
  const conDeuda = (clientes || []).filter((c) => Number(c.saldo_credito) > 0).length;

  async function crear(e) {
    e.preventDefault();
    if (guardando) return;
    setGuardando(true);
    try {
      const creado = await clientesApi.crear({
        nombre: form.nombre.trim(),
        apellido: form.apellido.trim() || undefined,
        celular: form.celular.trim() || undefined,
        correo: form.correo.trim() || undefined,
      });
      toast.success('Cliente creado');
      setModalNuevo(false);
      setForm(FORM_VACIO);
      await cargar();
      setAbierto(creado.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setGuardando(false);
    }
  }

  function crearPedidoPara(cliente) {
    navigate('/mesero/pedido/nuevo', { state: { barraId, cliente: { id: cliente.id, nombre: cliente.nombre, apellido: cliente.apellido } } });
  }

  if (!clientes) return <p className="py-10 text-center text-sm text-mist-500">Cargando clientes…</p>;

  const clienteAbierto = clientes.find((c) => c.id === abierto);

  return (
    <div className="max-w-2xl space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-ink-800 bg-ink-900 p-4">
          <p className="text-xs text-mist-500">Por cobrar (cartera)</p>
          <p className="font-display text-2xl font-bold text-gold-300">{formatoCOP.format(deuda)}</p>
          <p className="text-xs text-mist-500">{conDeuda} cliente(s) con saldo</p>
        </div>
        <button
          onClick={() => setModalNuevo(true)}
          className="flex flex-col items-start justify-center gap-1 rounded-2xl border border-dashed border-gold-500 bg-ink-900 p-4 text-left text-gold-300 active:scale-[0.98]"
        >
          <UserPlus size={20} />
          <span className="text-sm font-bold">Nuevo cliente</span>
          <span className="text-xs text-mist-500">{clientes.length} registrados</span>
        </button>
      </div>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist-500" />
          <input className="input !pl-9" placeholder="Buscar por nombre, celular o correo…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </div>
        <button
          onClick={() => setSoloDeuda((v) => !v)}
          aria-pressed={soloDeuda}
          className={`shrink-0 rounded-xl px-3 text-xs font-semibold ${soloDeuda ? 'bg-red-500/20 text-red-300' : 'bg-ink-800 text-mist-400'}`}
        >
          Con deuda
        </button>
      </div>

      {lista.length === 0 ? (
        <EmptyState
          icono={UserPlus}
          titulo={clientes.length === 0 ? 'Aún no hay clientes' : 'Ningún cliente coincide'}
          descripcion={clientes.length === 0 ? 'Crea el primero con "Nuevo cliente".' : undefined}
          oscuro
        />
      ) : (
        lista.map((c) => (
          <button
            key={c.id}
            onClick={() => setAbierto(c.id)}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-ink-800 bg-ink-900 px-4 py-3 text-left active:scale-[0.99]"
          >
            <span className="min-w-0">
              <span className="block truncate font-semibold text-white">{c.nombre} {c.apellido}</span>
              <span className="block truncate text-xs text-mist-500">
                {c.celular || 'Sin celular'} · {c.visitas || 0} visita(s) · ha consumido {formatoCOP.format(c.consumo_total || 0)}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {Number(c.saldo_credito) > 0 ? (
                <span className="text-right">
                  <span className="block text-[10px] uppercase text-mist-500">Debe</span>
                  <span className="font-display font-bold text-red-400">{formatoCOP.format(c.saldo_credito)}</span>
                </span>
              ) : (
                <span className="text-xs text-emerald-400">Al día</span>
              )}
              <ChevronRight size={16} className="text-mist-500" />
            </span>
          </button>
        ))
      )}

      {abierto && clienteAbierto && (
        <CreditoClienteModal
          clienteId={abierto}
          barraId={barraId}
          resumen={clienteAbierto}
          onCrearPedido={() => crearPedidoPara(clienteAbierto)}
          onClose={() => setAbierto(null)}
          onCambio={cargar}
        />
      )}

      {modalNuevo && (
        <Modal title="Nuevo cliente" onClose={() => setModalNuevo(false)}>
          <form onSubmit={crear} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-mist-500">Nombre</label>
                <input required autoFocus className="input" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-mist-500">Apellido</label>
                <input className="input" value={form.apellido} onChange={(e) => setForm({ ...form, apellido: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-mist-500">Celular</label>
              <input className="input" inputMode="tel" value={form.celular} onChange={(e) => setForm({ ...form, celular: e.target.value })} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-mist-500">Correo (opcional)</label>
              <input type="email" className="input" value={form.correo} onChange={(e) => setForm({ ...form, correo: e.target.value })} />
            </div>
            <button type="submit" disabled={guardando} className="btn-primary w-full">{guardando ? 'Creando…' : 'Crear cliente'}</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
