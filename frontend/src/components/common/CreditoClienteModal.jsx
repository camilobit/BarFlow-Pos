import { useEffect, useState, useCallback } from 'react';
import { MessageCircle, Wallet } from 'lucide-react';
import toast from 'react-hot-toast';
import { clientesApi } from '../../services/endpoints.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import Modal from './Modal.jsx';

const formatoCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const fecha = (iso) => new Date(iso).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

// Ficha de crédito de un cliente: cuánto debe, qué consumió (con precios y
// fechas), los abonos, y el registro de nuevos abonos. La usan Admin y Barra.
// `barraId`: caja de la barra que recibe el abono (solo cuando lo registra
// un cajero). El administrador puede registrar abonos sin caja abierta.
export default function CreditoClienteModal({ clienteId, barraId = null, resumen = null, onCrearPedido = null, onClose, onCambio }) {
  const { perfil } = useAuth();
  const esAdmin = ['admin_negocio', 'super_admin'].includes(perfil?.rol);
  const [editandoCupo, setEditandoCupo] = useState(false);
  const [cupoTexto, setCupoTexto] = useState('');
  const [datos, setDatos] = useState(null);
  const [monto, setMonto] = useState('');
  const [metodo, setMetodo] = useState('efectivo');
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    setDatos(await clientesApi.credito(clienteId));
  }, [clienteId]);

  useEffect(() => { cargar().catch((e) => { toast.error(e.message); onClose(); }); }, [cargar]); // eslint-disable-line react-hooks/exhaustive-deps

  async function guardarCupo(e) {
    e.preventDefault();
    try {
      await clientesApi.actualizar(clienteId, { cupo_credito: cupoTexto === '' ? null : Number(cupoTexto) });
      toast.success('Cupo actualizado');
      setEditandoCupo(false);
      await cargar();
      onCambio?.();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function abonar(e) {
    e.preventDefault();
    const valor = Number(monto);
    if (!(valor > 0)) return toast.error('Escribe el valor del abono.');
    setGuardando(true);
    try {
      await clientesApi.abonar(clienteId, { monto: valor, metodo_pago: metodo, barra_id: barraId || null });
      toast.success('Abono registrado');
      setMonto('');
      await cargar();
      onCambio?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setGuardando(false);
    }
  }

  if (!datos) {
    return <Modal title="Crédito" onClose={onClose}><p className="py-6 text-center text-sm text-mist-500">Cargando…</p></Modal>;
  }

  const { cliente, saldo, movimientos } = datos;
  const nombre = `${cliente.nombre} ${cliente.apellido || ''}`.trim();
  const cupo = cliente.cupo_credito;
  const disponible = cupo == null ? null : Math.max(0, Number(cupo) - saldo);

  const mensajeWA = encodeURIComponent(
    `Hola ${cliente.nombre}, te escribimos para recordarte que tienes un saldo pendiente de ${formatoCOP.format(saldo)}. ¡Gracias por tu visita!`,
  );
  const celular = (cliente.celular || '').replace(/\D/g, '');
  const linkWA = celular ? `https://wa.me/${celular.length === 10 ? `57${celular}` : celular}?text=${mensajeWA}` : null;

  return (
    <Modal title={`Crédito · ${nombre}`} onClose={onClose} maxWidth="max-w-lg">
      <div className="mb-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-mist-50 p-3">
          <p className="text-xs text-mist-500">Debe</p>
          <p className={`font-display text-xl font-bold ${saldo > 0 ? 'text-red-600' : 'text-emerald-600'}`}>{formatoCOP.format(saldo)}</p>
        </div>
        <div className="rounded-xl bg-mist-50 p-3">
          <p className="text-xs text-mist-500">Cupo</p>
          <p className="font-display text-xl font-bold text-ink-900">{cupo == null ? 'Sin límite' : formatoCOP.format(cupo)}</p>
          {disponible != null && <p className="text-xs text-mist-500">Disponible {formatoCOP.format(disponible)}</p>}
          {esAdmin && !editandoCupo && (
            <button type="button" className="mt-1 text-xs font-semibold text-petrol-600" onClick={() => { setCupoTexto(cupo == null ? '' : String(cupo)); setEditandoCupo(true); }}>
              Cambiar cupo
            </button>
          )}
        </div>
      </div>

      {resumen && (
        <div className="mb-4 grid grid-cols-3 gap-2 text-center text-xs">
          <div className="rounded-xl bg-mist-50 p-2"><p className="text-mist-500">Visitas</p><p className="font-display text-base font-bold text-ink-900">{resumen.visitas || 0}</p></div>
          <div className="rounded-xl bg-mist-50 p-2"><p className="text-mist-500">Ha consumido</p><p className="font-display text-base font-bold text-ink-900">{formatoCOP.format(resumen.consumo_total || 0)}</p></div>
          <div className="rounded-xl bg-mist-50 p-2"><p className="text-mist-500">Contacto</p><p className="truncate font-semibold text-ink-900">{resumen.celular || resumen.correo || '—'}</p></div>
        </div>
      )}

      {onCrearPedido && (
        <button type="button" onClick={onCrearPedido} className="btn-gold mb-4 w-full">Crear pedido para {cliente.nombre}</button>
      )}

      {editandoCupo && (
        <form onSubmit={guardarCupo} className="mb-4 flex gap-2">
          <input type="number" min="0" inputMode="numeric" className="input min-w-0 flex-1" placeholder="Vacío = sin límite" value={cupoTexto} onChange={(e) => setCupoTexto(e.target.value)} />
          <button type="submit" className="btn-primary">Guardar</button>
          <button type="button" className="btn-secondary" onClick={() => setEditandoCupo(false)}>Cancelar</button>
        </form>
      )}

      {saldo > 0 && (
        <form onSubmit={abonar} className="mb-4 rounded-xl border border-mist-200 p-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-mist-400">Registrar abono</p>
          <div className="flex flex-wrap gap-2">
            <input
              type="number" min="1" inputMode="numeric" className="input min-w-0 flex-1" placeholder="Valor"
              value={monto} onChange={(e) => setMonto(e.target.value)}
            />
            <select className="select !w-auto" value={metodo} onChange={(e) => setMetodo(e.target.value)} aria-label="Método de pago">
              <option value="efectivo">Efectivo</option>
              <option value="transferencia">Transferencia</option>
              <option value="tarjeta">Tarjeta</option>
            </select>
          </div>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => setMonto(String(saldo))} className="btn-secondary flex-1 text-xs">Pagar todo</button>
            <button type="submit" disabled={guardando} className="btn-primary flex-1"><Wallet size={15} /> {guardando ? 'Guardando…' : 'Abonar'}</button>
          </div>
        </form>
      )}

      {saldo > 0 && linkWA && (
        <a href={linkWA} target="_blank" rel="noreferrer" className="btn-secondary mb-4 w-full">
          <MessageCircle size={15} /> Recordar por WhatsApp
        </a>
      )}

      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-mist-400">Historial</p>
      <div className="max-h-72 space-y-2 overflow-y-auto">
        {movimientos.length === 0 && <p className="py-4 text-center text-sm text-mist-500">Sin movimientos todavía.</p>}
        {movimientos.map((m) => (
          <div key={m.id} className="rounded-xl border border-mist-100 p-3 text-sm">
            <div className="flex items-center justify-between">
              <span className={`font-semibold ${m.tipo === 'cargo' ? 'text-red-600' : 'text-emerald-600'}`}>
                {m.tipo === 'cargo' ? 'Consumo a crédito' : `Abono (${m.metodo_pago || 'efectivo'})`}
              </span>
              <span className="font-bold">{m.tipo === 'cargo' ? '+' : '−'}{formatoCOP.format(m.monto)}</span>
            </div>
            <p className="text-xs text-mist-500">{fecha(m.created_at)}{m.pedido?.mesa?.nombre ? ` · ${m.pedido.mesa.nombre}` : ''}</p>
            {m.pedido?.items?.length > 0 && (
              <ul className="mt-1.5 space-y-0.5 text-xs text-ink-800">
                {m.pedido.items.map((it, i) => (
                  <li key={i} className="flex justify-between gap-2">
                    <span>
                      {it.cantidad}× {it.producto?.nombre}
                      {it.es_cortesia && <span className="font-semibold text-emerald-600"> cortesía</span>}
                      {it.combo_nombre && <span className="text-mist-500"> · {it.combo_nombre}</span>}
                    </span>
                    <span>{formatoCOP.format(it.cantidad * Number(it.precio_unitario))}</span>
                  </li>
                ))}
                {Number(m.pedido.descuento) > 0 && (
                  <li className="flex justify-between font-semibold text-emerald-600"><span>Descuento / precio especial</span><span>−{formatoCOP.format(m.pedido.descuento)}</span></li>
                )}
              </ul>
            )}
            {m.nota && <p className="mt-1 text-xs italic text-mist-500">{m.nota}</p>}
          </div>
        ))}
      </div>
    </Modal>
  );
}
