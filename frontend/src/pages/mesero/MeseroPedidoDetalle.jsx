import { useEffect, useState, useCallback, useMemo } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { ArrowLeft, Plus, Minus, Send, Receipt, ShoppingCart, X, Search, PackageSearch } from 'lucide-react';
import toast from 'react-hot-toast';
import { pedidosApi, productosApi, barrasApi, combosApi, mesasApi } from '../../services/endpoints.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useRealtimeTable } from '../../hooks/useRealtimeTable.js';
import { agruparItemsPedido, estadoDeGrupo } from '../../utils/agruparItems.js';
import LoadingScreen from '../../components/common/LoadingScreen.jsx';
import EmptyState from '../../components/common/EmptyState.jsx';
import Modal from '../../components/common/Modal.jsx';
import ComboModal from '../../components/mesero/ComboModal.jsx';
import CerrarCuentaModal from '../../components/mesero/CerrarCuentaModal.jsx';

const formatoCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

// De qué barra salieron más productos en este pedido — para preseleccionar
// esa caja al cerrar la cuenta y ahorrarle un clic al mesero.
function barraMasFrecuente(pedido) {
  const conteo = {};
  for (const item of pedido?.items || []) {
    if (!item.barra_id) continue;
    conteo[item.barra_id] = (conteo[item.barra_id] || 0) + item.cantidad;
  }
  const entradas = Object.entries(conteo);
  if (!entradas.length) return null;
  return entradas.sort((a, b) => b[1] - a[1])[0][0];
}

