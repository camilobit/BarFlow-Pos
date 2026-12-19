import { useState, useMemo, useEffect } from 'react';
import { Plus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { pedidosApi, clientesApi } from '../../services/endpoints.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import Modal from '../common/Modal.jsx';

const formatoCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const METODOS = [
  { valor: 'efectivo', etiqueta: 'Efectivo' },
  { valor: 'tarjeta', etiqueta: 'Tarjeta' },
  { valor: 'transferencia', etiqueta: 'Transferencia' },
  { valor: 'credito', etiqueta: 'Crédito (fiado)' },
];

function lineaVacia(metodo, monto = '') {
  return { metodo, monto };
}

// barras: lista de barras del negocio (para mostrar el nombre de la que
// va a recibir el pago). barraSugerida: la barra de la que salieron los
// productos de este pedido — el mesero ya NO puede elegir otra, el dinero
// siempre va a la caja que despachó el pedido.
export default function CerrarCuentaModal({ pedido, barras = [], barraSugerida, onClose, onSuccess }) {
  const { negocioConfig, perfil } = useAuth();
  const esAdmin = ['admin_negocio', 'super_admin'].includes(perfil?.rol);
  const [clientes, setClientes] = useState([]);
  const [clienteId, setClienteId] = useState(pedido.cliente_id || '');
  const [busquedaCliente, setBusquedaCliente] = useState('');
  const [nuevoCliente, setNuevoCliente] = useState(null); // { nombre, celular } mientras se crea uno al vuelo
  const [creandoCliente, setCreandoCliente] = useState(false);
  const [cupoExcedido, setCupoExcedido] = useState(false);
  const [propina, setPropina] = useState(0);
  const [descuento, setDescuento] = useState(0);
  const [nota, setNota] = useState('');
  const [pagos, setPagos] = useState([lineaVacia('efectivo')]);
  const [enviando, setEnviando] = useState(false);

  const hayCredito = pagos.some((p) => p.metodo === 'credito');
  useEffect(() => {
    if (hayCredito && clientes.length === 0) clientesApi.listar().then(setClientes).catch(() => {});
  }, [hayCredito, clientes.length]);
  async function crearClienteRapido() {
    if (!nuevoCliente?.nombre?.trim()) return toast.error('Escribe el nombre del cliente.');
    setCreandoCliente(true);
    try {
      const creado = await clientesApi.crear({ nombre: nuevoCliente.nombre.trim(), celular: nuevoCliente.celular?.trim() || undefined });
      setClientes((prev) => [{ ...creado, saldo_credito: 0 }, ...prev]);
      setClienteId(creado.id);
      setNuevoCliente(null);
      setBusquedaCliente('');
      toast.success('Cliente creado');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCreandoCliente(false);
    }
  }
  const clienteSel = clientes.find((c) => c.id === clienteId);
  const montoCredito = pagos.filter((p) => p.metodo === 'credito').reduce((s, p) => s + (Number(p.monto) || 0), 0);

  const barraId = barraSugerida || barras[0]?.id || '';
  const nombreBarra = barras.find((b) => b.id === barraId)?.nombre;

  const recargoConfig = negocioConfig?.recargo_tarjeta || { activo: false };
  const totalCuenta = pedido.subtotal - Number(descuento || 0) + Number(propina || 0);

  function calcularRecargo(monto) {
    if (!recargoConfig.activo || !monto) return 0;
    if (recargoConfig.tipo === 'porcentaje') return Math.round((Number(monto) * Number(recargoConfig.valor)) / 100);
    return Number(recargoConfig.valor) || 0;
  }

  const { sumaPagos, totalRecargos, restante } = useMemo(() => {
    const suma = pagos.reduce((s, p) => s + (Number(p.monto) || 0), 0);
    const recargos = pagos.reduce((s, p) => s + (p.metodo === 'tarjeta' ? calcularRecargo(p.monto) : 0), 0);
    return { sumaPagos: suma, totalRecargos: recargos, restante: totalCuenta - suma };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagos, totalCuenta]);

  const totalFinal = totalCuenta + totalRecargos;
  const cuadra = Math.abs(restante) < 1;

  function agregarLinea() {
    // Si falta plata por asignar, la nueva línea arranca con lo que
    // queda — así el mesero casi nunca tiene que calcular a mano.
    const metodoUsado = pagos.map((p) => p.metodo);
    const siguiente = METODOS.find((m) => !metodoUsado.includes(m.valor))?.valor || 'efectivo';
    setPagos([...pagos, lineaVacia(siguiente, restante > 0 ? restante : '')]);
  }

  function actualizarLinea(index, cambios) {
    setPagos((prev) => prev.map((p, i) => (i === index ? { ...p, ...cambios } : p)));
  }

  function quitarLinea(index) {
    setPagos((prev) => prev.filter((_, i) => i !== index));
  }

  async function confirmar() {
    if (!cuadra) {
      toast.error(`Los pagos suman ${formatoCOP.format(sumaPagos)}, pero la cuenta es ${formatoCOP.format(totalCuenta)}.`);
      return;
    }
    const pagosValidos = pagos.filter((p) => Number(p.monto) > 0);
    if (pagosValidos.length === 0) {
      toast.error('Registra al menos un método de pago con un monto.');
      return;
    }

    if (hayCredito && !clienteId) {
      toast.error('Elige el cliente al que se le fía la cuenta.');
      return;
    }

    setEnviando(true);
    try {
      await pedidosApi.cerrarCuenta(pedido.id, {
        cliente_id: hayCredito ? clienteId : undefined,
        forzar_cupo: cupoExcedido || undefined,
        pagos: pagosValidos.map((p) => ({ metodo: p.metodo, monto: Number(p.monto) })),
        propina: Number(propina) || 0,
        descuento: Number(descuento) || 0,
        barra_id: barraId || null,
        nota: nota || undefined,
      });
      toast.success('Cuenta cerrada. ¡Buen trabajo!');
      onSuccess();
    } catch (err) {
      if (esAdmin && /cupo de crédito/i.test(err.message || '')) setCupoExcedido(true);
      toast.error(err.message);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Modal title="Cerrar cuenta" onClose={onClose}>
      <div className="mb-4 space-y-1 rounded-2xl bg-mist-50 p-4 text-sm">
        <div className="flex justify-between"><span className="text-mist-500">Subtotal</span><span>{formatoCOP.format(pedido.subtotal)}</span></div>
        <div className="flex justify-between"><span className="text-mist-500">Descuento</span><span>-{formatoCOP.format(descuento || 0)}</span></div>
        <div className="flex justify-between"><span className="text-mist-500">Propina</span><span>+{formatoCOP.format(propina || 0)}</span></div>
        {totalRecargos > 0 && (
          <div className="flex justify-between text-gold-600"><span>Recargo por tarjeta</span><span>+{formatoCOP.format(totalRecargos)}</span></div>
        )}
        <div className="mt-2 flex justify-between border-t border-mist-200 pt-2 font-display text-base font-bold text-ink-900">
          <span>Total a cobrar</span><span>{formatoCOP.format(totalFinal)}</span>
        </div>
      </div>

      {nombreBarra && (
        <p className="mb-4 text-xs text-mist-500">
          El pago se entrega en la caja de <span className="font-semibold text-ink-800">{nombreBarra}</span> (la barra que despachó este pedido).
        </p>
      )}

      <div className="mb-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="label !mb-0">Métodos de pago</span>
          {pagos.length < METODOS.length && (
            <button type="button" onClick={agregarLinea} className="flex items-center gap-1 text-xs font-semibold text-petrol-600">
              <Plus size={13} /> Dividir pago
            </button>
          )}
        </div>

        <div className="space-y-2.5">
          {pagos.map((pago, idx) => {
            const recargoLinea = pago.metodo === 'tarjeta' ? calcularRecargo(pago.monto) : 0;
            return (
              <div key={idx} className="rounded-xl border border-mist-200 p-2.5">
                <div className="flex items-center gap-2">
                  <select
                    className="select flex-1 !py-2"
                    value={pago.metodo}
                    onChange={(e) => actualizarLinea(idx, { metodo: e.target.value })}
                  >
                    {METODOS.map((m) => <option key={m.valor} value={m.valor}>{m.etiqueta}</option>)}
                  </select>
                  <input
                    type="number"
                    min="0"
                    className="input flex-1 !py-2"
                    placeholder="Monto"
                    value={pago.monto}
                    onChange={(e) => actualizarLinea(idx, { monto: e.target.value })}
                  />
                  {pagos.length > 1 && (
                    <button type="button" onClick={() => quitarLinea(idx)} className="btn-icon-danger shrink-0" aria-label="Quitar método">
                      <X size={16} />
                    </button>
                  )}
                </div>
                {recargoLinea > 0 && (
                  <p className="mt-1.5 text-xs text-gold-600">
                    + {formatoCOP.format(recargoLinea)} de recargo → el cliente paga {formatoCOP.format(Number(pago.monto) + recargoLinea)} en total por tarjeta
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <p className={`mt-2 text-xs font-medium ${cuadra ? 'text-petrol-600' : 'text-red-500'}`}>
          {cuadra
            ? '✓ Los pagos cuadran con el total de la cuenta.'
            : restante > 0
              ? `Faltan ${formatoCOP.format(restante)} por asignar.`
              : `Sobran ${formatoCOP.format(Math.abs(restante))} — revisa los montos.`}
        </p>
      </div>

      {hayCredito && (
        <div className="mb-4 rounded-xl border border-gold-300 bg-gold-50 p-3">
          <label className="label" htmlFor="cerrar-cuenta-cliente">Cliente que queda debiendo {formatoCOP.format(montoCredito)}</label>
          <input
            className="input mb-2 !py-2"
            placeholder="Buscar cliente por nombre o celular…"
            value={busquedaCliente}
            onChange={(e) => setBusquedaCliente(e.target.value)}
          />
          <select id="cerrar-cuenta-cliente" className="select !py-2" value={clienteId} onChange={(e) => { setClienteId(e.target.value); setCupoExcedido(false); }}>
            <option value="">Elige un cliente…</option>
            {clientes
              .filter((c) => !busquedaCliente || `${c.nombre} ${c.apellido || ''} ${c.celular || ''}`.toLowerCase().includes(busquedaCliente.toLowerCase()))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre} {c.apellido || ''} · debe {formatoCOP.format(c.saldo_credito || 0)}
                </option>
              ))}
          </select>
          {nuevoCliente ? (
            <div className="mt-2 space-y-2 rounded-lg border border-gold-300 bg-white p-2.5">
              <input className="input !py-2" placeholder="Nombre del cliente" value={nuevoCliente.nombre} onChange={(e) => setNuevoCliente({ ...nuevoCliente, nombre: e.target.value })} />
              <input className="input !py-2" inputMode="tel" placeholder="Celular (para recordar el pago)" value={nuevoCliente.celular} onChange={(e) => setNuevoCliente({ ...nuevoCliente, celular: e.target.value })} />
              <div className="flex gap-2">
                <button type="button" className="btn-secondary flex-1" onClick={() => setNuevoCliente(null)}>Cancelar</button>
                <button type="button" className="btn-primary flex-1" disabled={creandoCliente} onClick={crearClienteRapido}>{creandoCliente ? 'Creando…' : 'Crear y elegir'}</button>
              </div>
            </div>
          ) : (
            <button type="button" className="mt-2 text-xs font-semibold text-petrol-600" onClick={() => setNuevoCliente({ nombre: busquedaCliente, celular: '' })}>
              + Cliente nuevo
            </button>
          )}
          {clienteSel && clienteSel.cupo_credito !== null && clienteSel.cupo_credito !== undefined && (
            <p className={`mt-2 text-xs ${(clienteSel.saldo_credito || 0) + montoCredito > clienteSel.cupo_credito ? 'font-semibold text-red-500' : 'text-mist-500'}`}>
              Cupo: {formatoCOP.format(clienteSel.cupo_credito)} · quedaría debiendo {formatoCOP.format((clienteSel.saldo_credito || 0) + montoCredito)}
            </p>
          )}
          {cupoExcedido && (
            <p className="mt-2 rounded-lg bg-red-50 px-2.5 py-2 text-xs text-red-600">
              Supera el cupo del cliente. Como administrador puedes autorizarlo: vuelve a confirmar y se fiará de todos modos.
            </p>
          )}
          <p className="mt-2 text-xs text-mist-500">Este valor no entra a la caja: queda como deuda del cliente hasta que abone.</p>
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="cerrar-cuenta-descuento">Descuento</label>
          <input id="cerrar-cuenta-descuento" type="number" min="0" value={descuento} onChange={(e) => setDescuento(e.target.value)} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="cerrar-cuenta-propina">Propina</label>
          <input id="cerrar-cuenta-propina" type="number" min="0" value={propina} onChange={(e) => setPropina(e.target.value)} className="input" />
        </div>
      </div>

      <div className="mb-4">
        <label className="label" htmlFor="cerrar-cuenta-nota">Nota (opcional)</label>
        <input id="cerrar-cuenta-nota" className="input" placeholder="Ej. cliente frecuente, agua cortesía…" value={nota} onChange={(e) => setNota(e.target.value)} />
      </div>

      {pagos.some((p) => p.metodo === 'transferencia') && (
        <p className="mb-4 rounded-xl bg-gold-50 px-3 py-2.5 text-xs text-gold-600">
          Recuerda llevarle al cajero el pantallazo del comprobante de Nequi junto con esta cuenta.
        </p>
      )}

      <button onClick={confirmar} disabled={enviando || !cuadra} className="btn-lg btn-gold w-full">
        {enviando ? 'Procesando…' : cupoExcedido ? 'Autorizar y fiar de todos modos' : `Confirmar pago · ${formatoCOP.format(totalFinal)}`}
      </button>
    </Modal>
  );
}
