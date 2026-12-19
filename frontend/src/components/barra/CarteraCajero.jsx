import { useEffect, useState, useCallback, useMemo } from 'react';
import { Search, Wallet } from 'lucide-react';
import { clientesApi } from '../../services/endpoints.js';
import CreditoClienteModal from '../common/CreditoClienteModal.jsx';
import EmptyState from '../common/EmptyState.jsx';

const formatoCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

// Cartera: clientes que deben, de mayor a menor deuda. El cajero registra
// abonos desde aquí; el dinero entra a la caja abierta de su barra.
export default function CarteraCajero({ barraId }) {
  const [clientes, setClientes] = useState(null);
  const [busqueda, setBusqueda] = useState('');
  const [abierto, setAbierto] = useState(null);

  const cargar = useCallback(async () => {
    setClientes(await clientesApi.listar());
  }, []);
  useEffect(() => { cargar().catch(() => setClientes([])); }, [cargar]);

  const deudores = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return (clientes || [])
      .filter((c) => Number(c.saldo_credito) > 0)
      .filter((c) => !q || `${c.nombre} ${c.apellido || ''} ${c.celular || ''}`.toLowerCase().includes(q))
      .sort((a, b) => Number(b.saldo_credito) - Number(a.saldo_credito));
  }, [clientes, busqueda]);

  const total = deudores.reduce((s, c) => s + Number(c.saldo_credito), 0);

  if (!clientes) return <p className="py-10 text-center text-sm text-mist-500">Cargando cartera…</p>;

  return (
    <div className="max-w-2xl space-y-3">
      <div className="rounded-2xl border border-ink-800 bg-ink-900 p-4">
        <p className="text-xs text-mist-500">Por cobrar (cartera)</p>
        <p className="font-display text-2xl font-bold text-gold-300">{formatoCOP.format(total)}</p>
        <p className="text-xs text-mist-500">{deudores.length} cliente(s) con saldo</p>
      </div>

      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist-500" />
        <input className="input !pl-9" placeholder="Buscar cliente…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
      </div>

      {deudores.length === 0 ? (
        <EmptyState icono={Wallet} titulo="Nadie debe por ahora" oscuro />
      ) : (
        deudores.map((c) => (
          <button
            key={c.id}
            onClick={() => setAbierto(c.id)}
            className="flex w-full items-center justify-between rounded-xl border border-ink-800 bg-ink-900 px-4 py-3 text-left active:scale-[0.99]"
          >
            <span>
              <span className="block font-semibold text-white">{c.nombre} {c.apellido}</span>
              <span className="text-xs text-mist-500">{c.celular || 'Sin celular'}</span>
            </span>
            <span className="font-display font-bold text-red-400">{formatoCOP.format(c.saldo_credito)}</span>
          </button>
        ))
      )}

      {abierto && <CreditoClienteModal clienteId={abierto} barraId={barraId} onClose={() => setAbierto(null)} onCambio={cargar} />}
    </div>
  );
}