export default function MeseroPedidoDetalle() {
  const { pedidoId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { perfil, negocioConfig } = useAuth();
  const modoFijo = negocioConfig?.modo_mesas === 'fijo';
  const esNuevo = pedidoId === 'nuevo';
  // La barra reutiliza esta misma pantalla ("exactamente el mismo
  // proceso que hace un mesero") — solo cambia a dónde vuelve al salir.
  const rutaVolver = perfil?.rol === 'barra' ? '/barra' : '/mesero';
  const esBarra = perfil?.rol === 'barra';

  const [productos, setProductos] = useState([]);
  const [categorias, setCategorias] = useState([]);
  const [barras, setBarras] = useState([]);
  // A qué barra se envía el pedido. Si quien crea el pedido ES la barra
  // (pedido nativo), ya se sabe cuál es — viene de la pantalla de Barra.
  // Si es un mesero, tiene que elegirla (salvo que el negocio solo tenga
  // una barra, ahí no hay nada que preguntar).
  const [barraDestino, setBarraDestino] = useState(esBarra ? (location.state?.barraId || perfil?.barra_id || '') : '');
  const [categoriaActiva, setCategoriaActiva] = useState(null);
  const [combos, setCombos] = useState([]);
  const [comboAbierto, setComboAbierto] = useState(null);
  const [busqueda, setBusqueda] = useState('');
  const [pedido, setPedido] = useState(null);
  const [referencia, setReferencia] = useState(location.state?.cliente ? `${location.state.cliente.nombre} ${location.state.cliente.apellido || ''}`.trim() : '');
  const [clienteId, setClienteId] = useState(location.state?.cliente?.id || null); // cliente conocido (viene de la ficha del cliente)
  const [mesasLibres, setMesasLibres] = useState([]);
  const [mesaElegida, setMesaElegida] = useState(''); // al crear el pedido (opcional)
  const [modalMesa, setModalMesa] = useState(false);
  const [asignando, setAsignando] = useState(false);
  const [nota, setNota] = useState('');
  const [carrito, setCarrito] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [modalCierre, setModalCierre] = useState(false);

  const cargarTodo = useCallback(async () => {
    const [prods, cats, brs, cmbs] = await Promise.all([
      productosApi.listar({ activos: true }),
      productosApi.categorias(),
      barrasApi.listar(),
      combosApi.listar().catch(() => []), // si la migración de combos aún no corrió, el resto sigue funcionando
    ]);
    const usables = cmbs.filter((c) => c.grupos.every((g) => g.opciones.some((o) => o.producto && o.producto.activo !== false)));
    // Un combo cuyo espacio se quedó sin productos activos no se puede armar: se oculta.
    setCombos(usables);
    setProductos(prods);
    setCategorias(cats);
    setBarras(brs);
    setCategoriaActiva((prev) => (prev && !(prev === '__combos' && !usables.length) ? prev : (usables.length ? '__combos' : cats[0]?.id || null)));
    // Si el negocio solo tiene una barra, no hay nada que preguntar —
    // se envía sola, sin fricción extra para el mesero.
    if (!esBarra && brs.length === 1) setBarraDestino((prev) => prev || brs[0].id);

    if (modoFijo) {
      mesasApi.listar().then((l) => setMesasLibres(l.filter((m) => m.estado === 'libre' || m.estado === 'reservada'))).catch(() => {});
    }
    if (!esNuevo) {
      const data = await pedidosApi.obtener(pedidoId);
      setPedido(data);
      setReferencia(data.referencia_mesa || '');
      setNota(data.observaciones || '');
    }
    setCargando(false);
  }, [pedidoId, esNuevo, modoFijo]);

  useEffect(() => { cargarTodo(); }, [cargarTodo]);

  useRealtimeTable({
    table: 'pedido_items',
    filter: pedido ? `pedido_id=eq.${pedido.id}` : undefined,
    onChange: async () => {
      if (pedido) setPedido(await pedidosApi.obtener(pedido.id));
    },
    enabled: !!pedido,
  });

  function agregarAlCarrito(producto) {
    setCarrito((prev) => {
      const existe = prev.find((i) => i.producto_id === producto.id && !i.observaciones);
      if (existe) return prev.map((i) => (i === existe ? { ...i, cantidad: i.cantidad + 1 } : i));
      return [...prev, { producto_id: producto.id, nombre: producto.nombre, precio: producto.precio, cantidad: 1, observaciones: '' }];
    });
  }

  function cambiarCantidad(index, delta) {
    setCarrito((prev) => {
      const copia = [...prev];
      copia[index].cantidad += delta;
      return copia.filter((i) => i.cantidad > 0);
    });
  }

  function agregarComboAlCarrito({ combo_id, selecciones }) {
    const combo = combos.find((c) => c.id === combo_id);
    const nombreDe = (pid) => productos.find((p) => p.id === pid)?.nombre || 'Producto';
    const resumen = combo.grupos
      .filter((g) => !g.es_cortesia)
      .map((g) => selecciones.filter((s) => s.grupo_id === g.id).map((s) => `${s.cantidad} ${nombreDe(s.producto_id)}`).join(', '))
      .filter(Boolean)
      .join(' + ');
    const cortesias = combo.grupos
      .filter((g) => g.es_cortesia)
      .flatMap((g) => selecciones.filter((s) => s.grupo_id === g.id).map((s) => nombreDe(s.producto_id)));
    setCarrito((prev) => [...prev, { esCombo: true, combo_id, selecciones, nombre: combo.nombre, precio: Number(combo.precio), cantidad: 1, resumen, cortesias }]);
    setComboAbierto(null);
  }

  const totalCarrito = useMemo(() => carrito.reduce((sum, i) => sum + i.precio * i.cantidad, 0), [carrito]);

  async function enviarPedido() {
    if (carrito.length === 0) return;
    if (!esBarra && barras.length > 1 && !barraDestino) {
      return toast.error('Elige a qué barra envías el pedido antes de enviarlo.');
    }
    setEnviando(true);
    try {
      const items = carrito.filter((i) => !i.esCombo).map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad, observaciones: i.observaciones || undefined }));
      const combosPedido = carrito.filter((i) => i.esCombo).map((i) => ({ combo_id: i.combo_id, selecciones: i.selecciones }));
      let actualizado;
      if (pedido) {
        actualizado = await pedidosApi.agregarItems(pedido.id, { items, combos: combosPedido }, barraDestino || undefined);
      } else {
        actualizado = await pedidosApi.crear({ mesa_id: mesaElegida || null, cliente_id: clienteId || null, referencia_mesa: referencia || null, observaciones: nota || undefined, items, combos: combosPedido, barra_destino_id: barraDestino || undefined });
        // Actualiza la URL a /mesero/pedido/<id-real> sin recargar la página
        window.history.replaceState(null, '', `/mesero/pedido/${actualizado.id}`);
      }
      setPedido(actualizado);
      setCarrito([]);
      toast.success('Pedido enviado a barra');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setEnviando(false);
    }
  }

  async function asignarMesa(mesaId) {
    if (!pedido) return;
    setAsignando(true);
    try {
      setPedido(await pedidosApi.cambiarMesa(pedido.id, mesaId));
      setModalMesa(false);
      mesasApi.listar().then((l) => setMesasLibres(l.filter((m) => m.estado === 'libre' || m.estado === 'reservada'))).catch(() => {});
      toast.success('Mesa asignada');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setAsignando(false);
    }
  }

  async function quitarItemPedido(itemId) {
    if (!pedido) return;
    try {
      setPedido(await pedidosApi.quitarItem(pedido.id, itemId));
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (cargando) return <LoadingScreen label="Cargando catálogo…" />;

  const buscando = busqueda.trim().length > 0;
  // Una sola pestaña "Combos": junta los combos armables y los productos de una
  // categoría llamada "Combos" (combos fijos), si el negocio la tiene.
  const catCombos = categorias.find((c) => c.nombre.trim().toLowerCase() === 'combos');
  const hayPestanaCombos = combos.length > 0 || !!catCombos;
  const activa = catCombos && categoriaActiva === catCombos.id ? '__combos' : categoriaActiva;
  const categoriasVisibles = categorias.filter((c) => c !== catCombos);
  const texto = busqueda.trim().toLowerCase();
  const productosFiltrados = buscando
    ? productos.filter((p) => p.nombre.toLowerCase().includes(texto))
    : activa === '__combos' ? productos.filter((p) => catCombos && p.categoria_id === catCombos.id) : productos.filter((p) => p.categoria_id === activa);
  const combosVisibles = buscando
    ? combos.filter((c) => c.nombre.toLowerCase().includes(texto))
    : activa === '__combos' ? combos : [];
  const totalPedido = pedido?.subtotal || 0;

  return (
    <div className="flex min-h-screen flex-col bg-mist-50">
      <header className="sticky top-0 z-10 border-b border-mist-200 bg-white px-4 py-3.5">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(rutaVolver)} className="btn-icon shrink-0" aria-label="Volver">
            <ArrowLeft size={20} />
          </button>
          <div className="flex-1">
            <h1 className="font-display text-base font-bold text-ink-900">
              {pedido ? (pedido.mesa?.nombre || pedido.referencia_mesa || 'Pedido') : 'Nuevo pedido'}
            </h1>
            {pedido && (
              <p className="text-xs text-mist-500">
                #{pedido.id.slice(0, 8)} · {pedido.estado}
                {pedido.mesa?.nombre && pedido.referencia_mesa ? ` · ${pedido.referencia_mesa}` : ''}
                {pedido.cliente?.nombre ? ` · ${pedido.cliente.nombre}` : ''}
              </p>
            )}
          </div>
          {pedido && modoFijo && !['pagado', 'cancelado'].includes(pedido.estado) && (
            <button onClick={() => setModalMesa(true)} className="btn-secondary !px-3 !py-1.5 text-xs">
              {pedido.mesa_id ? 'Cambiar mesa' : 'Asignar mesa'}
            </button>
          )}
        </div>

        {!pedido && modoFijo && (
          <select className="select mt-3" value={mesaElegida} onChange={(e) => setMesaElegida(e.target.value)} aria-label="Mesa">
            <option value="">Sin mesa (mostrador / para llevar)</option>
            {mesasLibres.map((m) => <option key={m.id} value={m.id}>{m.nombre} · {m.zona}</option>)}
          </select>
        )}

        {!pedido && clienteId && (
          <div className="mt-3 flex items-center justify-between rounded-xl bg-gold-50 px-3 py-2 text-sm text-ink-900">
            <span>Cliente: <strong>{referencia || 'seleccionado'}</strong></span>
            <button type="button" className="text-xs font-semibold text-petrol-600" onClick={() => setClienteId(null)}>Quitar</button>
          </div>
        )}

        {!pedido && (
          <input
            className="input mt-3"
            placeholder="Referencia: nombre del cliente o una nota (ej. Juan, Terraza) — opcional"
            value={referencia}
            onChange={(e) => setReferencia(e.target.value)}
          />
        )}

        {!pedido && (
          <input
            className="input mt-3"
            placeholder="Nota para la barra (opcional) — ej. cliente frecuente, prisa…"
            value={nota}
            onChange={(e) => setNota(e.target.value)}
          />
        )}

        <div className="relative mt-3">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist-400" />
          <label htmlFor="buscar-producto" className="sr-only-focusable">Buscar producto</label>
          <input
            id="buscar-producto"
            className="input pl-9 pr-9"
            placeholder="Buscar producto…"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
          {buscando && (
            <button
              onClick={() => setBusqueda('')}
              className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-mist-400 hover:bg-mist-100 hover:text-ink-800"
              aria-label="Limpiar búsqueda"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </header>

      {/* Categorías (ocultas mientras se busca, para no confundir) */}
      {!buscando && (
        <div className="flex gap-2 overflow-x-auto border-b border-mist-200 bg-white px-4 py-3" role="tablist" aria-label="Categorías">
          {hayPestanaCombos && (
            <button
              role="tab"
              aria-selected={activa === '__combos'}
              onClick={() => setCategoriaActiva('__combos')}
              className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                activa === '__combos' ? 'bg-gold-500 text-ink-950' : 'bg-gold-100 text-ink-800'
              }`}
            >
              Combos
            </button>
          )}
          {categoriasVisibles.map((c) => (
            <button
              key={c.id}
              role="tab"
              aria-selected={activa === c.id}
              onClick={() => setCategoriaActiva(c.id)}
              className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                activa === c.id ? 'bg-petrol-600 text-white' : 'bg-mist-100 text-ink-800'
              }`}
            >
              {c.nombre}
            </button>
          ))}
        </div>
      )}

      <main className="flex-1 overflow-y-auto px-4 py-4">
        {productosFiltrados.length === 0 && combosVisibles.length === 0 ? (
          <EmptyState
            icono={PackageSearch}
            titulo={buscando ? `Sin resultados para "${busqueda}"` : 'Sin productos en esta categoría'}
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {combosVisibles.map((c) => (
              <button
                key={c.id}
                onClick={() => setComboAbierto(c)}
                className="card-tap flex min-h-[72px] flex-col items-start gap-1 border-2 border-gold-400 bg-gold-50 p-3.5"
              >
                <span className="text-[11px] font-semibold text-mist-500">
                  {c.grupos.map((g) => `${g.cantidad} ${g.es_cortesia ? 'cortesía' : g.nombre.toLowerCase()}`).join(' · ')}
                </span>
                <span className="text-sm font-bold text-ink-900">{c.nombre}</span>
                <span className="text-xs font-bold text-petrol-600">{formatoCOP.format(c.precio)}</span>
              </button>
            ))}
            {productosFiltrados.map((p) => (
              <button
                key={p.id}
                onClick={() => agregarAlCarrito(p)}
                className="card-tap flex min-h-[72px] flex-col items-start gap-1 p-3.5"
              >
                <span className="text-sm font-semibold text-ink-900">{p.nombre}</span>
                <span className="text-xs font-medium text-petrol-600">{formatoCOP.format(p.precio)}</span>
                {p.cortesia_producto_id && (
                  <span className="text-[11px] font-semibold text-emerald-600">
                    Sale con {productos.find((x) => x.id === p.cortesia_producto_id)?.nombre?.toLowerCase() || 'cortesía'}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        {pedido?.items?.length > 0 && (
          <div className="mt-6">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-mist-400">En preparación / enviados</h3>
            <div className="space-y-2">
              {agruparItemsPedido(pedido.items).map((g) => (
                <div key={g.key} className="card flex items-center justify-between p-3">
                  <div className="pr-2">
                    <p className="text-sm font-semibold text-ink-900">{g.titulo}</p>
                    {g.detalle.length > 0 && <p className="text-xs text-mist-500">{g.detalle.join(' · ')}</p>}
                    {g.cortesias.length > 0 && (
                      <p className="text-xs font-semibold text-emerald-600">+ {g.cortesias.join(', ')} (cortesía)</p>
                    )}
                    <p className="text-xs capitalize text-mist-500">{estadoDeGrupo(g.items)}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold">{formatoCOP.format(g.total)}</span>
                    {g.items.every((i) => i.estado === 'pendiente') && (
                      <button
                        onClick={() => quitarItemPedido(g.items[0].id)}
                        className="btn-icon-danger"
                        aria-label={`Quitar ${g.titulo} del pedido`}
                      >
                        <X size={16} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {carrito.length > 0 && (
        <div className="border-t border-mist-200 bg-white px-4 py-3">
          {!esBarra && barras.length > 1 && (
            <div className="mb-3">
              <label className="mb-1.5 block text-xs font-semibold text-mist-500" htmlFor="barra-destino">
                ¿A qué barra envías este pedido?
              </label>
              <select
                id="barra-destino"
                required
                className="select"
                value={barraDestino}
                onChange={(e) => setBarraDestino(e.target.value)}
              >
                <option value="">Selecciona una barra</option>
                {barras.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
              </select>
            </div>
          )}
          <div className="mb-2 flex max-h-32 flex-col gap-1.5 overflow-y-auto">
            {carrito.map((item, idx) => (
              <div key={idx} className="flex items-center justify-between text-sm">
                <span className="pr-2 text-ink-800">
                  {item.nombre}
                  {item.esCombo && (
                    <span className="block text-xs text-mist-500">
                      {item.resumen}{item.cortesias.length > 0 && <span className="font-semibold text-emerald-600"> · + {item.cortesias.join(', ')} cortesía</span>}
                    </span>
                  )}
                </span>
                {item.esCombo ? (
                  <button
                    onClick={() => cambiarCantidad(idx, -1)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg bg-mist-100 text-ink-800 active:scale-95"
                    aria-label={`Quitar ${item.nombre}`}
                  >
                    <X size={15} />
                  </button>
                ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => cambiarCantidad(idx, -1)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg bg-mist-100 text-ink-800 active:scale-95"
                    aria-label={`Quitar una unidad de ${item.nombre}`}
                  >
                    <Minus size={15} />
                  </button>
                  <span className="w-5 text-center font-semibold">{item.cantidad}</span>
                  <button
                    onClick={() => cambiarCantidad(idx, 1)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg bg-mist-100 text-ink-800 active:scale-95"
                    aria-label={`Agregar una unidad de ${item.nombre}`}
                  >
                    <Plus size={15} />
                  </button>
                </div>
                )}
              </div>
            ))}
          </div>
          <button onClick={enviarPedido} disabled={enviando || (!esBarra && barras.length > 1 && !barraDestino)} className="btn-lg btn-primary w-full">
            <Send size={18} /> {enviando ? 'Enviando…' : `Enviar a barra · ${formatoCOP.format(totalCarrito)}`}
          </button>
        </div>
      )}

      {pedido && carrito.length === 0 && !['pagado', 'cancelado'].includes(pedido.estado) && (
        <div className="flex items-center justify-between border-t border-mist-200 bg-white px-4 py-3">
          <div>
            <p className="text-xs text-mist-500">Total cuenta</p>
            <p className="font-display text-lg font-bold text-ink-900">{formatoCOP.format(totalPedido)}</p>
          </div>
          <button onClick={() => setModalCierre(true)} className="btn-gold">
            <Receipt size={16} /> Cerrar cuenta
          </button>
        </div>
      )}

      {carrito.length === 0 && !pedido && (
        <div className="flex items-center justify-center gap-2 border-t border-mist-200 bg-white px-4 py-4 text-sm text-mist-500">
          <ShoppingCart size={16} /> Toca un producto para iniciar el pedido
        </div>
      )}

      {comboAbierto && (
        <ComboModal combo={comboAbierto} productos={productos} onConfirm={agregarComboAlCarrito} onClose={() => setComboAbierto(null)} />
      )}

      {modalMesa && pedido && (
        <Modal title={pedido.mesa_id ? 'Cambiar de mesa' : 'Asignar mesa'} onClose={() => setModalMesa(false)}>
          {mesasLibres.length === 0 ? (
            <p className="py-4 text-center text-sm text-mist-500">No hay mesas libres en este momento.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {mesasLibres.map((m) => (
                <button key={m.id} disabled={asignando} onClick={() => asignarMesa(m.id)} className="card-tap flex flex-col items-start p-3 text-left">
                  <span className="font-display text-sm font-bold text-ink-900">{m.nombre}</span>
                  <span className="text-xs text-mist-500">{m.zona} · {m.capacidad} pers.</span>
                </button>
              ))}
            </div>
          )}
        </Modal>
      )}

      {modalCierre && pedido && (
        <CerrarCuentaModal
          pedido={pedido}
          barras={barras}
          barraSugerida={barraMasFrecuente(pedido)}
          onClose={() => setModalCierre(false)}
          onSuccess={() => navigate(rutaVolver)}
        />
      )}
    </div>
  );
}
