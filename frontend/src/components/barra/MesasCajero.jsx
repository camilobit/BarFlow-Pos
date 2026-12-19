import { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, Clock } from 'lucide-react';
import toast from 'react-hot-toast';
import { mesasApi, pedidosApi } from '../../services/endpoints.js';
import { useRealtimeTable } from '../../hooks/useRealtimeTable.js';
import EmptyState from '../common/EmptyState.jsx';

const formatoCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

const ESTILO = {
  libre: 'border-ink-700 bg-ink-900 text-mist-300',
  ocupada: 'border-petrol-500 bg-petrol-700/40 text-white',
  reservada: 'border-gold-500 bg-gold-500/15 text-gold-200',
  limpieza: 'border-ink-700 bg-ink-800 text-mist-500',
};
const ETIQUETA = { libre: 'Libre', ocupada: 'Ocupada', reservada: 'Reservada', limpieza: 'Limpieza' };

function hace(iso) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

// Panel de mesas del cajero: cada mesa con su estado y lo que lleva
// consumido (cuenta abierta). Tocar una mesa abre su cuenta para agregar
// productos o cobrar — es la misma pantalla que usa el mesero.
export default function MesasCajero() {
  const navigate = useNavigate();
  const [mesas, setMesas] = useState(null);
  const [pedidos, setPedidos] = useState([]);

  const cargar = useCallback(async () => {
    const [m, p] = await Promise.all([
      mesasApi.listar(),
      pedidosApi.listar({ estado: 'pendiente,preparando,listo,entregado' }),
    ]);
    setMesas(m);
    setPedidos(p.filter((x) => x.mesa_id));
  }, []);

  useEffect(() => { cargar().catch(() => setMesas([])); }, [cargar]);
  useRealtimeTable({ table: 'mesas', onChange: cargar });
  useRealtimeTable({ table: 'pedidos', onChange: cargar });
  useRealtimeTable({ table: 'pedido_items', onChange: cargar });

  const porMesa = useMemo(() => {
    const mapa = new Map();
    pedidos.forEach((p) => mapa.set(p.mesa_id, p));
    return mapa;
  }, [pedidos]);

  async function tocarMesa(mesa) {
    // Una mesa en limpieza se libera con un toque (igual que en la vista del mesero).
    if (mesa.estado === 'limpieza') {
      try {
        await mesasApi.actualizar(mesa.id, { estado: 'libre' });
        cargar();
      } catch (err) {
        toast.error(err.message);
      }
      return;
    }
    navigate(`/barra/mesa/${mesa.id}`);
  }

  if (!mesas) return <p className="py-10 text-center text-sm text-mist-500">Cargando mesas…</p>;
  if (mesas.length === 0) {
    return <EmptyState icono={Users} titulo="Todavía no hay mesas creadas" descripcion="El administrador las crea desde el panel de Mesas." oscuro />;
  }

  const zonas = [...new Set(mesas.map((m) => m.zona))];
  const ocupadas = mesas.filter((m) => m.estado === 'ocupada').length;
  const enCuenta = pedidos.reduce((s, p) => s + Number(p.subtotal || 0), 0);

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-3 text-sm text-mist-400">
        <span><strong className="text-white">{ocupadas}</strong> de {mesas.length} mesas ocupadas</span>
        <span>· En cuentas abiertas: <strong className="text-gold-300">{formatoCOP.format(enCuenta)}</strong></span>
      </div>
      {zonas.map((zona) => (
        <section key={zona} className="mb-6">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-mist-500">{zona}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {mesas.filter((m) => m.zona === zona).map((mesa) => {
              const pedido = porMesa.get(mesa.id);
              return (
                <button
                  key={mesa.id}
                  onClick={() => tocarMesa(mesa)}
                  aria-label={`${mesa.nombre}, ${ETIQUETA[mesa.estado]}${pedido ? `, lleva ${formatoCOP.format(pedido.subtotal)}` : ''}`}
                  className={`flex min-h-[104px] flex-col items-start gap-1 rounded-2xl border-2 p-3.5 text-left transition active:scale-[0.97] ${ESTILO[mesa.estado] || ESTILO.libre}`}
                >
                  <span className="flex w-full items-center justify-between">
                    <span className="font-display text-base font-bold">{mesa.nombre}</span>
                    <span className="flex items-center gap-1 text-[11px] opacity-70"><Users size={11} /> {mesa.capacidad}</span>
                  </span>
                  <span className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{mesa.estado === 'limpieza' ? 'Toca para liberar' : ETIQUETA[mesa.estado]}</span>
                  {pedido && (
                    <>
                      <span className="mt-auto font-display text-lg font-bold">{formatoCOP.format(pedido.subtotal)}</span>
                      <span className="flex items-center gap-1 text-[11px] opacity-70">
                        <Clock size={11} /> {hace(pedido.created_at)}{pedido.mesero?.nombre ? ` · ${pedido.mesero.nombre}` : ''}
                      </span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
