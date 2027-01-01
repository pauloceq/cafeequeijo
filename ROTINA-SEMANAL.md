# Rotina semanal — atualizar o painel Café & Queijo

Roda toda segunda cedo. Objetivo: lançar no painel (https://pauloceq.github.io/cafeequeijo/) as **vendas** de todas
as lojas e as **compras** do AliExpress desde a última atualização, sem duplicar nada.

## Onde está cada login (no computador do Paulo)
| Conta no painel (id) | Onde está logada |
|---|---|
| Mercado Livre 1 (1) — user 33854473 | navegador do app Claude (built-in) |
| Amazon 1 (4) — "Paulo Junio Rodrigues Teixeira" | navegador do app Claude |
| Shopee 1 (3) — loja cafeequeijo | navegador do app Claude |
| AliExpress (fornecedor 1) | navegador do app Claude |
| Painel Café & Queijo (dono) | navegador do app Claude |
| Mercado Livre 2 (2) — user 186444958 | Chrome "Browser 1" (deviceId 2568f7ea-6d90-44de-9295-fcb60c561bfb) |
| Amazon 2 (5) — "Cafe e Queijo Utilidades Domésticas" | Chrome "Browser 1" |
| Shopee 2 (6) | Chrome "Browser 1" |

**Atenção (18/11):** os IDs dos Chromes mudam quando o Paulo reabre o navegador. Use `list_connected_browsers` e
confira em cada um qual conta está logada (só leitura da página de vendas). Em 18/11: "Browser 2" tinha ML 1, Shopee 1 e
AliExpress; o navegador do app tinha ML 1 e Amazon 1 (Shopee 1 e AliExpress deslogados lá); as contas 2 (ML 2, Amazon 2, Shopee 2) estavam
no Chrome de deviceId 2568f7ea (ele reconecta com outro nome, ex. "Browser 3"; confirme pela venda mais recente já lançada). Se uma conta estiver deslogada em todos, pule e avise no relatório — nunca tente logar.
Amazon: pedidos ainda não pagos entram com taxa estimada 13,5% e frete 6,75; na semana seguinte, corrigir com os valores reais
(PATCH em `vendas` por `codigo_externo`). SKU de kit novo (ex.: KITFILTRO0002) → criar produto tipo 'kit' com `kit_componentes`.

Downloads caem em `C:\Users\paulo\Downloads` (pasta conectável pelo bridge). O Chrome pode bloquear vários downloads
seguidos: prefira ler os dados direto da página (fetch + JS) e só baixar quando necessário.

## Período
Do dia seguinte à venda/compra mais recente já lançada em cada conta (consulte `vendas` por `conta_id`,
`order=data.desc&limit=1`, e `pedidos_compra` por `data_pedido`) até hoje. Na dúvida, últimos 21 dias — o
painel ignora duplicados (mesmo `codigo_externo` na mesma conta e mesmo `numero_externo` de compra).

## Como gravar no painel
Abrir uma aba **em segundo plano** do painel (o usuário pode estar usando outra) e, por JavaScript na página:
- URL/chave do Supabase: achar no bundle JS (`https://<ref>.supabase.co` e a chave pública `sb_publishable_…`/JWT anon);
  token do usuário em `localStorage['sb-…-auth-token'].access_token`.
- Vendas: `POST /rest/v1/rpc/registrar_venda` com `{p_venda:{conta_id, data (ISO -03:00), codigo_externo, taxa_marketplace,
  frete, origem:'importacao', itens:[{produto_id, quantidade, preco_unitario}]}}` — **sem** `historico:true` para vendas
  novas (assim baixam o estoque e usam o custo médio atual). Retorno `null` = já existia.
- Compras do AliExpress: `POST /rest/v1/rpc/criar_pedido_compra` com `{p:{fornecedor_id:1, numero_externo, data_pedido,
  status_externo, moeda:'BRL', total_original, observacao:'AliExpress — <loja>', itens:[{produto_id, quantidade,
  custo_unitario (preço do item rateado pelo total do pedido, com frete/impostos), descricao_externa, variacao_externa,
  preco_original}]}}`. Pedidos ainda a caminho: mandar `status:'enviado'` e `previsao_chegada` (≈ data + 20 dias) para aparecerem em "a caminho".
  Pedidos já entregues: depois chamar `rpc/receber_pedido_compra` para dar entrada no estoque
  (ver schema.sql). Ignorar itens que não são de café (compras pessoais) e pedidos cancelados.
- Ligar SKU/anúncio a produto: tabela `anuncios` (`conta_id`, `codigo`, `sku_marketplace`, `produto_id`). SKUs que são
  apelidos já estão lá. SKU desconhecido: NÃO inventar produto — registrar a venda só se der para identificar com
  segurança e listar o resto no relatório final.
- Rodar lotes grandes sem esperar o JavaScript (a ferramenta corta em ~45 s): disparar a função e consultar o progresso
  numa variável `window.__prog` em chamadas seguintes.

## Fonte de cada loja
- **Mercado Livre (1 e 2) — jeito mais rápido (usado em 14/11):** abrir `vendedores.mercadolivre.com.br/vendas/omni/lista?limit=50&offset=0&startPeriod=WITH_DATE_CLOSED_6M_OLD&sort=DATE_CLOSED_DESC`,
  ler da lista (innerText de `main`) id, data ("14 nov 09:11 hs"), "N unidade(s) / R$ x / SKU: X"; para cada venda nova
  buscar `/vendas/<id>/detalhe` (fetch na mesma origem) e ler "Preço do produto", "Tarifa de venda total", "Envios".
  SKU novo com o mesmo título de um produto já cadastrado: criar a linha em `anuncios` (apelido) antes de lançar.
- **Mercado Livre (alternativa, Excel):** `vendedores.mercadolivre.com.br/vendas/omni/lista?...&startPeriod=WITH_DATE_CLOSED_...`
  → "Baixar arquivo Excel de vendas" → aparece "Baixar" quando pronto. Planilha: cabeçalho na linha 6; linhas de
  "Pacote de N produtos" (SKU vazio) trazem tarifas/total do pacote e as N linhas seguintes (Total vazio) são os itens.
  Lançar só concluídas (sem "Cancelada", "Devolução", "reembolso para o comprador"; mediação "Te demos o dinheiro" conta).
  taxa = −"Tarifa de venda e impostos"; frete = −"Tarifas de envio" − "Receita por envio" (mín. 0); líquido = "Total (BRL)".
- **Amazon (1 e 2):** pedidos (data, SKU, qtd): `/orders-api/search?limit=100&offset=0&sort=order_date_desc&date-range=last-14&fulfillmentType=all&orderStatus=all`
  (Accept: application/json); taxas: `sellercentral.amazon.com.br/payments/api/events-view?limit=50&offset=<página a partir de 1>&accountType=ALL&
  fiqlFiltersString=(startTimestamp==<ms>);(endTimestamp==<ms>)&sortType=DESC` (JSON). Por pedido: "Pagamento do pedido"
  (PRODUCT_CHARGES, FEES_TOTAL, OTHER_TOTAL = frete cobrado), "Tarifas de serviço/Delivery by Amazon" (frete DBA),
  "Reembolso" (descartar o pedido). Produto pela descrição (Despressurizado→FILTRO0018, Filtro Pressurizado→FILTRO0028,
  Medidor Dosador→DMSCM0034, Distribuidor WDT→WDTDA0033, Porta Filtro→POF510023, Tamper c/ Mola→TAMPE0032,
  Cápsulas Reutilizáveis→CAPRDC0002). Pedidos ainda não pagos: `orders-v3/mfn/unshipped` (taxa estimada 13,5%).
  "Custo de Publicidade" (cobrado dia 2) = publicidade do mês anterior.
- **Shopee (1 e 2):** `GET /api/v3/order/request_order_report?SPC_CDS=<da página>&SPC_CDS_VER=2&list_type=all&start_date=
  YYYY-MM-DD&end_date=YYYY-MM-DD&language=br&screening_condition=order_creation_date&parcel_level_filter=0&entity_type=1`
  (máx. 1 mês) → `GET /api/v3/settings/download_report/?…&report_id=` (xlsx; dá para ler na página descompactando com
  DecompressionStream). Concluídos sem devolução; taxa = comissão líquida + serviço líquida + transação + cupom do vendedor.
- **AliExpress — regra do Paulo:** sempre olhar a FOTO do pedido e cruzar com título/variação antes de ligar a um produto
  (o título engana: ex. "cápsula… de plástico" da Belr era 1 cápsula inox + 1 tamper). Na dúvida, perguntar.
  Pacotes já cadastrados como kit de compra: "3pcs-t" → CAPT3 (3 cápsulas inox + tamper); "4pc -ti" → CAPTI4 (4 + tamper);
  Belr "Chocolate" → CAPT1 (1 cápsula + tamper); RECAFIMIL "As Picture" → CAPDC0022 (café + leite + tamper);
  porta-filtro Nebula/YUAN "with 1 2 4 basket" → POFKIT124 (POF510023 + cestas FILTRO0019/0018/0030).
  Custos: tamper Dolce Gusto (TAMPE0021) sempre R$ 25; porta-filtro POF510023 sempre R$ 50; o resto do pacote é dividido
  igualmente entre as outras peças; cápsula de leite (CAPDC0010) = cápsula de café (CAPDC0009).
- **AliExpress:** `www.aliexpress.com/p/order/index.html`, clicar "Ver mais pedidos" até passar do período; cada pedido:
  status, "Data:", "Número de referência", loja, itens (nome, variação, "R$x xN"), "Total:". Pedido sem itens na lista:
  abrir `p/order/detail.html?orderId=`.
- **Publicidade:** ML em `vendedores.mercadolivre.com.br/billing/detail/<AAAAMM05>` ("Tarifas por campanha de publicidade",
  fatura do mês M = anúncios de M−1) e `pa.mercadolivre.com.br/pa/api/admin-pads/ajax/campaigns/metrics?dateFrom&dateTo`.
  Atualizar `vendas.ads_pct` do mês/conta = gasto ÷ faturamento × 100.

- **Site próprio (Shopify, conta "Site", id 79 — desde 07/12):** no Chrome com a Shopify logada (em 07/12, o deviceId
  f52811bb-…), abrir `https://in15bn-xp.myshopify.com/admin/orders.json?status=any&limit=50` (redireciona para
  admin.shopify.com e devolve JSON). Lançar pedidos pagos (`financial_status` paid/partially_refunded), `codigo_externo` = `name`
  (ex.: "#1002"), data = `created_at`. Itens: `line_items` (sku, quantity, price); com cupom (`total_discounts`), ratear o
  desconto no preço dos itens (preço = subtotal_price ÷ quantidades). O frete que o cliente paga (`shipping_lines`) não é
  receita: o campo `frete` da venda = custo da etiqueta na SuperFrete − frete pago pelo cliente (se a etiqueta não estiver
  visível, estimar PAC ~R$ 18,71 e marcar "frete estimado"). Taxa = Shopify 2% + Mercado Pago (cartão ~4,98%, Pix ~0,99%)
  sobre o `total_price`, com "taxa estimada" na observação até conferir no Mercado Pago. Pedido cancelado/reembolsado
  (`cancelled_at`, `financial_status` refunded) → ocorrência (cancelamento/devolução). O #1001 foi teste: ignorar.

## Ocorrências (cancelamentos, devoluções, reclamações, problemas)
A cada atualização, registrar com `rpc/registrar_ocorrencia` ({p:{conta_id, codigo_externo, data, tipo:'cancelamento'|'devolucao'|
'reclamacao'|'problema', status:'aberta'|'em_andamento'|'resolvida'|'perdida', motivo, produto, valor, prejuizo, produto_voltou, origem}}).
Repetir é seguro (mesma conta+pedido+tipo só atualiza). Cancelamento/devolução de venda que está no painel já cancela a venda
(status cancelada/devolvida) e devolve as peças ao estoque — NÃO chamar cancelar_venda à parte.
- **Mercado Livre:** na lista de vendas (offset 0 e 50), cartões com "Venda cancelada", "Cancelada…", "Devolução…", "Reclamação…",
  "Mediação…"; o motivo está no detalhe (/vendas/<id>/detalhe: "cancelou porque…", "o produto…"). "Devolução em preparação" →
  devolucao em_andamento; "Reclamação com devolução habilitada" → reclamacao aberta; "finalizada com reembolso" → resolvida.
- **Amazon:** events-view com TRANSACTION_TYPE "Reembolso" (ou A-to-z/chargeback → reclamacao); motivo não vem no extrato.
- **Shopee:** colunas "Status do pedido"/"Cancelar Motivo"/"Status da Devolução / Reembolso" do relatório de pedidos.

## Monitor de ofertas do AliExpress (todo dia de manhã)
Objetivo: achar, para CADA produto ativo, a forma mais barata de comprar de novo no AliExpress e avisar o Paulo quando o
preço final por unidade ficar **10% ou mais abaixo do custo médio** (`custo_produto(id)`; a página e o Painel usam esse limite).
- Navegador: o Chrome do computador do Paulo com o AliExpress logado (conta paulo.junio.rodrigues; em 06/12 era o deviceId
  f52811bb-…). Aba nova só sua; não compre nada, não adicione ao carrinho, não resgate cupons, não fale com vendedores.
- Lista de produtos: `vw_produtos` com `ativo` e `ali_monitorar` (padrão true). Peças e kits que se compram prontos no
  AliExpress (packs da Icafilas etc.). Kits montados pelo Paulo (ex.: café+leite+tamper) não precisam de busca própria:
  as peças já são vigiadas. Ordem: primeiro os que mais vendem nos últimos 60 dias e os abaixo do estoque mínimo.
- Referência de cada produto: a última compra no AliExpress (`pedido_compra_itens` → descricao_externa, variacao_externa,
  preco_original e o pedido em `pedidos_compra.numero_externo`). A FOTO do item vem da página de pedidos do AliExpress
  (/p/order/index.html ou o detalhe do pedido). Guarde em `produtos.ali_busca` (termo curto em inglês/português que funciona)
  e `produtos.ali_imagem` (URL da foto) para as próximas execuções.
- Para cada produto:
  1. **Mesmo anúncio da última compra** (pelo detalhe do pedido → link do produto): preço atual da mesma variação.
  2. **Busca por texto** (aliexpress.com/w/wholesale-<termo>.html, ordenar por preço/mais vendidos) e **busca pela foto**
     (testado em 07/12: numa página de busca, CLICAR com o mouse no ícone da câmera ao lado da lupa — isso cria o
     input[type=file]; depois, por JavaScript, `fetch` da foto de referência → `new File([blob],'ref.jpg')` → DataTransfer →
     `input.files = dt.files` → disparar "change". A página vai para `/w/wholesale-.html?isNewImageSearch=y…` com os itens
     parecidos; leia os links `a[href*="/item/"]`). Abrir os 3–5 candidatos mais baratos.
  3. Em cada anúncio: confira pela FOTO e pela descrição se é a MESMA peça (medida 51/53/58 mm, material, quantidade no pack,
     variação). Marque `confianca` 'alta' (igual), 'media' (muito parecido) ou 'baixa' (talvez). Não grave peças diferentes.
     **Regra do Paulo (08/12): tem que ser EXATAMENTE o mesmo produto.** Peça "parecida" não entra no ranking nem nas
     oportunidades. Confira material de cada parte (ex.: as cápsulas plásticas Icafilas que ele vende têm filtro de INOX;
     genéricas como Imellow têm filtro de plástico = produto diferente), marca, o que vem no kit (com/sem tampa, colher,
     spray — "Set of 2" ≠ "Set of 3") e cor (outra cor do mesmo anúncio também é dúvida). Na dúvida, NÃO ranqueie: mande
     numa seção separada "Preciso que você confirme" (produto, o que muda, preço/un, link) e pergunte ao Paulo.
     Ofertas com `status` 'descartada' no painel (ex.: Imellow 4000583140596) não voltam ao relatório.
  4. Calcule o preço final por unidade, considerando: cupons da loja e do AliExpress visíveis na página ("R$ X de desconto
     acima de R$ Y"), "Compre mais, economize" / desconto por quantidade (teste 1, 5, 10 e 20 un — compras do Paulo costumam
     ser de 10 a 20), frete (grátis acima de valor?), combos/"Ofertas combinadas" com outros produtos da loja que ele também
     vende, moedas. Use a quantidade que der o melhor preço unitário dentro de um lote realista (até ~20 un ou o consumo de
     2 meses). Packs: `unidades_por_item` = peças por item.
     Erros de 08/12 a não repetir:
     - **Frete pela quantidade real do lote:** mude a quantidade na página (campo "Quantidade" do produto, NÃO os do
       carrinho lateral) e leia "Padrão: R$ …" de novo — na Tech Club o frete era R$ 49,06 com 1 un e R$ 150,31 com 30.
     - **"Combos de ofertas"** (área de recomendações → página BundleDeals): o mesmo item pode sair mais barato lá
       (ex.: cesta dalinwell 2 copos R$ 12,99 + R$ 20 de desconto levando 10 + cupom R$ 12). Veja também os cupons de
       código dessa página (TDP1 R$ 12 em R$ 95, TDP2 R$ 25 em R$ 200…).
     - **Cashback Méliuz:** o Paulo sempre compra pelo Méliuz. TODO DIA, antes de calcular, abra
       https://www.meliuz.com.br/desconto/cupom-aliexpress (só leitura, não clique em "Ativar") e leia o % do dia
       ("Ativar 8% de cashback"), o % normal ("era 1,9%") e o teto ("cashback máximo por pedido … R$150,00").
       Em 08/12 era 10%; em 10/12, 8% (era 1,9%), máx. R$ 150/pedido. Grave no painel (aparece no cartão "Cashback Méliuz"
       da página Ofertas): `PATCH /rest/v1/config_geral?id=eq.1` com `{meliuz_cashback_pct, meliuz_cashback_normal_pct,
       meliuz_cashback_max, meliuz_atualizado_em:'AAAA-MM-DD'}`. Use ESSE % nos cálculos: desconte sobre o valor dos
       produtos após cupons (sem frete/ICMS), limitado ao teto por pedido, e mostre o total do checkout e o cashback
       separadamente. Se a página não abrir, use o último % gravado e diga isso no relatório.
     - Impostos: até US$ 50 só ICMS (~20,6%); acima disso II 60% + ICMS — não monte lote que passe de US$ 50.
  5. Grave com `POST /rest/v1/rpc/registrar_oferta_aliexpress` `{p:{produto_id, titulo, loja, url, imagem, metodo
     ('texto'|'imagem'|'loja'), preco_anuncio, qtd_comprar, unidades_por_item, frete, descontos, detalhe_descontos, combo,
     confianca, observacao}}` — a função calcula `preco_final_unit` e `economia_pct` contra o custo médio. Grave a melhor
     oferta de cada método (mesmo as que não são alerta: servem de histórico). Repetir no mesmo dia só atualiza.
     **Foto sempre (pedido do Paulo, 10/12):** toda oferta vai com `imagem` = foto da VARIAÇÃO escolhida (a miniatura do
     botão da variação: `[class*="sku-item--image"] img` cujo `alt` é o nome da variação), em tamanho cheio — tire o
     sufixo de miniatura (`_220x220q75.jpg_.avif` etc.) e deixe só `https://ae-pic-a1.aliexpress-media.com/kf/<id>.jpg`.
     Se o anúncio não tiver foto por variação, use a principal (`meta[property="og:image"]`). Nunca grave oferta sem
     `imagem`; no fim confira `ofertas_aliexpress?imagem=is.null` e preencha as que faltarem.
- No fim: lista curta para o Paulo com as ofertas de 10%+ (produto, preço/un, economia, o que é preciso fazer — ex.: levar
  10 un e usar o cupom de R$ 15 —, link) e notificação no celular. Se não houver nenhuma, diga só isso em uma linha.

## Recebimentos (conciliação do "A receber" do Financeiro) — toda execução
**OBRIGATÓRIO em toda execução (pedido do Paulo, 30/12/2026):** o "A liberar"/"A receber" só fica certo se as vendas
já liberadas forem marcadas como recebidas. Sem isso o painel mostra dinheiro que o Paulo já sacou.
- Ler a liberação de cada venda do ML num iframe da mesma origem (`/vendas/<id>/detalhe`, esperar o texto carregar;
  fetch direto devolve só o esqueleto da página). Shopee: Minha Renda → aba "Liberado". Amazon: ver regra abaixo (NÃO usar mais "previsão vencida = recebido").
- Mercado Pago pede verificação de login com frequência: não tentar entrar; usar a página da venda no ML.
O "A receber" soma as vendas concluídas sem `valor_recebido`. Sem conciliar, ele só cresce (em 08/12 mostrava R$ 5.200
na Amazon 1). A cada execução:
- **Mercado Livre:** para cada venda pendente da conta, abrir `/vendas/<id>/detalhe` (fetch na mesma origem) e ler o fim:
  "Este dinheiro já está disponível…" → PATCH em vendas `valor_recebido` = "Total R$ X" e `data_recebimento` = previsão
  (ou hoje, se a previsão for futura); "Você pode usar o dinheiro a partir de D de mês" → PATCH `previsao_recebimento`.
  O ML libera ~28 dias após a venda (contas ML com `dias_liberacao` = 28).
- **Amazon (corrigido em 01/01/2027 — a regra antiga marcava como recebido dinheiro que ainda estava na Amazon):**
  ler `payments/api/events-view` (JSON, 90 dias) numa aba do Seller Central de cada conta. Linha "Pagamento do pedido":
  - Status **"Diferido"** → NÃO recebido (a Amazon segura até a entrega; previsão = próximo repasse).
  - **"Liberado" com data posterior ao último repasse** (Financeiro → "Pagamentos recentes", ex.: 26/12) → ainda no saldo,
    NÃO recebido.
  - "Liberado" com data até o último repasse → recebido (data_recebimento = data do repasse).
  - "Reembolso" → registrar ocorrência de devolução.
  Conferência: soma dos pendentes ≈ "Saldo total" do Financeiro da Amazon (o painel fica um pouco abaixo porque desconta
  o frete DBA de cada venda). Amazon 2: o saldo liberado costuma ser consumido pela publicidade ("Pago à Amazon").
- **Shopee:** Minha Renda → "Liberado" por pedido.

## Estoque zerado → pausar em todas as lojas — toda execução (regra do Paulo, 19/12/2026)
Depois de lançar as vendas, conferir `vw_produtos` (ou o estoque por produto). Toda peça com estoque real ≤ 0:
- Pausar os anúncios dela em **todas** as lojas, e também os anúncios de kits que a contêm (`kit_componentes`).
  - **ML1 / ML2:** vendedores.mercadolivre.com.br/anuncios?search=<SKU> → chave "Pausar anúncio". Buscar também
    pelo nome, porque há anúncios sem SKU e anúncios agrupados (expandir e conferir que todas as variações pausaram).
    No ML2 o mesmo SKU costuma ter 2 anúncios (ex.: FILTRO0029 = 7973375250 e 7996432876).
  - **Shopee 2:** Meus produtos → busca por SKU → Mais → Desativar → Confirmar (fica inativo, dá para reativar).
    Shopee 1 está inativa; não mexer.
  - **Site (Shopify):** produto → status "Rascunho" → Salvar.
  - **Amazon 1 e 2** (funciona desde 31/12/2026; Amazon 1 no Chrome f52811bb, Amazon 2 no Chrome 2568f7ea): Gerenciar
    inventário com `searchTerm=<SKU>` na URL → clicar na quantidade (FBM) → Ctrl+A, digitar 0, Enter → "Salvar tudo"
    na barra de baixo → aparece "As alterações no seu inventário foram salvas". A Amazon chama de "Indisponível".
- **Reativar sozinho quando o estoque voltar** (Paulo autorizou em 19/12/2026): peça desta lista com estoque real > 0
  → reativar os mesmos anúncios em todas as lojas (ML "Ativar anúncio"; Shopee "Não publicado" → Publicar; site
  status "Ativo"). Amazon: pôr a quantidade = estoque disponível e "Salvar tudo". Só reativar o que está nesta lista: anúncio pausado por
  outro motivo continua pausado. Tirar a peça da lista depois de reativar e commitar.
- Atualizar a lista abaixo a cada pausa ou reativação.

### Pausados por estoque zerado (manter atualizado)
| Peça | ML1 | ML2 | Shopee 2 | Site | Amazon | Desde |
|---|---|---|---|---|---|---|
| POF510023 | 4092949475 | 4478367853, 5561069261 | item 58255368653 | rascunho | A1 "POF510023 - DBA", A2 "POF510023" (Paulo) | 19/12 |
| FILTRO0029 | 3875383783 | 7973375250, 7996432876 | item 58256511373 | rascunho | — | 19/12 |
| ADCRG0016 (+ kit ADCRG0021) | 3283084315, 3623330155, 3623317581, 4693824485; kit 3750472010, 3623327317, 3623290217 | 7973375252; kit 5540725803 | item 58256510358; kit 58272862526 | não vende | A1 e A2 "ADCRG0016-1" (Paulo) | 20/12* |
| CAPTR3 | — | 3613278065, 4488206710 | (CAPTC0020 58272858425 já inativo) | não vende | — | 20/12* |
| POF510031 | 4204584557 | 7973410902 | item 23999355325 | não vende | — | 20/12* |
| WDTDA0033 | 4204664537 | agrupado 3134122771363539 (7973400508, 7996401698) | item 58206176624 | não vende | A1 "WDTDA0033" (Paulo) | 30/12 |
| PUCKS0025 | 3563051159 | 5540903997 | item 58255745453 | não vende | A1 (Paulo) | 30/12 |

\* Em 20/12 esses já estavam pausados/inativos (zeraram antes). Paulo confirmou que ficam na regra: reativar quando chegar estoque.

**Exceção (Paulo, 30/12/2026): POF510023, WDTDA0033 e PUCKS0025 ficam PAUSADOS mesmo que o estoque volte.**
Não reativar sozinho até o Paulo mandar. (Em 30/12 a POF510023 estava com 1 un e WDTDA0033/PUCKS0025 tinham zerado.)
- No relatório final: quais peças zeraram e o que foi pausado em cada loja.

## Depois de lançar
- Conferir contagens e totais por conta contra a fonte.
- Embalagem/etiqueta: R$ 0,50 por venda (já é o padrão em config_geral).
- Relatório final ao Paulo: vendas e compras novas por conta, faturamento e lucro da semana, alertas (SKU sem
  produto, produto sem custo, estoque abaixo do mínimo, login expirado). Se alguma loja estiver deslogada, dizer qual.

## Competitividade de preço do Mercado Livre (01/01/2027)
- O ML compara o preço de cada anúncio com o preço do mesmo produto em **outros canais** (na prática, Amazon e Shopee).
  Se o ML estiver mais caro, aparece "Competitividade de preços em alerta" e a conta perde benefícios (tarifa reduzida,
  campanhas com investimento do ML, desconto no Pix).
- Onde ver: Anúncios → Gestão de preços → card "Competitividade de preços em alerta" (filtro PRICE_IS_EXPENSIVE_VS_COMPETITORS).
  "Ver preços competitivos" → "Aplicar preço" muda o preço do anúncio para o valor dos outros canais.
- Regra: **preço final no ML nunca acima do da Amazon/Shopee** para o mesmo produto. O site próprio pode continuar mais barato
  (o ML não acusou o site). Em toda atualização do painel, olhar esse alerta nas duas contas e avisar o Paulo.
