-- =====================================================================
-- BarFlow POS · 011 · Combos, cortesías y crédito a clientes
--  1) Cortesía automática por producto (ej. botella de aguardiente + agua)
--  2) Combos con espacios y opciones permitidas (cubetazo, combo botella)
--  3) Marcas en pedido_items para agrupar los componentes de un combo
--  4) Crédito ("fiado"): cupo opcional por cliente + libro de cargos y abonos
-- Es idempotente: se puede correr más de una vez sin romper nada.
-- =====================================================================

-- 1) Cortesía automática ------------------------------------------------
alter table productos
  add column if not exists cortesia_producto_id uuid references productos(id) on delete set null;

-- 2) Combos --------------------------------------------------------------
create table if not exists combos (
  id uuid primary key default uuid_generate_v4(),
  negocio_id uuid not null references negocios(id) on delete cascade,
  nombre text not null,
  precio numeric not null check (precio >= 0),
  activo boolean not null default true,
  orden int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_combos_negocio on combos(negocio_id);

create table if not exists combo_grupos (
  id uuid primary key default uuid_generate_v4(),
  combo_id uuid not null references combos(id) on delete cascade,
  nombre text not null,
  cantidad int not null default 1 check (cantidad > 0),
  es_cortesia boolean not null default false,
  orden int not null default 0
);
create index if not exists idx_combo_grupos_combo on combo_grupos(combo_id);

create table if not exists combo_grupo_opciones (
  id uuid primary key default uuid_generate_v4(),
  grupo_id uuid not null references combo_grupos(id) on delete cascade,
  producto_id uuid not null references productos(id) on delete cascade,
  unique (grupo_id, producto_id)
);
create index if not exists idx_combo_opciones_grupo on combo_grupo_opciones(grupo_id);

alter table combos enable row level security;
alter table combo_grupos enable row level security;
alter table combo_grupo_opciones enable row level security;

drop policy if exists combos_select on combos;
create policy combos_select on combos
  for select using (fn_es_super_admin() or negocio_id = fn_negocio_actual());

drop policy if exists combo_grupos_select on combo_grupos;
create policy combo_grupos_select on combo_grupos
  for select using (exists (
    select 1 from combos c where c.id = combo_id
      and (fn_es_super_admin() or c.negocio_id = fn_negocio_actual())
  ));

drop policy if exists combo_opciones_select on combo_grupo_opciones;
create policy combo_opciones_select on combo_grupo_opciones
  for select using (exists (
    select 1 from combo_grupos g join combos c on c.id = g.combo_id
     where g.id = grupo_id and (fn_es_super_admin() or c.negocio_id = fn_negocio_actual())
  ));

-- 3) Marcas en los ítems del pedido ------------------------------------
-- Los componentes de un combo se guardan como ítems normales (así el
-- inventario, las barras y los reportes siguen funcionando igual). Estas
-- columnas solo sirven para agruparlos y mostrarlos como "un combo".
alter table pedido_items add column if not exists combo_instancia uuid;
alter table pedido_items add column if not exists combo_nombre text;
alter table pedido_items add column if not exists es_cortesia boolean not null default false;
alter table pedido_items add column if not exists precio_lista numeric;
create index if not exists idx_items_combo_instancia on pedido_items(combo_instancia) where combo_instancia is not null;

-- 4) Crédito a clientes --------------------------------------------------
-- cupo_credito NULL = sin tope.
alter table clientes add column if not exists cupo_credito numeric check (cupo_credito is null or cupo_credito >= 0);

create table if not exists credito_movimientos (
  id uuid primary key default uuid_generate_v4(),
  negocio_id uuid not null references negocios(id) on delete cascade,
  cliente_id uuid not null references clientes(id) on delete cascade,
  tipo text not null check (tipo in ('cargo', 'abono')),
  monto numeric not null check (monto > 0),
  pedido_id uuid references pedidos(id) on delete set null,
  caja_id uuid references cajas(id) on delete set null,
  metodo_pago text,
  nota text,
  registrado_por uuid references usuarios(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_credito_cliente on credito_movimientos(cliente_id, created_at);
create index if not exists idx_credito_negocio on credito_movimientos(negocio_id);
create index if not exists idx_credito_caja on credito_movimientos(caja_id);

alter table credito_movimientos enable row level security;
drop policy if exists credito_select on credito_movimientos;
create policy credito_select on credito_movimientos
  for select using (fn_es_super_admin() or negocio_id = fn_negocio_actual());

-- El método "crédito" también se registra como una línea de pago del pedido.
alter table pedido_pagos drop constraint if exists pedido_pagos_metodo_check;
alter table pedido_pagos add constraint pedido_pagos_metodo_check
  check (metodo in ('efectivo', 'tarjeta', 'transferencia', 'credito'));

-- Los abonos que entran a caja se marcan para poder mostrarlos aparte.
alter table movimientos_caja add column if not exists es_abono_credito boolean not null default false;

-- pedidos.metodo_pago es un enum: se le agrega 'credito'. (Si tu versión de
-- Postgres no permite esta línea dentro de una transacción, córrela sola.)
alter type metodo_pago add value if not exists 'credito';

select '011 aplicada: combos, cortesías y crédito listos.' as resultado;
