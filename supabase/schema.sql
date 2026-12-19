-- =====================================================================
-- Café & Queijo — banco de dados (Supabase / PostgreSQL)
-- Cole este arquivo INTEIRO no SQL Editor do Supabase e clique em "Run".
-- Pode rodar de novo sem perder dados (ele só cria o que falta e atualiza as funções).
-- =====================================================================
set client_min_messages = warning;
create extension if not exists pgcrypto;

-- =====================================================================
-- 1. USUÁRIOS E PAPÉIS (dono vê tudo; ajudante lança e consulta)
-- =====================================================================
create table if not exists public.perfis (
  id uuid primary key references auth.users (id) on delete cascade,
  nome text,
  email text,
  papel text not null default 'ajudante' check (papel in ('dono', 'ajudante')),
  criado_em timestamptz not null default now()
);

create or replace function public.criar_perfil_novo_usuario()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfis (id, email, nome, papel)
  values (new.id, new.email, split_part(new.email, '@', 1),
          case when exists (select 1 from public.perfis where papel = 'dono') then 'ajudante' else 'dono' end)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.criar_perfil_novo_usuario();

insert into public.perfis (id, email, nome)
select id, email, split_part(email, '@', 1) from auth.users on conflict (id) do nothing;
update public.perfis set papel = 'dono'
where id = (select id from public.perfis order by criado_em limit 1)
  and not exists (select 1 from public.perfis where papel = 'dono');

create or replace function public.eh_dono()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where id = auth.uid() and papel = 'dono');
$$;

create or replace function public.eh_servico()
returns boolean language sql stable as $$
  select coalesce(auth.role(), '') = 'service_role';
$$;

-- =====================================================================
-- 2. CONTAS DE MARKETPLACE, TARIFAS E CUSTOS DE VENDA
-- =====================================================================
create table if not exists public.contas (
  id serial primary key,
  nome text not null unique,
  marketplace text not null check (marketplace in ('mercadolivre', 'shopee', 'amazon', 'site')),
  cor text,
  dias_liberacao int not null default 15,     -- dias até o dinheiro ser liberado (contas a receber)
  ativa boolean not null default true,
  criado_em timestamptz not null default now()
);

update public.contas set nome = 'Shopee 1' where nome = 'Shopee'
  and not exists (select 1 from public.contas where nome = 'Shopee 1');

insert into public.contas (nome, marketplace, cor, dias_liberacao) values
  ('Mercado Livre 1', 'mercadolivre', '#e0b100', 15),
  ('Mercado Livre 2', 'mercadolivre', '#9c7c00', 15),
  ('Shopee 1',        'shopee',       '#ee4d2d', 15),
  ('Shopee 2',        'shopee',       '#f57224', 15),
  ('Amazon 1',        'amazon',       '#232f3e', 14),
  ('Amazon 2',        'amazon',       '#ff9900', 14)
on conflict (nome) do nothing;

-- Site próprio (Shopify, cafeequeijo.com.br, no ar desde 02/12/2026)
alter table public.contas drop constraint if exists contas_marketplace_check;
alter table public.contas add constraint contas_marketplace_check check (marketplace in ('mercadolivre', 'shopee', 'amazon', 'site'));
insert into public.contas (nome, marketplace, cor, dias_liberacao) values ('Site', 'site', '#3c1505', 30)
on conflict (nome) do nothing;

-- Tarifas por conta com data de vigência. faixas = custo fixo/frete por faixa de preço:
-- [{"de":0,"ate":79.89,"valor":6.75}, ...]  ("ate": null = sem limite)
create table if not exists public.tarifas (
  id serial primary key,
  conta_id int not null references public.contas (id) on delete cascade,
  vigente_desde date not null default current_date,
  comissao_pct numeric(6,3) not null default 0,
  tarifa_fixa numeric(10,2) not null default 0,     -- por unidade vendida (ex.: Shopee R$ 4)
  faixas jsonb not null default '[]'::jsonb,
  observacao text,
  criado_em timestamptz not null default now(),
  unique (conta_id, vigente_desde)
);

insert into public.tarifas (conta_id, vigente_desde, comissao_pct, tarifa_fixa, faixas, observacao)
select c.id, date '2025-01-01',
  case c.marketplace when 'mercadolivre' then 14 when 'shopee' then 20 when 'site' then 7 else 15 end,
  case c.marketplace when 'shopee' then 4 else 0 end,
  case c.marketplace when 'mercadolivre' then
    '[{"de":0,"ate":79.89,"valor":6.75},{"de":79.9,"ate":99.99,"valor":11.79},{"de":100,"ate":119.99,"valor":13.97},
      {"de":120,"ate":149.99,"valor":15.96},{"de":150,"ate":199.99,"valor":17.96},{"de":200,"ate":null,"valor":19.95}]'::jsonb
  else '[]'::jsonb end,
  case c.marketplace when 'mercadolivre' then 'Clássico 14% / Premium 19%: ajuste a comissão por produto na Precificação'
                     when 'amazon' then 'Valores de exemplo: revise conforme sua categoria'
                     when 'site' then 'Shopify 2% + Mercado Pago (cartão ~4,98%; Pix menor)' else null end
from public.contas c
where not exists (select 1 from public.tarifas t where t.conta_id = c.id);

-- Custos por venda e parâmetros gerais (linha única, id = 1)
create table if not exists public.config_geral (
  id int primary key default 1 check (id = 1),
  embalagem numeric(10,2) not null default 1,         -- R$ por venda (embalagem, etiqueta, fita)
  custos_indiretos numeric(10,2) not null default 1,  -- R$ por venda (transporte, contador...)
  ads_pct numeric(6,3) not null default 5,            -- % do preço
  imposto_pct numeric(6,3) not null default 0,        -- % sobre faturamento (Simples Nacional...)
  margem_alvo_pct numeric(6,3) not null default 25,
  dias_media_vendas int not null default 30,          -- 30, 60 ou 90
  dias_seguranca int not null default 7,              -- estoque de segurança (dias)
  dias_cobertura_alvo int not null default 45,        -- quanto comprar (dias de venda)
  dias_produto_parado int not null default 60,
  saldo_caixa numeric(12,2) not null default 0,       -- saldo inicial para o fluxo de caixa
  atualizado_em timestamptz not null default now()
);
insert into public.config_geral (id) values (1) on conflict do nothing;

-- =====================================================================
-- 3. CONEXÕES COM APIs (Mercado Livre agora; outras no futuro)
-- =====================================================================
create table if not exists public.conexoes (
  conta_id int primary key references public.contas (id) on delete cascade,
  status text not null default 'desconectada' check (status in ('desconectada', 'conectada', 'expirada', 'erro')),
  seller_id text,
  apelido text,
  token_expira_em timestamptz,
  ultimo_sync timestamptz,
  ultimo_erro text,
  conectado_em timestamptz,
  atualizado_em timestamptz not null default now()
);
insert into public.conexoes (conta_id) select id from public.contas on conflict do nothing;

-- Tokens: RLS ligado e SEM políticas = só o servidor (Edge Functions) acessa
create table if not exists public.conexoes_tokens (
  conta_id int primary key references public.contas (id) on delete cascade,
  access_token text,
  refresh_token text,
  expira_em timestamptz,
  extra jsonb not null default '{}'::jsonb,
  renovando_em timestamptz,
  atualizado_em timestamptz not null default now()
);

create table if not exists public.config_segura (
  chave text primary key,
  valor text not null,
  atualizado_em timestamptz not null default now()
);

create table if not exists public.oauth_states (
  state text primary key,
  conta_id int not null references public.contas (id) on delete cascade,
  retorno text,
  criado_por uuid,
  criado_em timestamptz not null default now()
);

create table if not exists public.sync_logs (
  id bigserial primary key,
  conta_id int references public.contas (id) on delete cascade,
  tipo text not null,
  status text not null default 'ok' check (status in ('ok', 'erro', 'aviso')),
  mensagem text,
  detalhes jsonb,
  criado_em timestamptz not null default now()
);
create index if not exists idx_sync_logs on public.sync_logs (criado_em desc);

-- =====================================================================
-- 4. FORNECEDORES, LOCAIS, PRODUTOS (PEÇAS E KITS)
-- =====================================================================
create table if not exists public.fornecedores (
  id serial primary key,
  nome text not null,
  documento text,
  contato text,
  telefone text,
  email text,
  tipo text not null default 'comum' check (tipo in ('comum', 'aliexpress')),
  prazo_entrega_dias int not null default 30,
  observacao text,
  criado_em timestamptz not null default now()
);
insert into public.fornecedores (nome, tipo, prazo_entrega_dias, observacao)
select 'AliExpress', 'aliexpress', 30, 'Pedidos importados pelo botão "Importar AliExpress"'
where not exists (select 1 from public.fornecedores where tipo = 'aliexpress');

