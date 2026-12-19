import { useEffect, useState, useCallback, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Plus, Minus, Send, Receipt, History, ShoppingCart, X, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import { pedidosApi, mesasApi, productosApi, barrasApi, combosApi } from '../../services/endpoints.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { agruparItemsPedido, estadoDeGrupo } from '../../utils/agruparItems.js';
import ComboModal from '../../components/mesero/ComboModal.jsx';
import { useRealtimeTable } from '../../hooks/useRealtimeTable.js';
import LoadingScreen from '../../components/common/LoadingScreen.jsx';
import CerrarCuentaModal from '../../components/mesero/CerrarCuentaModal.jsx';
import HistorialMesaModal from '../../components/mesero/HistorialMesaModal.jsx';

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

export default function MeseroMesaDetalle() {
  const { mesaId } = useParams();
  const navigate = useNavigate();
  const { perfil } = useAuth();
  // El cajero (barra) también toma pedidos de mesa desde su panel de mesas y
  // vuelve a él al terminar; meseros y administradores vuelven a Mesas.
  const rutaBase = perfil?.rol === 'barra' ? '/barra' : '/mesero';
  const esParaLlevar = mesaId === 'nueva';

  const [mesa, setMesa] = useState(null);
  const [productos, setProductos] = useState([]);
  const [categorias, setCategorias] = useState([]);
  const [barras, setBarras] = useState([]);
  const [categoriaActiva, setCategoriaActiva] = useState(null);
  const [combos, setCombos] = useState([]);
  const [busqueda, setBusqueda] = useState('');
  const [comboAbierto, setComboAbierto] = useState(null);
  const [pedido, setPedido] = useState(null);
  const [carrito, setCarrito] = useState([]); // items nuevos por enviar
  const [cargando, setCargando] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [modalCierre, setModalCierre] = useState(false);
  const [modalHistorial, setModalHistorial] = useState(false);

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

    if (!esParaLlevar) {
      const [mesaData, pedidos] = await Promise.all([
        mesasApi.listar().then((lista) => lista.find((m) => m.id === mesaId)),
        pedidosApi.listar({ mesa_id: mesaId, estado: 'pendiente,preparando,listo,entregado' }),
      ]);
      setMesa(mesaData);
      const activo = pedidos.find((p) => !['pagado', 'cancelado'].includes(p.estado));
      setPedido(activo || null);
    }
    setCargando(false);
  }, [mesaId, esParaLlevar]);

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
      if (existe) {
        return prev.map((i) => (i === existe ? { ...i, cantidad: i.cantidad + 1 } : i));
      }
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
    setEnviando(true);
    try {
      const items = carrito.filter((i) => !i.esCombo).map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad, observaciones: i.observaciones || undefined }));
      const combosPedido = carrito.filter((i) => i.esCombo).map((i) => ({ combo_id: i.combo_id, selecciones: i.selecciones }));
      let actualizado;
      if (pedido) {
        actualizado = await pedidosApi.agregarItems(pedido.id, { items, combos: combosPedido });
      } else {
        actualizado = await pedidosApi.crear({ mesa_id: esParaLlevar ? null : mesaId, items, combos: combosPedido });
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

  async function quitarItemPedido(itemId) {
    if (!pedido) return;
    try {
      const actualizado = await pedidosApi.quitarItem(pedido.id, itemId);
      setPedido(actualizado);
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (cargando) return <LoadingScreen />;

  // Una sola pestaña "Combos": junta los combos armables y los productos de una
  // categoría llamada "Combos" (combos fijos), si el negocio la tiene.
  const catCombos = categorias.find((c) => c.nombre.trim().toLowerCase() === 'combos');
  const hayPestanaCombos = combos.length > 0 || !!catCombos;
  const activa = catCombos && categoriaActiva === catCombos.id ? '__combos' : categoriaActiva;
  const categoriasVisibles = categorias.filter((c) => c !== catCombos);
  const texto = busqueda.trim().toLowerCase();
  const productosFiltrados = texto
    ? productos.filter((p) => p.nombre.toLowerCase().includes(texto))
    : activa === '__combos' ? productos.filter((p) => catCombos && p.categoria_id === catCombos.id) : productos.filter((p) => p.categoria_id === activa);
  const combosVisibles = texto
    ? combos.filter((c) => c.nombre.toLowerCase().includes(texto))
    : activa === '__combos' ? combos : [];
  const gruposPedido = agruparItemsPedido(pedido?.items || []);
  const totalPedido = pedido?.subtotal || 0;

  return (
    <div className="flex min-h-screen flex-col bg-mist-50">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-mist-200 bg-white px-4 py-3.5">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(rutaBase, { state: { tab: 'mesas' } })} className="rounded-xl p-2 hover:bg-mist-100">
            <ArrowLeft size={20} />
          </button>
          <div>
            <h1 className="font-display text-base font-bold text-ink-900">
              {esParaLlevar ? 'Pedido para llevar' : mesa?.nombre || 'Mesa'}
            </h1>
            {pedido && <p className="text-xs text-mist-500">Pedido #{pedido.id.slice(0, 8)} · {pedido.estado}</p>}
          </div>
        </div>
        {!esParaLlevar && (
          <button onClick={() => setModalHistorial(true)} className="rounded-xl p-2 text-mist-500 hover:bg-mist-100">
            <History size={20} />
          </button>
        )}
      </header>

      {/* Búsqueda y categorías */}
      <div className="border-b border-mist-200 bg-white px-4 pt-3">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist-400" />
          <input
            type="search"
            className="input !pl-9"
            placeholder="Buscar producto o combo…"
            aria-label="Buscar producto o combo"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </div>
      </div>
      <div className="flex gap-2 overflow-x-auto border-b border-mist-200 bg-white px-4 py-3">
        {hayPestanaCombos && (
          <button
            onClick={() => { setCategoriaActiva('__combos'); setBusqueda(''); }}
            className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              !texto && activa === '__combos' ? 'bg-gold-500 text-ink-950' : 'bg-gold-100 text-ink-800'
            }`}
          >
            Combos
          </button>
        )}
        {categoriasVisibles.map((c) => (
          <button
            key={c.id}
            onClick={() => { setCategoriaActiva(c.id); setBusqueda(''); }}
            className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              !texto && activa === c.id ? 'bg-petrol-600 text-white' : 'bg-mist-100 text-ink-800'
            }`}
          >
            {c.nombre}
          </button>
        ))}
      </div>

      {/* Catálogo */}
      <main className="flex-1 overflow-y-auto px-4 py-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {combosVisibles.map((c) => (
            <button
              key={c.id}
              onClick={() => setComboAbierto(c)}
              className="card flex flex-col items-start gap-1 border-2 border-gold-400 bg-gold-50 p-3.5 text-left active:scale-[0.97]"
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
              className="card flex flex-col items-start gap-1 p-3.5 text-left active:scale-[0.97]"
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
        {combosVisibles.length === 0 && productosFiltrados.length === 0 && (
          <p className="py-6 text-center text-sm text-mist-500">No hay nada con ese nombre.</p>
        )}

        {/* Items ya confirmados del pedido */}
        {pedido?.items?.length > 0 && (
          <div className="mt-6">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-mist-400">En preparación / enviados</h3>
            <div className="space-y-2">
              {gruposPedido.map((g) => {
                const estado = estadoDeGrupo(g.items);
                return (
                  <div key={g.key} className="card flex items-center justify-between p-3">
                    <div className="pr-2">
                      <p className="text-sm font-semibold text-ink-900">{g.titulo}</p>
                      {g.detalle.length > 0 && <p className="text-xs text-mist-500">{g.detalle.join(' · ')}</p>}
                      {g.cortesias.length > 0 && (
                        <p className="text-xs font-semibold text-emerald-600">+ {g.cortesias.join(', ')} (cortesía)</p>
                      )}
                      <p className="text-xs capitalize text-mist-500">{estado}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-semibold">{formatoCOP.format(g.total)}</span>
                      {g.items.every((i) => i.estado === 'pendiente') && (
                        <button onClick={() => quitarItemPedido(g.items[0].id)} aria-label="Quitar" className="rounded-lg p-1.5 text-mist-400 hover:bg-red-50 hover:text-red-500">
                          <X size={16} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>

      {/* Carrito flotante */}
      {carrito.length > 0 && (
        <div className="border-t border-mist-200 bg-white px-4 py-3">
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
                  <button onClick={() => cambiarCantidad(idx, -1)} aria-label="Quitar combo" className="rounded-lg bg-mist-100 p-1.5"><X size={14} /></button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button onClick={() => cambiarCantidad(idx, -1)} className="rounded-lg bg-mist-100 p-1"><Minus size={14} /></button>
                    <span className="w-4 text-center font-semibold">{item.cantidad}</span>
                    <button onClick={() => cambiarCantidad(idx, 1)} className="rounded-lg bg-mist-100 p-1"><Plus size={14} /></button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <button onClick={enviarPedido} disabled={enviando} className="btn-primary w-full">
            <Send size={16} /> Enviar a barra · {formatoCOP.format(totalCarrito)}
          </button>
        </div>
      )}

      {/* Footer de cuenta */}
      {pedido && carrito.length === 0 && (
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
      {modalCierre && pedido && (
        <CerrarCuentaModal
          pedido={pedido}
          barras={barras}
          barraSugerida={barraMasFrecuente(pedido)}
          onClose={() => setModalCierre(false)}
          onSuccess={() => navigate(rutaBase, { state: { tab: 'mesas' } })}
        />
      )}
      {modalHistorial && !esParaLlevar && (
        <HistorialMesaModal mesaId={mesaId} onClose={() => setModalHistorial(false)} />
      )}
    </div>
  );
}
