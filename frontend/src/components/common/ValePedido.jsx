import { useEffect } from 'react';

/**
 * Vale de despacho de un pedido para impresora térmica (58 mm o 80 mm).
 *
 * Se monta SOLO mientras se imprime: al montarse dispara window.print() y al
 * terminar (afterprint) avisa con onTerminar para desmontarse. En pantalla
 * queda fuera de la vista; al imprimir, las reglas de index.css lo muestran
 * como lo único imprimible. El @page se inyecta aquí para que el papel
 * térmico no salga con márgenes ni tamaño carta.
 */
export default function ValePedido({ pedido, items, nombreBarra, nombreNegocio, ancho = '80', onTerminar }) {
  const mm = ancho === '58' ? 48 : 72; // área imprimible aproximada del rollo

  useEffect(() => {
    let terminado = false;
    const terminar = () => {
      if (terminado) return;
      terminado = true;
      onTerminar?.();
    };
    window.addEventListener('afterprint', terminar);
    // Pequeño respiro para que el navegador pinte el vale antes de imprimir.
    const t = setTimeout(() => window.print(), 150);
    // Respaldo: algunos navegadores móviles no disparan afterprint.
    const respaldo = setTimeout(terminar, 60000);
    return () => {
      clearTimeout(t);
      clearTimeout(respaldo);
      window.removeEventListener('afterprint', terminar);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cuenta = pedido.mesa?.nombre || pedido.referencia_mesa || 'PARA LLEVAR';
  const clienteNombre = pedido.cliente ? `${pedido.cliente.nombre} ${pedido.cliente.apellido || ''}`.trim() : null;
  const meseroNombre = pedido.mesero ? `${pedido.mesero.nombre} ${pedido.mesero.apellido || ''}`.trim() : null;
  const hora = new Date(items[0]?.created_at || pedido.created_at).toLocaleString('es-CO', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const totalUnidades = items.reduce((s, i) => s + Number(i.cantidad), 0);
  const numero = String(pedido.id).slice(-5).toUpperCase();

  return (
    <>
      <style>{`@page { size: ${ancho}mm auto; margin: 2mm; }`}</style>
      <div id="vale-imprimible" className="vale-imprimible" style={{ width: `${mm}mm` }}>
        <div className="vale-centro vale-negocio">{nombreNegocio || 'BarFlow'}</div>
        <div className="vale-centro">VALE DE DESPACHO</div>
        <div className="vale-centro">{nombreBarra ? `Barra: ${nombreBarra}` : ''}</div>
        <hr className="vale-linea" />

        <div className="vale-cuenta-etiqueta">CUENTA A LA QUE VA</div>
        <div className="vale-cuenta">{cuenta}</div>
        {clienteNombre && <div>Cliente: {clienteNombre}</div>}
        {meseroNombre && <div>{pedido.origen === 'barra' ? 'Cajero' : 'Mesero'}: {meseroNombre}</div>}
        <div>Pedido #{numero} · {hora}</div>
        <hr className="vale-linea" />

        <div className="vale-centro vale-subtitulo">SACAR DE LA BARRA</div>
        {items.map((item) => (
          <div key={item.id} className="vale-item">
            <div className="vale-item-linea">
              <span className="vale-cant">{item.cantidad}</span>
              <span className="vale-prod">{item.producto?.nombre}{item.es_cortesia ? ' (CORTESÍA)' : ''}</span>
            </div>
            {item.combo_nombre && <div className="vale-nota">» Combo: {item.combo_nombre}</div>}
            {item.observaciones && <div className="vale-nota">» {item.observaciones}</div>}
          </div>
        ))}
        <hr className="vale-linea" />
        <div className="vale-total">TOTAL UNIDADES: {totalUnidades}</div>

        {pedido.observaciones && (
          <>
            <hr className="vale-linea" />
            <div className="vale-nota">NOTA: {pedido.observaciones}</div>
          </>
        )}

        <hr className="vale-linea" />
        <div className="vale-firma">Entrega: ______________</div>
        <div className="vale-firma">Recibe:  ______________</div>
        <div className="vale-centro vale-pie">.</div>
      </div>
    </>
  );
}