create table if not exists public.locais (
  id serial primary key,
  nome text not null unique,
  padrao boolean not null default false,   -- local de onde as vendas baixam
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
insert into public.locais (nome, padrao)
select 'Principal', true where not exists (select 1 from public.locais);

create table if not exists public.produtos (
  id serial primary key,
  sku text not null unique,
  nome text not null,
  tipo text not null default 'peca' check (tipo in ('peca', 'kit')),
  categoria text,
  unidade text not null default 'un',
  estoque_real numeric(12,3) not null default 0,    -- soma de todos os locais (só peças)
  estoque_minimo numeric(12,3) not null default 0,
  custo_medio numeric(12,4) not null default 0,     -- só peças; kits calculam pela lista de peças
  preco_venda numeric(12,2) not null default 0,     -- preço padrão (cada conta pode ter o seu)
  margem_alvo_pct numeric(6,3),                     -- vazio = usa a margem geral
  custo_embalagem numeric(10,2),                    -- vazio = usa o custo geral
  fornecedor_id int references public.fornecedores (id) on delete set null,
  prazo_entrega_dias int,                           -- vazio = prazo do fornecedor
  ativo boolean not null default true,
  observacao text,
  criado_em timestamptz not null default now()
);

-- Regras de custo do Paulo:
--  custo_fixo: a peça sempre custa este valor (ex.: tamper Dolce Gusto R$ 25, porta-filtro R$ 50). Quando ela vem
--              dentro de um kit comprado, sai do total do kit por esse valor e o resto é dividido igualmente entre as
--              outras peças do kit (ex.: 3 cápsulas + tamper; porta-filtro + 3 cestas).
--  custo_igual_a: usa o mesmo custo de outra peça (ex.: cápsula de leite = cápsula de café).
alter table public.produtos add column if not exists custo_fixo numeric(12,2);
alter table public.produtos add column if not exists custo_igual_a int references public.produtos (id) on delete set null;

-- Lista de peças de cada kit
create table if not exists public.kit_componentes (
  kit_id int not null references public.produtos (id) on delete cascade,
  peca_id int not null references public.produtos (id) on delete restrict,
  quantidade numeric(12,3) not null check (quantidade > 0),
  primary key (kit_id, peca_id)
);

create or replace function public.validar_kit()
returns trigger language plpgsql as $$
begin
  if (select tipo from produtos where id = new.kit_id) <> 'kit' then
    raise exception 'Só produtos do tipo "kit" têm lista de peças.';
  end if;
  if (select tipo from produtos where id = new.peca_id) <> 'peca' then
    raise exception 'A lista de peças só pode conter peças (não outro kit).';
  end if;
  return new;
end $$;
drop trigger if exists trg_validar_kit on public.kit_componentes;
create trigger trg_validar_kit before insert or update on public.kit_componentes
  for each row execute function public.validar_kit();

-- Estoque por local
create table if not exists public.estoque_locais (
  produto_id int not null references public.produtos (id) on delete cascade,
  local_id int not null references public.locais (id) on delete restrict,
  quantidade numeric(12,3) not null default 0,
  localizacao text,                  -- ex.: "Armário do fundo, prateleira 2"
  primary key (produto_id, local_id)
);

-- Estoque e custo só mudam pelas funções oficiais (vendas, compras, ajustes)
create or replace function public.proteger_estoque()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.rpc', true), '') <> 'on' then
    if tg_table_name = 'produtos' then
      if tg_op = 'INSERT' then
        new.estoque_real := 0;
      elsif new.estoque_real is distinct from old.estoque_real or new.custo_medio is distinct from old.custo_medio then
        raise exception 'Estoque e custo médio só mudam por vendas, compras recebidas ou ajustes.';
      elsif new.tipo is distinct from old.tipo and old.estoque_real <> 0 then
        raise exception 'Zere o estoque antes de transformar esta peça em kit.';
      end if;
    else
      if tg_op = 'INSERT' then
        new.quantidade := 0;
      elsif new.quantidade is distinct from old.quantidade then
        raise exception 'A quantidade só muda por vendas, compras, ajustes ou transferências.';
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_proteger_estoque on public.produtos;
create trigger trg_proteger_estoque before insert or update on public.produtos
  for each row execute function public.proteger_estoque();
drop trigger if exists trg_proteger_estoque_local on public.estoque_locais;
create trigger trg_proteger_estoque_local before insert or update on public.estoque_locais
  for each row execute function public.proteger_estoque();

-- Produto x conta: estoque FICTÍCIO do anúncio, preço na conta e exceções de tarifa
create table if not exists public.produto_conta (
  produto_id int not null references public.produtos (id) on delete cascade,
  conta_id int not null references public.contas (id) on delete cascade,
  quantidade_anuncio numeric(12,3) not null default 0,  -- número exibido no anúncio (só controle)
  preco numeric(12,2),                                  -- preço atual nesta conta
  comissao_pct numeric(6,3),                            -- vazio = tarifa da conta
  ads_pct numeric(6,3),                                 -- vazio = ADS geral
  ativo boolean not null default true,
  atualizado_em timestamptz not null default now(),
  primary key (produto_id, conta_id)
);

-- Anúncios de cada conta (lista vinda da API ou das planilhas) e o vínculo com o SKU
create table if not exists public.anuncios (
  id serial primary key,
  conta_id int not null references public.contas (id) on delete cascade,
  codigo text not null,                -- MLB123, MLB123:variação, SKU da Amazon, nome+variação...
  item_id text,
  variacao_id text,
  titulo text,
  variacao_descricao text,
  sku_marketplace text,
  produto_id int references public.produtos (id) on delete set null,
  unidades_por_venda numeric(12,3) not null default 1,
  preco numeric(12,2),
  quantidade_anuncio numeric(12,3),
  status_anuncio text,
  link text,
  imagem text,
  sincronizado_em timestamptz,
  criado_em timestamptz not null default now(),
  unique (conta_id, codigo)
);

create table if not exists public.movimentos_estoque (
  id bigserial primary key,
  produto_id int not null references public.produtos (id) on delete cascade,
  local_id int references public.locais (id),
  tipo text not null check (tipo in ('venda', 'cancelamento_venda', 'devolucao', 'compra', 'ajuste',
                                     'transferencia', 'inicial', 'ajuste_custo')),
  quantidade numeric(12,3) not null,
  saldo_apos numeric(12,3),
  motivo text,
  observacao text,
  venda_id bigint,
  pedido_compra_id bigint,
  custo_unitario numeric(12,4),
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now()
);
create index if not exists idx_mov_produto on public.movimentos_estoque (produto_id, criado_em desc);
create index if not exists idx_mov_tipo_data on public.movimentos_estoque (tipo, criado_em);

-- =====================================================================
-- 5. VENDAS
-- =====================================================================
create table if not exists public.vendas (
  id bigserial primary key,
  conta_id int not null references public.contas (id),
  data timestamptz not null default now(),
  codigo_externo text,
  comprador text,
  taxa_marketplace numeric(12,2) not null default 0,   -- tarifas reais cobradas
  frete numeric(12,2) not null default 0,              -- frete pago pelo vendedor
  taxa_prevista numeric(12,2) not null default 0,      -- pela tabela de tarifas (lucro planejado)
  frete_previsto numeric(12,2) not null default 0,
  custo_embalagem numeric(10,2) not null default 0,    -- retrato dos custos no dia da venda
  custo_indireto numeric(10,2) not null default 0,
  ads_pct numeric(6,3) not null default 0,
  imposto_pct numeric(6,3) not null default 0,
  status text not null default 'concluida' check (status in ('concluida', 'cancelada', 'devolvida')),
  origem text not null default 'manual' check (origem in ('manual', 'importacao', 'api', 'historico')),
  previsao_recebimento date,
  valor_recebido numeric(12,2),                        -- conciliação
  data_recebimento date,
  observacao text,
  envio jsonb,
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now()
);
create unique index if not exists uq_venda_externa on public.vendas (conta_id, codigo_externo) where codigo_externo is not null;
create index if not exists idx_vendas_data on public.vendas (data);

create table if not exists public.venda_itens (
  id bigserial primary key,
  venda_id bigint not null references public.vendas (id) on delete cascade,
  produto_id int not null references public.produtos (id),
  quantidade numeric(12,3) not null check (quantidade > 0),
  preco_unitario numeric(12,2) not null default 0,
  custo_unitario numeric(12,4) not null default 0
);
create index if not exists idx_venda_itens_venda on public.venda_itens (venda_id);

create table if not exists public.pedidos_externos (
  id bigserial primary key,
  conta_id int not null references public.contas (id) on delete cascade,
  codigo text not null,
  status_externo text,
  situacao text not null default 'recebido'
    check (situacao in ('recebido', 'importado', 'pendente_vinculo', 'ignorado', 'cancelado', 'erro')),
  mensagem text,
  venda_id bigint references public.vendas (id) on delete set null,
  dados jsonb,
  atualizado_em timestamptz not null default now(),
  unique (conta_id, codigo)
);

-- =====================================================================
-- 6. COMPRAS E CONTAS A PAGAR
-- =====================================================================
create table if not exists public.pedidos_compra (
  id bigserial primary key,
  fornecedor_id int not null references public.fornecedores (id),
  status text not null default 'rascunho' check (status in ('rascunho', 'enviado', 'recebido', 'cancelado')),
  data_pedido date not null default current_date,
  previsao_chegada date,
  data_recebimento date,
  local_id int references public.locais (id),
  numero_externo text,
  status_externo text,
  rastreio text,
  moeda text not null default 'BRL',
  cotacao numeric(12,4) not null default 1,
  total_original numeric(12,2),
  -- custos extras em R$ (rateados por valor entre as peças ao receber)
  frete numeric(12,2) not null default 0,
  imposto_importacao numeric(12,2) not null default 0,
  icms numeric(12,2) not null default 0,
  iof numeric(12,2) not null default 0,
  outras_despesas numeric(12,2) not null default 0,
  forma_pagamento text check (forma_pagamento in ('pix', 'boleto', 'cartao', 'dinheiro', 'outro')),
  parcelas int not null default 1,
  primeiro_vencimento date,
  origem text not null default 'manual' check (origem in ('manual', 'aliexpress', 'historico')),
  observacao text,
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now()
);
create unique index if not exists uq_pedido_externo on public.pedidos_compra (fornecedor_id, numero_externo) where numero_externo is not null;

create table if not exists public.pedido_compra_itens (
  id bigserial primary key,
  pedido_id bigint not null references public.pedidos_compra (id) on delete cascade,
  produto_id int not null references public.produtos (id),
  quantidade numeric(12,3) not null check (quantidade > 0),
  custo_unitario numeric(12,4) not null default 0,     -- R$ sem frete/impostos
  descricao_externa text,
  variacao_externa text,
  preco_original numeric(12,2)
);

create table if not exists public.mapeamento_itens_fornecedor (
  id serial primary key,
  fornecedor_id int not null references public.fornecedores (id) on delete cascade,
  chave text not null,
  descricao text,
  produto_id int references public.produtos (id) on delete cascade,  -- null = ignorar
  unidades_por_item numeric(12,3) not null default 1,
  criado_em timestamptz not null default now(),
  unique (fornecedor_id, chave)
);

create table if not exists public.contas_pagar (
  id bigserial primary key,
  descricao text not null,
  categoria text not null default 'compra',
  valor numeric(12,2) not null,
  vencimento date not null,
  pago_em date,
  pedido_compra_id bigint references public.pedidos_compra (id) on delete cascade,
  parcela text,
  observacao text,
  criado_em timestamptz not null default now()
);
create index if not exists idx_contas_pagar_venc on public.contas_pagar (vencimento);

-- =====================================================================
-- 7. FUNÇÕES DE CÁLCULO
-- =====================================================================
create or replace function public.local_padrao()
returns int language sql stable as $$
  select id from public.locais where ativo order by padrao desc, id limit 1;
$$;

create or replace function public.valor_faixa(p_faixas jsonb, p_preco numeric)
returns numeric language sql immutable as $$
  select coalesce((
    select (f->>'valor')::numeric from jsonb_array_elements(coalesce(p_faixas, '[]')) f
    where p_preco >= coalesce((f->>'de')::numeric, 0)
      and (f->>'ate' is null or p_preco <= (f->>'ate')::numeric + 0.004)
    order by coalesce((f->>'de')::numeric, 0) desc limit 1), 0);
$$;

create or replace function public.tarifa_vigente(p_conta int, p_data date)
returns public.tarifas language sql stable as $$
  select * from public.tarifas where conta_id = p_conta and vigente_desde <= p_data
  order by vigente_desde desc limit 1;
$$;

-- custo de um produto (peça = custo médio; kit = soma das peças)
create or replace function public.custo_produto(p_id int)
returns numeric language sql stable as $$
  select case when p.tipo = 'kit'
    then coalesce((select sum(k.quantidade * pc.custo_medio) from public.kit_componentes k
                   join public.produtos pc on pc.id = k.peca_id where k.kit_id = p.id), 0)
    else p.custo_medio end
  from public.produtos p where p.id = p_id;
$$;

-- =====================================================================
-- 8. FUNÇÕES QUE MEXEM NO ESTOQUE (tudo em transação)
-- =====================================================================
create or replace function public._mover_estoque(
  p_produto int, p_local int, p_qtd numeric, p_tipo text, p_motivo text, p_obs text,
  p_venda bigint, p_pedido bigint, p_custo numeric
) returns numeric language plpgsql security definer set search_path = public as $$
declare v_saldo numeric; v_tipo text; v_local int := coalesce(p_local, local_padrao());
begin
  select tipo into v_tipo from produtos where id = p_produto;
  if v_tipo is null then raise exception 'Produto % não encontrado', p_produto; end if;
  if v_tipo = 'kit' then raise exception 'Kits não têm estoque próprio: o estoque é das peças.'; end if;
  perform set_config('app.rpc', 'on', true);
  insert into estoque_locais (produto_id, local_id, quantidade) values (p_produto, v_local, 0)
    on conflict do nothing;
  update estoque_locais set quantidade = quantidade + p_qtd where produto_id = p_produto and local_id = v_local;
  update produtos set estoque_real = estoque_real + p_qtd where id = p_produto returning estoque_real into v_saldo;
  insert into movimentos_estoque (produto_id, local_id, tipo, quantidade, saldo_apos, motivo, observacao,
                                  venda_id, pedido_compra_id, custo_unitario)
  values (p_produto, v_local, p_tipo, p_qtd, v_saldo, p_motivo, p_obs, p_venda, p_pedido, p_custo);
  return v_saldo;
end $$;
revoke all on function public._mover_estoque from public, anon, authenticated;

-- Registrar venda. Kits baixam as peças. "historico": true = só registra (não mexe no estoque).
-- p = {conta_id, data, codigo_externo, comprador, taxa_marketplace, frete, origem, observacao,
--      local_id, historico, usar_taxa_prevista, itens:[{produto_id, quantidade, preco_unitario}]}
-- Retorna o id, ou NULL se a venda (conta + codigo_externo) já existia.
create or replace function public.registrar_venda(p_venda jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_id bigint; v_item jsonb; v_custo numeric; v_tipo text; v_nome text; k record;
  v_conta int := (p_venda->>'conta_id')::int;
  v_data timestamptz := coalesce((p_venda->>'data')::timestamptz, now());
  v_hist boolean := coalesce((p_venda->>'historico')::boolean, false);
  v_cfg config_geral%rowtype; v_tar tarifas%rowtype; v_pc produto_conta%rowtype;
  v_qtd numeric; v_preco numeric; v_tx numeric := 0; v_fr numeric := 0; v_ads_soma numeric := 0; v_rec numeric := 0;
begin
  if auth.uid() is null and not eh_servico() then raise exception 'Faça login.'; end if;
  if jsonb_array_length(coalesce(p_venda->'itens', '[]')) = 0 then raise exception 'A venda precisa de pelo menos um item.'; end if;
  if v_hist and not eh_dono() then raise exception 'Apenas o dono pode importar histórico.'; end if;
  if nullif(p_venda->>'codigo_externo', '') is not null and exists (
     select 1 from vendas where conta_id = v_conta and codigo_externo = p_venda->>'codigo_externo') then
    return null;
  end if;

  select * into v_cfg from config_geral where id = 1;
  select * into v_tar from tarifa_vigente(v_conta, v_data::date);

  insert into vendas (conta_id, data, codigo_externo, comprador, taxa_marketplace, frete, origem, observacao,
                      custo_embalagem, custo_indireto, imposto_pct, previsao_recebimento)
  values (v_conta, v_data, nullif(p_venda->>'codigo_externo', ''), nullif(p_venda->>'comprador', ''),
          coalesce((p_venda->>'taxa_marketplace')::numeric, 0), coalesce((p_venda->>'frete')::numeric, 0),
          case when v_hist then 'historico' else coalesce(p_venda->>'origem', 'manual') end,
          nullif(p_venda->>'observacao', ''),
          coalesce(v_cfg.embalagem, 0), coalesce(v_cfg.custos_indiretos, 0), coalesce(v_cfg.imposto_pct, 0),
          (v_data + make_interval(days => (select dias_liberacao from contas where id = v_conta)))::date)
  returning id into v_id;

  for v_item in select * from jsonb_array_elements(p_venda->'itens') loop
    select tipo, nome into v_tipo, v_nome from produtos where id = (v_item->>'produto_id')::int;
    if v_tipo is null then raise exception 'Produto % não existe.', v_item->>'produto_id'; end if;
    v_qtd := (v_item->>'quantidade')::numeric;
    v_preco := coalesce((v_item->>'preco_unitario')::numeric, 0);
    v_custo := coalesce((v_item->>'custo_unitario')::numeric, custo_produto((v_item->>'produto_id')::int), 0);
    insert into venda_itens (venda_id, produto_id, quantidade, preco_unitario, custo_unitario)
    values (v_id, (v_item->>'produto_id')::int, v_qtd, v_preco, v_custo);

    -- tarifas previstas pela tabela (por unidade) -> lucro planejado
    select * into v_pc from produto_conta where produto_id = (v_item->>'produto_id')::int and conta_id = v_conta;
    v_tx := v_tx + v_qtd * (v_preco * coalesce(v_pc.comissao_pct, v_tar.comissao_pct, 0) / 100 + coalesce(v_tar.tarifa_fixa, 0));
    v_fr := v_fr + v_qtd * valor_faixa(v_tar.faixas, v_preco);
    v_ads_soma := v_ads_soma + coalesce(v_pc.ads_pct, v_cfg.ads_pct, 0) * v_qtd * v_preco;
    v_rec := v_rec + v_qtd * v_preco;

    if not v_hist then
      if v_tipo = 'kit' then
        if not exists (select 1 from kit_componentes where kit_id = (v_item->>'produto_id')::int) then
          raise exception 'O kit "%" ainda não tem lista de peças. Cadastre em Produtos.', v_nome;
        end if;
        for k in select kc.peca_id, kc.quantidade, pc.custo_medio from kit_componentes kc
                 join produtos pc on pc.id = kc.peca_id where kc.kit_id = (v_item->>'produto_id')::int loop
          perform _mover_estoque(k.peca_id, (p_venda->>'local_id')::int, -(v_qtd * k.quantidade), 'venda',
                                 null, 'Kit: ' || v_nome, v_id, null, k.custo_medio);
        end loop;
      else
        perform _mover_estoque((v_item->>'produto_id')::int, (p_venda->>'local_id')::int, -v_qtd, 'venda',
                               null, null, v_id, null, v_custo);
      end if;
    end if;
  end loop;

  update vendas set taxa_prevista = round(v_tx, 2), frete_previsto = round(v_fr, 2),
         ads_pct = case when v_rec > 0 then round(v_ads_soma / v_rec, 3) else coalesce(v_cfg.ads_pct, 0) end
  where id = v_id;
  -- planilha sem coluna de taxa: usa a tarifa prevista pela tabela
  if coalesce((p_venda->>'usar_taxa_prevista')::boolean, false) then
    update vendas set taxa_marketplace = taxa_prevista where id = v_id;
  end if;
  return v_id;
end $$;

-- Cancelar (devolve estoque) ou registrar devolução (p_volta_estoque = false se o item voltou estragado)
create or replace function public.cancelar_venda(p_venda_id bigint, p_status text default 'cancelada', p_volta_estoque boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare r record; v_origem text;
begin
  if not (eh_dono() or eh_servico()) then raise exception 'Apenas o dono pode cancelar vendas.'; end if;
  if p_status not in ('cancelada', 'devolvida') then raise exception 'Status inválido.'; end if;
  select origem into v_origem from vendas where id = p_venda_id and status = 'concluida';
  if not found then raise exception 'Venda não encontrada ou já cancelada.'; end if;
  update vendas set status = p_status where id = p_venda_id;
  if p_volta_estoque and v_origem <> 'historico' then
    -- se a peça baixada na venda virou kit depois, devolve as peças do kit
    for r in select m.produto_id, -m.quantidade as qtd, m.custo_unitario, m.local_id, p.tipo from movimentos_estoque m
             join produtos p on p.id = m.produto_id
             where m.venda_id = p_venda_id and m.tipo = 'venda' loop
      if r.tipo = 'kit' then
        perform _mover_estoque(k.peca_id, r.local_id, r.qtd * k.quantidade,
          case when p_status = 'devolvida' then 'devolucao' else 'cancelamento_venda' end,
          null, 'Estorno da venda #' || p_venda_id, p_venda_id, null, null)
        from kit_componentes k where k.kit_id = r.produto_id;
      else
        perform _mover_estoque(r.produto_id, r.local_id, r.qtd,
          case when p_status = 'devolvida' then 'devolucao' else 'cancelamento_venda' end,
          null, 'Estorno da venda #' || p_venda_id, p_venda_id, null, r.custo_unitario);
      end if;
    end loop;
  end if;
end $$;

-- Ajuste manual. p_operacao: 'entrada' | 'saida' | 'definir' (contagem de inventário)
create or replace function public.ajustar_estoque(
  p_produto_id int, p_local_id int, p_operacao text, p_quantidade numeric, p_motivo text, p_observacao text default null
) returns numeric language plpgsql security definer set search_path = public as $$
declare v_atual numeric; v_delta numeric; v_local int := coalesce(p_local_id, local_padrao());
begin
  if auth.uid() is null then raise exception 'Faça login.'; end if;
  if p_motivo not in ('perda', 'vencimento', 'inventario', 'avaria', 'consumo', 'inicial', 'outro') then
    raise exception 'Motivo inválido.';
  end if;
  if p_motivo = 'inicial' and not eh_dono() then raise exception 'Apenas o dono lança estoque inicial.'; end if;
  perform 1 from produtos where id = p_produto_id for update;
  select coalesce((select quantidade from estoque_locais where produto_id = p_produto_id and local_id = v_local), 0) into v_atual;
  v_delta := case p_operacao when 'entrada' then abs(p_quantidade) when 'saida' then -abs(p_quantidade)
                             when 'definir' then p_quantidade - v_atual end;
  if v_delta is null then raise exception 'Operação inválida.'; end if;
  if v_delta = 0 then return v_atual; end if;
  perform _mover_estoque(p_produto_id, v_local, v_delta, case when p_motivo = 'inicial' then 'inicial' else 'ajuste' end,
                         p_motivo, p_observacao, null, null, null);
  return v_atual + v_delta;
end $$;

create or replace function public.transferir_estoque(p_produto_id int, p_de int, p_para int, p_quantidade numeric, p_obs text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Faça login.'; end if;
  if p_de = p_para then raise exception 'Escolha locais diferentes.'; end if;
  if p_quantidade <= 0 then raise exception 'Quantidade deve ser maior que zero.'; end if;
  perform _mover_estoque(p_produto_id, p_de, -p_quantidade, 'transferencia', null, coalesce(p_obs, 'Transferência'), null, null, null);
  perform _mover_estoque(p_produto_id, p_para, p_quantidade, 'transferencia', null, coalesce(p_obs, 'Transferência'), null, null, null);
end $$;

-- Define o custo médio na mão (importação inicial / correção). Só o dono.
create or replace function public.definir_custo(p_produto_id int, p_custo numeric, p_obs text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not eh_dono() then raise exception 'Apenas o dono pode alterar o custo.'; end if;
  if (select tipo from produtos where id = p_produto_id) = 'kit' then
    raise exception 'O custo do kit é calculado pelas peças.';
  end if;
  perform set_config('app.rpc', 'on', true);
  update produtos set custo_medio = round(p_custo, 4) where id = p_produto_id;
  insert into movimentos_estoque (produto_id, tipo, quantidade, motivo, observacao, custo_unitario)
  values (p_produto_id, 'ajuste_custo', 0, 'outro', coalesce(p_obs, 'Custo definido manualmente'), p_custo);
end $$;

-- Gera/atualiza as parcelas em "contas a pagar" de um pedido de compra (não mexe nas já pagas)
create or replace function public.gerar_contas_pagar(p_pedido_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_ped pedidos_compra%rowtype; v_total numeric; v_pago numeric; v_n int; v_qpagas int; i int; v_forn text;
begin
  if not eh_dono() then raise exception 'Apenas o dono.'; end if;
  select * into v_ped from pedidos_compra where id = p_pedido_id;
  delete from contas_pagar where pedido_compra_id = p_pedido_id and pago_em is null;
  if v_ped.status = 'cancelado' or v_ped.origem = 'historico' or v_ped.forma_pagamento is null then return; end if;
  select nome into v_forn from fornecedores where id = v_ped.fornecedor_id;
  select coalesce(sum(quantidade * custo_unitario), 0) into v_total from pedido_compra_itens where pedido_id = p_pedido_id;
  v_total := v_total + v_ped.frete + v_ped.imposto_importacao + v_ped.icms + v_ped.iof + v_ped.outras_despesas;
  select coalesce(sum(valor), 0), count(*) into v_pago, v_qpagas from contas_pagar where pedido_compra_id = p_pedido_id;
  v_n := greatest(coalesce(v_ped.parcelas, 1), 1);
  if v_total - v_pago <= 0 or v_qpagas >= v_n then return; end if;
  for i in (v_qpagas + 1)..v_n loop
    insert into contas_pagar (descricao, categoria, valor, vencimento, pedido_compra_id, parcela)
    values ('Compra #' || p_pedido_id || ' — ' || coalesce(v_forn, ''), 'compra',
            round((v_total - v_pago) / (v_n - v_qpagas), 2),
            (coalesce(v_ped.primeiro_vencimento, v_ped.data_pedido) + make_interval(months => i - 1))::date,
            p_pedido_id, i || '/' || v_n);
  end loop;
end $$;

-- Atualiza um pedido de compra (cabeçalho + itens + parcelas) numa única transação:
-- se algo falhar no meio, nada muda (antes o app apagava e reinseria os itens em chamadas separadas).
create or replace function public.atualizar_pedido_compra(p_id bigint, p jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
begin
  if not eh_dono() then raise exception 'Apenas o dono pode editar pedidos.'; end if;
  if jsonb_array_length(coalesce(p->'itens', '[]'::jsonb)) = 0 then raise exception 'Adicione pelo menos um item.'; end if;
  update pedidos_compra set
    fornecedor_id = (p->>'fornecedor_id')::int, status = p->>'status', data_pedido = (p->>'data_pedido')::date,
    previsao_chegada = nullif(p->>'previsao_chegada', '')::date, local_id = nullif(p->>'local_id', '')::int,
    frete = coalesce((p->>'frete')::numeric, 0), imposto_importacao = coalesce((p->>'imposto_importacao')::numeric, 0),
    icms = coalesce((p->>'icms')::numeric, 0), iof = coalesce((p->>'iof')::numeric, 0), outras_despesas = coalesce((p->>'outras_despesas')::numeric, 0),
    forma_pagamento = nullif(p->>'forma_pagamento', ''), parcelas = coalesce((p->>'parcelas')::int, 1),
    primeiro_vencimento = nullif(p->>'primeiro_vencimento', '')::date, rastreio = nullif(p->>'rastreio', ''), observacao = nullif(p->>'observacao', '')
  where id = p_id;
  if not found then raise exception 'Pedido % não encontrado.', p_id; end if;
  delete from pedido_compra_itens where pedido_id = p_id;
  insert into pedido_compra_itens (pedido_id, produto_id, quantidade, custo_unitario, descricao_externa, variacao_externa, preco_original)
  select p_id, (i->>'produto_id')::int, (i->>'quantidade')::numeric, coalesce((i->>'custo_unitario')::numeric, 0),
         nullif(i->>'descricao_externa', ''), nullif(i->>'variacao_externa', ''), nullif(i->>'preco_original', '')::numeric
  from jsonb_array_elements(p->'itens') i;
  perform gerar_contas_pagar(p_id);
  return p_id;
end $$;

-- Cria pedido de compra com itens. Retorna id, ou NULL se o nº externo já existe para o fornecedor.
-- origem 'historico' = pedido antigo: fica "recebido" sem mexer no estoque nem no custo.
create or replace function public.criar_pedido_compra(p jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_item jsonb; v_hist boolean := coalesce(p->>'origem', '') = 'historico';
begin
  if not eh_dono() then raise exception 'Apenas o dono pode criar pedidos de compra.'; end if;
  if nullif(p->>'numero_externo', '') is not null and exists (
     select 1 from pedidos_compra where fornecedor_id = (p->>'fornecedor_id')::int and numero_externo = p->>'numero_externo') then
    return null;
  end if;
  insert into pedidos_compra (fornecedor_id, status, data_pedido, previsao_chegada, data_recebimento, local_id,
    numero_externo, status_externo, rastreio, moeda, cotacao, total_original, frete, imposto_importacao, icms, iof,
    outras_despesas, forma_pagamento, parcelas, primeiro_vencimento, origem, observacao)
  values ((p->>'fornecedor_id')::int,
          case when v_hist then 'recebido' else coalesce(p->>'status', 'rascunho') end,
          coalesce((p->>'data_pedido')::date, current_date), (p->>'previsao_chegada')::date,
          case when v_hist then coalesce((p->>'data_pedido')::date, current_date) end,
          (p->>'local_id')::int, nullif(p->>'numero_externo', ''), nullif(p->>'status_externo', ''), nullif(p->>'rastreio', ''),
          coalesce(nullif(p->>'moeda', ''), 'BRL'), coalesce((p->>'cotacao')::numeric, 1), (p->>'total_original')::numeric,
          coalesce((p->>'frete')::numeric, 0), coalesce((p->>'imposto_importacao')::numeric, 0),
          coalesce((p->>'icms')::numeric, 0), coalesce((p->>'iof')::numeric, 0), coalesce((p->>'outras_despesas')::numeric, 0),
          nullif(p->>'forma_pagamento', ''), coalesce((p->>'parcelas')::int, 1), (p->>'primeiro_vencimento')::date,
          coalesce(p->>'origem', 'manual'), nullif(p->>'observacao', ''))
  returning id into v_id;
  for v_item in select * from jsonb_array_elements(coalesce(p->'itens', '[]')) loop
    insert into pedido_compra_itens (pedido_id, produto_id, quantidade, custo_unitario, descricao_externa, variacao_externa, preco_original)
    values (v_id, (v_item->>'produto_id')::int, (v_item->>'quantidade')::numeric, coalesce((v_item->>'custo_unitario')::numeric, 0),
            v_item->>'descricao_externa', v_item->>'variacao_externa', (v_item->>'preco_original')::numeric);
  end loop;
  perform gerar_contas_pagar(v_id);
  perform _recalcular_custos_pecas();  -- custo = média de todas as compras (regra do Paulo)
  return v_id;
end $$;

create or replace function public._receber_peca(p_peca int, p_local int, p_qtd numeric, p_custo_unit numeric, p_pedido bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_est numeric; v_ant numeric; v_novo numeric;
begin
  select greatest(estoque_real, 0), custo_medio into v_est, v_ant from produtos where id = p_peca for update;
  v_novo := case when v_est + p_qtd > 0 then (v_est * v_ant + p_qtd * p_custo_unit) / (v_est + p_qtd) else p_custo_unit end;
  perform set_config('app.rpc', 'on', true);
  update produtos set custo_medio = round(v_novo, 4) where id = p_peca;
  perform _mover_estoque(p_peca, p_local, p_qtd, 'compra', null, 'Pedido de compra #' || p_pedido, null, p_pedido, p_custo_unit);
end $$;
revoke all on function public._receber_peca from public, anon, authenticated;

-- Divide o custo de 1 kit comprado entre as peças, pela regra do Paulo:
-- peças com custo_fixo levam esse valor; o resto é dividido igualmente (por unidade) entre as demais peças.
-- Se todas forem fixas (ou o resto ficar negativo), divide proporcionalmente ao custo de referência.
create or replace function public.custo_pecas_do_kit(p_kit int, p_valor_kit numeric)
returns table (peca_id int, quantidade numeric, custo_unit numeric) language plpgsql stable set search_path = public as $$
declare v_fixo numeric; v_qtd_livre numeric; v_ref numeric;
begin
  select coalesce(sum(kc.quantidade * pc.custo_fixo) filter (where pc.custo_fixo is not null), 0),
         coalesce(sum(kc.quantidade) filter (where pc.custo_fixo is null), 0),
         coalesce(sum(kc.quantidade * greatest(coalesce(pc.custo_fixo, pc.custo_medio), 0.01)), 0)
    into v_fixo, v_qtd_livre, v_ref
    from kit_componentes kc join produtos pc on pc.id = kc.peca_id where kc.kit_id = p_kit;
  if v_qtd_livre > 0 and p_valor_kit - v_fixo >= 0 then
    return query select kc.peca_id, kc.quantidade,
      coalesce(pc.custo_fixo::numeric, (p_valor_kit - v_fixo) / v_qtd_livre)
      from kit_componentes kc join produtos pc on pc.id = kc.peca_id where kc.kit_id = p_kit;
  else
    return query select kc.peca_id, kc.quantidade,
      p_valor_kit * greatest(coalesce(pc.custo_fixo, pc.custo_medio), 0.01) / nullif(v_ref, 0)
      from kit_componentes kc join produtos pc on pc.id = kc.peca_id where kc.kit_id = p_kit;
  end if;
end $$;

-- Custo de cada peça = média (ponderada pela quantidade) do preço de TODAS as compras não canceladas, inclusive as
-- que estão a caminho, já dividindo os kits comprados pela regra; peças com custo_fixo ficam no valor fixo e
-- custo_igual_a copia o custo de outra peça. Chamada a cada compra criada/recebida e pelo recálculo manual.
create or replace function public._recalcular_custos_pecas()
returns void language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare r record; v_extra numeric;
begin
  create temp table if not exists _linhas_custo (peca_id int, qtd numeric, unit numeric) on commit drop;
  delete from _linhas_custo where true;
  for r in select i.*, p.tipo, pc.frete + pc.imposto_importacao + pc.icms + pc.iof + pc.outras_despesas as extra,
                  (select sum(i2.quantidade * i2.custo_unitario) from pedido_compra_itens i2 where i2.pedido_id = i.pedido_id) as tot
           from pedido_compra_itens i join produtos p on p.id = i.produto_id join pedidos_compra pc on pc.id = i.pedido_id
           where pc.status <> 'cancelado' and i.quantidade > 0 loop
    v_extra := case when coalesce(r.tot, 0) > 0 then r.extra * (r.custo_unitario / r.tot) else 0 end;
    if r.tipo = 'kit' then
      insert into _linhas_custo select k.peca_id, r.quantidade * k.quantidade, k.custo_unit
        from custo_pecas_do_kit(r.produto_id, r.custo_unitario + v_extra) k;
    else
      insert into _linhas_custo values (r.produto_id, r.quantidade, r.custo_unitario + v_extra);
    end if;
  end loop;
  perform set_config('app.rpc', 'on', true);
  update produtos p set custo_medio = round(x.media, 4)
    from (select peca_id, sum(qtd * unit) / nullif(sum(qtd), 0) as media from _linhas_custo group by peca_id) x
   where p.id = x.peca_id and p.tipo = 'peca' and p.custo_fixo is null and p.custo_igual_a is null and x.media is not null
     and p.custo_medio is distinct from round(x.media, 4);
  update produtos set custo_medio = custo_fixo where tipo = 'peca' and custo_fixo is not null and custo_medio is distinct from custo_fixo;
  update produtos p set custo_medio = o.custo_medio from produtos o
   where p.custo_igual_a = o.id and p.tipo = 'peca' and p.custo_fixo is null and p.custo_medio is distinct from o.custo_medio;
end $$;
revoke all on function public._recalcular_custos_pecas from public, anon, authenticated;

drop function if exists public.recalcular_custos(boolean);
-- Recálculo manual (dono): refaz o custo das peças e, se pedido, regrava o custo das vendas já lançadas.
create or replace function public.recalcular_custos(p_atualizar_vendas boolean default true)
returns table (sku text, nome text, custo_antes numeric, custo_depois numeric)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not eh_dono() then raise exception 'Apenas o dono pode recalcular custos.'; end if;
  create temp table if not exists _antes_custo (id int, custo numeric) on commit drop;
  delete from _antes_custo where true;
  insert into _antes_custo select id, custo_produto(id) from produtos;
  perform _recalcular_custos_pecas();
  if p_atualizar_vendas then
    update venda_itens set custo_unitario = round(custo_produto(produto_id), 4)
     where custo_unitario is distinct from round(custo_produto(produto_id), 4);
  end if;
  return query select p.sku, p.nome, round(a.custo, 2), round(custo_produto(p.id), 2)
    from produtos p join _antes_custo a on a.id = p.id where p.ativo order by p.sku;
end $$;

-- Receber pedido: entra no estoque do local e atualiza o custo médio ponderado.
-- Custo de cada peça = preço + (frete + II + ICMS + IOF + outras) rateados pelo valor.
-- Se um KIT foi comprado, ele entra como as peças dele (custo dividido pelo custo médio das peças).
create or replace function public.receber_pedido_compra(p_pedido_id bigint, p_data date default current_date, p_local_id int default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_ped pedidos_compra%rowtype; v_total numeric; v_qtd_total numeric; v_extra numeric;
  r record; k record; v_unit numeric; v_base_kit numeric; v_qtd_kit numeric; v_local int;
begin
  if not eh_dono() then raise exception 'Apenas o dono pode receber pedidos.'; end if;
  select * into v_ped from pedidos_compra where id = p_pedido_id for update;
  if not found then raise exception 'Pedido não encontrado.'; end if;
  if v_ped.status in ('recebido', 'cancelado') then raise exception 'Pedido já está %.', v_ped.status; end if;
  v_local := coalesce(p_local_id, v_ped.local_id, local_padrao());

  select coalesce(sum(quantidade * custo_unitario), 0), coalesce(sum(quantidade), 0)
    into v_total, v_qtd_total from pedido_compra_itens where pedido_id = p_pedido_id;
  if v_qtd_total = 0 then raise exception 'O pedido não tem itens.'; end if;
  v_extra := v_ped.frete + v_ped.imposto_importacao + v_ped.icms + v_ped.iof + v_ped.outras_despesas;

  for r in select i.*, p.tipo from pedido_compra_itens i join produtos p on p.id = i.produto_id where i.pedido_id = p_pedido_id loop
    v_unit := r.custo_unitario + case when v_total > 0 then v_extra * (r.custo_unitario / v_total) else v_extra / v_qtd_total end;
    if r.tipo = 'kit' then
      if not exists (select 1 from kit_componentes where kit_id = r.produto_id) then
        raise exception 'Há um kit sem lista de peças neste pedido. Cadastre as peças do kit antes de receber.';
      end if;
      for k in select * from custo_pecas_do_kit(r.produto_id, v_unit) loop
        perform _receber_peca(k.peca_id, v_local, r.quantidade * k.quantidade, k.custo_unit, p_pedido_id);
      end loop;
    else
      perform _receber_peca(r.produto_id, v_local, r.quantidade, v_unit, p_pedido_id);
    end if;
  end loop;
  update pedidos_compra set status = 'recebido', data_recebimento = coalesce(p_data, current_date), local_id = v_local
  where id = p_pedido_id;
  perform _recalcular_custos_pecas();  -- custo = média de todas as compras (regra do Paulo)
end $$;

-- =====================================================================
-- 9. VISÕES (relatórios, painel, reposição)
-- =====================================================================
drop view if exists public.vw_consumo_pecas;
drop view if exists public.vw_vendas_pecas;
drop view if exists public.vw_vendas;
drop view if exists public.vw_vendas_itens;
drop view if exists public.vw_produtos;
drop view if exists public.vw_a_caminho;

create view public.vw_produtos with (security_invoker = true) as
select p.*,
  custo_produto(p.id) as custo,
  case when p.tipo = 'kit' then coalesce((
    select min(floor(greatest(pc.estoque_real, 0) / k.quantidade)) from kit_componentes k
    join produtos pc on pc.id = k.peca_id where k.kit_id = p.id), 0)
  else p.estoque_real end as disponivel,
  (select count(*) from kit_componentes k where k.kit_id = p.id) as qtd_pecas
from produtos p;

-- Cada item vendido com sua parte de taxa, frete e custos da venda (rateio pelo valor do item)
create view public.vw_vendas_itens with (security_invoker = true) as
select
  vi.id as item_id, v.id as venda_id, v.data, v.conta_id, c.nome as conta_nome, v.status, v.origem,
  v.codigo_externo, vi.produto_id, p.sku, p.nome as produto_nome, p.tipo, p.categoria,
  vi.quantidade, vi.preco_unitario, vi.custo_unitario, t.share,
  vi.quantidade * vi.preco_unitario as receita,
  v.taxa_marketplace * t.share as taxa,
  v.frete * t.share as frete,
  (v.custo_embalagem + v.custo_indireto) * t.share as custos_venda,
  vi.quantidade * vi.preco_unitario * (v.ads_pct + v.imposto_pct) / 100 as ads_impostos,
  vi.quantidade * vi.custo_unitario as custo,
  vi.quantidade * vi.preco_unitario - (v.taxa_marketplace + v.frete + v.custo_embalagem + v.custo_indireto) * t.share
    - vi.quantidade * vi.preco_unitario * (v.ads_pct + v.imposto_pct) / 100
    - vi.quantidade * vi.custo_unitario as lucro,
  vi.quantidade * vi.preco_unitario - (v.taxa_prevista + v.frete_previsto + v.custo_embalagem + v.custo_indireto) * t.share
    - vi.quantidade * vi.preco_unitario * (v.ads_pct + v.imposto_pct) / 100
    - vi.quantidade * vi.custo_unitario as lucro_planejado
from venda_itens vi
join vendas v on v.id = vi.venda_id
join contas c on c.id = v.conta_id
join produtos p on p.id = vi.produto_id
join lateral (
  select case when sum(x.quantidade * x.preco_unitario) > 0
              then (vi.quantidade * vi.preco_unitario) / sum(x.quantidade * x.preco_unitario)
              else 1.0 / count(*) end as share
  from venda_itens x where x.venda_id = v.id
) t on true;

-- Uma linha por venda (lista, conciliação, alertas de prejuízo, contas a receber)
create view public.vw_vendas with (security_invoker = true) as
select v.*, c.nome as conta_nome, c.marketplace,
  coalesce(s.receita, 0) as receita, coalesce(s.custo, 0) as custo, coalesce(s.lucro, 0) as lucro,
  coalesce(s.lucro_planejado, 0) as lucro_planejado, coalesce(s.itens, '') as itens_resumo,
  coalesce(s.receita, 0) - v.taxa_marketplace - v.frete as liquido_previsto,
  case when v.valor_recebido is null then null
       else v.valor_recebido - (coalesce(s.receita, 0) - v.taxa_marketplace - v.frete) end as diferenca_recebido
from vendas v
join contas c on c.id = v.conta_id
left join lateral (
  select sum(i.receita) as receita, sum(i.custo) as custo, sum(i.lucro) as lucro, sum(i.lucro_planejado) as lucro_planejado,
         string_agg(trim_scale(i.quantidade) || 'x ' || i.sku, ', ') as itens
  from vw_vendas_itens i where i.venda_id = v.id
) s on true;

-- Saída de cada peça por vendas (líquida de cancelamentos) — kits já explodidos nas peças
-- Cada item vendido "explodido" no produto comprado (peça): kits viram as peças que levam.
-- Receita/custo/lucro do kit são divididos entre as peças pelo custo de cada uma.
-- Base da Análise de produtos e do consumo (reposição), inclusive para vendas importadas como histórico.
create view public.vw_vendas_pecas with (security_invoker = true) as
select i.venda_id, i.data, i.conta_id, i.conta_nome, i.status,
  i.produto_id as vendido_id, i.sku as sku_vendido,
  coalesce(k.peca_id, i.produto_id) as peca_id,
  i.quantidade * coalesce(k.quantidade, 1) as quantidade,
  i.receita * w.peso as receita, i.custo * w.peso as custo, i.lucro * w.peso as lucro,
  (i.taxa + i.frete) * w.peso as tarifas
from vw_vendas_itens i
left join kit_componentes k on k.kit_id = i.produto_id
left join produtos pk on pk.id = k.peca_id
left join lateral (
  select case when k.kit_id is null then 1.0
              when sum(k2.quantidade * greatest(p2.custo_medio, 0.01)) > 0
                then (k.quantidade * greatest(pk.custo_medio, 0.01)) / sum(k2.quantidade * greatest(p2.custo_medio, 0.01))
              else 1.0 / count(*) end as peso
  from kit_componentes k2 join produtos p2 on p2.id = k2.peca_id where k2.kit_id = i.produto_id
) w on true;

-- Saída de cada peça por vendas concluídas (kits já explodidos), pela data da venda
create view public.vw_consumo_pecas with (security_invoker = true) as
select p.id as produto_id,
  coalesce(sum(v.quantidade) filter (where v.data >= now() - interval '30 days'), 0) as saida_30,
  coalesce(sum(v.quantidade) filter (where v.data >= now() - interval '60 days'), 0) as saida_60,
  coalesce(sum(v.quantidade) filter (where v.data >= now() - interval '90 days'), 0) as saida_90,
  max(v.data) as ultima_venda
from produtos p
left join vw_vendas_pecas v on v.peca_id = p.id and v.status = 'concluida'
where p.tipo = 'peca'
group by p.id;

-- Quantidade a caminho (pedidos "enviado"), já explodindo kits
create view public.vw_a_caminho with (security_invoker = true) as
select produto_id, sum(qtd) as quantidade, min(previsao) as proxima_chegada from (
  select i.produto_id, i.quantidade as qtd, pc.previsao_chegada as previsao
  from pedido_compra_itens i join pedidos_compra pc on pc.id = i.pedido_id join produtos p on p.id = i.produto_id
  where pc.status = 'enviado' and p.tipo = 'peca'
  union all
  select k.peca_id, i.quantidade * k.quantidade, pc.previsao_chegada
  from pedido_compra_itens i join pedidos_compra pc on pc.id = i.pedido_id join kit_componentes k on k.kit_id = i.produto_id
  where pc.status = 'enviado'
) x group by produto_id;


-- Mesclar produtos: o SKU "de" é o mesmo produto que "para" (outro anúncio/loja).
-- Move vendas, compras, anúncios, estoque e histórico para "para", guarda o SKU antigo como
-- apelido em todas as contas (as importações continuam reconhecendo) e apaga o duplicado.
create or replace function public.mesclar_produtos(p_de int, p_para int)
returns void language plpgsql security definer set search_path = public as $$
declare v_de produtos%rowtype; v_para produtos%rowtype; r record;
begin
  if not eh_dono() then raise exception 'Apenas o dono pode mesclar produtos.'; end if;
  if p_de = p_para then raise exception 'Escolha dois produtos diferentes.'; end if;
  select * into v_de from produtos where id = p_de;
  select * into v_para from produtos where id = p_para;
  if v_de.id is null or v_para.id is null then raise exception 'Produto não encontrado.'; end if;
  perform set_config('app.rpc', 'on', true);
  update venda_itens set produto_id = p_para where produto_id = p_de;
  update pedido_compra_itens set produto_id = p_para where produto_id = p_de;
  update movimentos_estoque set produto_id = p_para where produto_id = p_de;
  -- estoque: soma no destino (só peças têm estoque)
  if v_para.tipo = 'peca' then
    for r in select local_id, quantidade from estoque_locais where produto_id = p_de loop
      insert into estoque_locais (produto_id, local_id, quantidade) values (p_para, r.local_id, 0) on conflict do nothing;
      update estoque_locais set quantidade = quantidade + r.quantidade where produto_id = p_para and local_id = r.local_id;
    end loop;
    update produtos set estoque_real = estoque_real + v_de.estoque_real where id = p_para;
  end if;
  delete from estoque_locais where produto_id = p_de;
  -- kits que usavam a peça antiga passam a usar a nova
  update kit_componentes k set peca_id = p_para where peca_id = p_de
    and not exists (select 1 from kit_componentes x where x.kit_id = k.kit_id and x.peca_id = p_para);
  delete from kit_componentes where peca_id = p_de or kit_id = p_de;
  update anuncios set produto_id = p_para where produto_id = p_de;
  update mapeamento_itens_fornecedor set produto_id = p_para where produto_id = p_de;
  delete from produto_conta where produto_id = p_de;
  -- apelido: o SKU antigo continua sendo reconhecido em todas as contas
  insert into anuncios (conta_id, codigo, sku_marketplace, titulo, produto_id, unidades_por_venda)
  select c.id, v_de.sku, v_de.sku, 'Apelido de ' || v_para.sku || ' (SKU antigo)', p_para, 1 from contas c
  on conflict (conta_id, codigo) do update set produto_id = excluded.produto_id;
  delete from produtos where id = p_de;
end $$;

-- =====================================================================
-- OCORRÊNCIAS: cancelamentos, devoluções, reclamações/mediações e problemas
-- =====================================================================
create table if not exists public.ocorrencias (
  id bigserial primary key,
  conta_id int not null references public.contas (id),
  venda_id bigint references public.vendas (id) on delete set null,
  codigo_externo text,                 -- nº do pedido na loja
  data date not null default current_date,
  tipo text not null check (tipo in ('cancelamento', 'devolucao', 'reclamacao', 'problema')),
  motivo text,                         -- o que o comprador/loja informou
  produto text,                        -- resumo do que foi vendido
  valor numeric(12,2) not null default 0,   -- valor do pedido envolvido
  prejuizo numeric(12,2) not null default 0, -- custo que ficou com você (frete de volta, produto perdido etc.)
  produto_voltou boolean,              -- devolução: o produto voltou em condição de venda?
  status text not null default 'aberta' check (status in ('aberta', 'em_andamento', 'resolvida', 'perdida')),
  solucao text,                        -- o que fazer / o que foi feito
  observacao text,
  origem text not null default 'manual',
  criado_em timestamptz not null default now(),
  unique (conta_id, codigo_externo, tipo)
);

-- Registra uma ocorrência. Cancelamento ou devolução de venda já lançada: cancela a venda no painel
-- (status cancelada/devolvida) e devolve as peças ao estoque, a não ser que o produto não tenha voltado em condição de venda.
create or replace function public.registrar_ocorrencia(p jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_venda bigint; v_conta int := (p->>'conta_id')::int; v_tipo text := p->>'tipo';
  v_cod text := nullif(p->>'codigo_externo', ''); v_status text; v_valor numeric;
begin
  if not eh_dono() then raise exception 'Apenas o dono pode registrar ocorrências.'; end if;
  v_venda := nullif(p->>'venda_id', '')::bigint;
  if v_venda is null and v_cod is not null then
    select id into v_venda from vendas where conta_id = v_conta and codigo_externo = v_cod;
  end if;
  select coalesce((p->>'valor')::numeric, (select receita from vw_vendas where id = v_venda), 0) into v_valor;
  insert into ocorrencias (conta_id, venda_id, codigo_externo, data, tipo, motivo, produto, valor, prejuizo, produto_voltou,
                           status, solucao, observacao, origem)
  values (v_conta, v_venda, v_cod, coalesce((p->>'data')::date, current_date), v_tipo, nullif(p->>'motivo', ''),
          coalesce(nullif(p->>'produto', ''), (select itens_resumo from vw_vendas where id = v_venda)),
          v_valor, coalesce((p->>'prejuizo')::numeric, 0), (p->>'produto_voltou')::boolean,
          coalesce(nullif(p->>'status', ''), case when v_tipo in ('cancelamento') then 'resolvida' else 'aberta' end),
          nullif(p->>'solucao', ''), nullif(p->>'observacao', ''), coalesce(nullif(p->>'origem', ''), 'manual'))
  on conflict (conta_id, codigo_externo, tipo) do update set
    motivo = coalesce(excluded.motivo, ocorrencias.motivo), status = excluded.status,
    solucao = coalesce(excluded.solucao, ocorrencias.solucao), observacao = coalesce(excluded.observacao, ocorrencias.observacao),
    prejuizo = greatest(excluded.prejuizo, ocorrencias.prejuizo), produto_voltou = coalesce(excluded.produto_voltou, ocorrencias.produto_voltou)
  returning id into v_id;

  if v_venda is not null and v_tipo in ('cancelamento', 'devolucao') then
    select status into v_status from vendas where id = v_venda;
    if v_status = 'concluida' then
      perform cancelar_venda(v_venda, case when v_tipo = 'devolucao' then 'devolvida' else 'cancelada' end,
                             coalesce((p->>'produto_voltou')::boolean, true));
    end if;
  end if;
  return v_id;
end $$;


-- =====================================================================
-- OFERTAS DO ALIEXPRESS: monitor diário de preços dos produtos
-- (a rotina procura cada produto por texto e pela foto, calcula o preço final por unidade
--  com cupons, frete, desconto por quantidade e combos, e grava aqui; o painel avisa
--  quando sai mais barato que o custo médio)
-- =====================================================================
alter table public.produtos add column if not exists ali_busca text;          -- termo de busca no AliExpress
alter table public.produtos add column if not exists ali_imagem text;         -- foto de referência (url) para a busca por imagem
alter table public.produtos add column if not exists ali_monitorar boolean not null default true;

-- Cashback do Méliuz no AliExpress (a rotina diária lê em meliuz.com.br/desconto/cupom-aliexpress e grava aqui)
alter table public.config_geral add column if not exists meliuz_cashback_pct numeric(6,2);   -- % do dia (ex.: 8)
alter table public.config_geral add column if not exists meliuz_cashback_normal_pct numeric(6,2); -- % "era" (fora da promoção)
alter table public.config_geral add column if not exists meliuz_cashback_max numeric(10,2);  -- teto por pedido (R$)
alter table public.config_geral add column if not exists meliuz_atualizado_em date;

create table if not exists public.ofertas_aliexpress (
  id bigserial primary key,
  produto_id int not null references public.produtos (id) on delete cascade,
  data_busca date not null default current_date,
  titulo text,
  loja text,
  url text not null,
  imagem text,
  metodo text not null default 'texto' check (metodo in ('texto', 'imagem', 'loja')),
  preco_anuncio numeric(12,2),           -- preço do item na página (1 un da variação certa)
  qtd_comprar numeric(12,3) not null default 1,  -- quantidade para chegar no preço final (ex.: lote de 10)
  unidades_por_item numeric(12,3) not null default 1, -- quantas peças vêm em 1 item (ex.: pack com 3)
  frete numeric(12,2) not null default 0,
  descontos numeric(12,2) not null default 0,    -- cupons, desconto por quantidade, moedas etc. (total)
  detalhe_descontos text,                -- ex.: "cupom loja R$15 acima de R$100 + 5% levando 5"
  combo text,                            -- ex.: "leve com o tamper e ganhe 8%"
  preco_final_unit numeric(12,4) not null, -- (preço×qtd + frete − descontos) ÷ (qtd × unidades_por_item)
  custo_medio_ref numeric(12,4),
  economia_pct numeric(7,2),             -- quanto abaixo do custo médio (positivo = mais barato)
  confianca text not null default 'media' check (confianca in ('alta', 'media', 'baixa')), -- mesma peça pela foto?
  observacao text,
  status text not null default 'nova' check (status in ('nova', 'vista', 'comprada', 'descartada')),
  criado_em timestamptz not null default now(),
  unique (produto_id, url, data_busca)
);
create index if not exists ofertas_aliexpress_prod on public.ofertas_aliexpress (produto_id, data_busca desc);

-- Grava (ou atualiza) uma oferta encontrada. Calcula preço final por unidade e a economia contra o custo médio.
create or replace function public.registrar_oferta_aliexpress(p jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_prod int := (p->>'produto_id')::int; v_qtd numeric := coalesce((p->>'qtd_comprar')::numeric, 1);
  v_un numeric := coalesce((p->>'unidades_por_item')::numeric, 1); v_preco numeric := (p->>'preco_anuncio')::numeric;
  v_frete numeric := coalesce((p->>'frete')::numeric, 0); v_desc numeric := coalesce((p->>'descontos')::numeric, 0);
  v_final numeric; v_custo numeric;
begin
  if not eh_dono() then raise exception 'Apenas o dono pode registrar ofertas.'; end if;
  v_final := coalesce((p->>'preco_final_unit')::numeric, (v_preco * v_qtd + v_frete - v_desc) / nullif(v_qtd * v_un, 0));
  v_custo := nullif(custo_produto(v_prod), 0);  -- peça: custo médio; kit: soma das peças
  insert into ofertas_aliexpress (produto_id, data_busca, titulo, loja, url, imagem, metodo, preco_anuncio, qtd_comprar,
      unidades_por_item, frete, descontos, detalhe_descontos, combo, preco_final_unit, custo_medio_ref, economia_pct, confianca, observacao)
  values (v_prod, coalesce((p->>'data_busca')::date, current_date), p->>'titulo', p->>'loja', p->>'url', p->>'imagem',
      coalesce(nullif(p->>'metodo', ''), 'texto'), v_preco, v_qtd, v_un, v_frete, v_desc, p->>'detalhe_descontos', p->>'combo',
      round(v_final, 4), v_custo, case when v_custo > 0 then round((1 - v_final / v_custo) * 100, 2) end,
      coalesce(nullif(p->>'confianca', ''), 'media'), p->>'observacao')
  on conflict (produto_id, url, data_busca) do update set
    titulo = excluded.titulo, loja = excluded.loja, preco_anuncio = excluded.preco_anuncio, qtd_comprar = excluded.qtd_comprar,
    unidades_por_item = excluded.unidades_por_item, frete = excluded.frete, descontos = excluded.descontos,
    detalhe_descontos = excluded.detalhe_descontos, combo = excluded.combo, preco_final_unit = excluded.preco_final_unit,
    custo_medio_ref = excluded.custo_medio_ref, economia_pct = excluded.economia_pct, confianca = excluded.confianca,
    observacao = excluded.observacao, imagem = coalesce(excluded.imagem, ofertas_aliexpress.imagem)
  returning id into v_id;
  return v_id;
end $$;

-- =====================================================================
-- 10. SEGURANÇA (Row Level Security)
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['perfis','contas','tarifas','config_geral','conexoes','conexoes_tokens','config_segura',
    'oauth_states','sync_logs','fornecedores','locais','produtos','kit_componentes','estoque_locais','produto_conta',
    'anuncios','movimentos_estoque','vendas','venda_itens','pedidos_externos','pedidos_compra','pedido_compra_itens',
    'mapeamento_itens_fornecedor','contas_pagar','ocorrencias','ofertas_aliexpress']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists leitura on public.%I', t);
    execute format('drop policy if exists dono_escreve on public.%I', t);
    execute format('drop policy if exists todos_inserem on public.%I', t);
    execute format('drop policy if exists todos_atualizam on public.%I', t);
  end loop;

  -- leitura: qualquer usuário logado
  foreach t in array array['perfis','contas','tarifas','config_geral','fornecedores','locais','produtos','kit_componentes',
    'estoque_locais','produto_conta','anuncios','movimentos_estoque','vendas','venda_itens','pedidos_externos',
    'pedidos_compra','pedido_compra_itens','mapeamento_itens_fornecedor','ocorrencias','ofertas_aliexpress']
  loop
    execute format('create policy leitura on public.%I for select to authenticated using (true)', t);
  end loop;

  -- escrita: só o dono
  foreach t in array array['contas','tarifas','config_geral','fornecedores','locais','produtos','kit_componentes',
    'estoque_locais','produto_conta','anuncios','pedidos_compra','pedido_compra_itens','mapeamento_itens_fornecedor','contas_pagar','ocorrencias','ofertas_aliexpress']
  loop
    execute format('create policy dono_escreve on public.%I for all to authenticated using (eh_dono()) with check (eh_dono())', t);
  end loop;
end $$;

-- financeiro e conexões: só o dono enxerga
create policy leitura on public.contas_pagar for select to authenticated using (eh_dono());
create policy leitura on public.conexoes for select to authenticated using (eh_dono());
create policy leitura on public.sync_logs for select to authenticated using (eh_dono());
create policy dono_escreve on public.perfis for update to authenticated using (eh_dono()) with check (eh_dono());
create policy dono_escreve on public.vendas for update to authenticated using (eh_dono()) with check (eh_dono());
-- o ajudante pode vincular anúncios e atualizar o estoque fictício (lançamentos)
create policy todos_inserem on public.anuncios for insert to authenticated with check (true);
create policy todos_atualizam on public.anuncios for update to authenticated using (true) with check (true);
create policy todos_inserem on public.produto_conta for insert to authenticated with check (true);
create policy todos_atualizam on public.produto_conta for update to authenticated using (true) with check (true);
-- conexoes_tokens, config_segura, oauth_states: nenhuma política = inacessíveis pelo app
-- vendas, ajustes, recebimentos de compra: só pelas funções acima

grant execute on function public.registrar_venda(jsonb) to authenticated;
grant execute on function public.cancelar_venda(bigint, text, boolean) to authenticated;
grant execute on function public.ajustar_estoque(int, int, text, numeric, text, text) to authenticated;
grant execute on function public.transferir_estoque(int, int, int, numeric, text) to authenticated;
grant execute on function public.definir_custo(int, numeric, text) to authenticated;
grant execute on function public.criar_pedido_compra(jsonb) to authenticated;
grant execute on function public.mesclar_produtos(int, int) to authenticated;
grant execute on function public.receber_pedido_compra(bigint, date, int) to authenticated;
grant execute on function public.recalcular_custos(boolean) to authenticated;
grant execute on function public.registrar_ocorrencia(jsonb) to authenticated;
grant usage, select on sequence public.ocorrencias_id_seq to authenticated;
grant execute on function public.registrar_oferta_aliexpress(jsonb) to authenticated;
grant usage, select on sequence public.ofertas_aliexpress_id_seq to authenticated;
grant execute on function public.custo_pecas_do_kit(int, numeric) to authenticated;
grant execute on function public.gerar_contas_pagar(bigint) to authenticated;
grant execute on function public.atualizar_pedido_compra(bigint, jsonb) to authenticated;
grant execute on function public.eh_dono() to authenticated;
grant select on public.vw_produtos, public.vw_vendas_itens, public.vw_vendas, public.vw_vendas_pecas, public.vw_consumo_pecas, public.vw_a_caminho to authenticated;

-- avisa a API do Supabase para recarregar o esquema
notify pgrst, 'reload schema';
