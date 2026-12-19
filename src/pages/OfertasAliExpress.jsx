import { useMemo, useState } from 'react'
import { supabase } from '../supabase'
import { Carregando, Cartao, Mensagens, Pagina, Selo, useAcao, useDados, Vazio, Aviso } from '../components/ui'
import { ok } from '../lib/erros'
import { hojeISO, moeda, pct } from '../lib/formato'

// Monitor de preços do AliExpress: a rotina diária procura cada produto (por texto e pela foto),
// calcula o preço final por unidade com cupons, frete, desconto por quantidade e combos,
// e avisa aqui quando sai pelo menos LIMITE% mais barato que o custo médio.

export const LIMITE_OFERTA = 10 // %

const diasAtras = (n) => { const d = new Date(hojeISO() + 'T12:00'); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10) }
const dataBR = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '')
const STATUS = { nova: ['Nova', 'neg'], vista: ['Vista', 'aviso'], comprada: ['Comprada', 'ok'], descartada: ['Descartada', 'neutro'] }
const CONF = { alta: ['mesma peça', 'ok'], media: ['provável', 'aviso'], baixa: ['conferir foto', 'neutro'] }
const statusDe = (s) => STATUS[s] || [s || '—', 'neutro']
const confDe = (c) => CONF[c] || [c || '—', 'neutro']

export default function OfertasAliExpress() {
  const [f, setF] = useState({ dias: 7, so: 'todas', status: 'abertas', busca: '' })
  const acao = useAcao()
  const { dados, erro, carregando, recarregar } = useDados(async () => {
    const [ofertas, produtos, config] = await Promise.all([
      ok(await supabase.from('ofertas_aliexpress').select('*').gte('data_busca', diasAtras(f.dias)).order('data_busca', { ascending: false }).order('economia_pct', { ascending: false })),
      ok(await supabase.from('vw_produtos').select('id,sku,nome,tipo,custo,estoque_real,estoque_minimo,ativo')),
      // se a coluna ainda não existir no banco, o cartão só não aparece
      supabase.from('config_geral').select('meliuz_cashback_pct,meliuz_cashback_normal_pct,meliuz_cashback_max,meliuz_atualizado_em').eq('id', 1).maybeSingle().then((r) => r.data),
    ])
    return { ofertas, produtos, config }
  }, [f.dias])

  const r = useMemo(() => {
    if (!dados) return null
    const prod = Object.fromEntries(dados.produtos.map((p) => [p.id, p]))
    const t = f.busca.trim().toLowerCase()
    const lista = dados.ofertas.filter((o) => {
      if (f.so === 'alertas' && !(Number(o.economia_pct) >= LIMITE_OFERTA)) return false
      if (f.so === 'repor') { const p = prod[o.produto_id]; if (!p || Number(p.estoque_real) > Number(p.estoque_minimo)) return false }
      if (f.status === 'abertas' && !['nova', 'vista'].includes(o.status)) return false
      if (f.status !== 'abertas' && f.status && o.status !== f.status) return false
      if (t) { const p = prod[o.produto_id]; if (!`${p?.sku} ${p?.nome} ${o.titulo} ${o.loja}`.toLowerCase().includes(t)) return false }
      return true
    })
    // agrupa por produto: melhor oferta primeiro
    const grupos = {}
    for (const o of lista) (grupos[o.produto_id] ||= []).push(o)
    const ordenados = Object.entries(grupos).map(([id, os]) => ({
      p: prod[id] || { sku: '?', nome: 'Produto removido' },
      os: os.sort((a, b) => a.preco_final_unit - b.preco_final_unit),
    })).sort((a, b) => Number(b.os[0].economia_pct || 0) - Number(a.os[0].economia_pct || 0))
    const hoje = dados.ofertas.filter((o) => o.data_busca === hojeISO())
    const ultima = dados.ofertas[0]?.data_busca
    return {
      grupos: ordenados, idsVisiveis: lista.filter((o) => o.status === 'nova').map((o) => o.id),
      novas: dados.ofertas.filter((o) => o.status === 'nova' && Number(o.economia_pct) >= LIMITE_OFERTA).length,
      produtosHoje: new Set(hoje.map((o) => o.produto_id)).size,
      ultima,
      economiaMax: Math.max(0, ...lista.map((o) => Number(o.economia_pct) || 0)),
    }
  }, [dados, f.so, f.status, f.busca])

  async function mudar(o, status) {
    await acao.executar(async () => { ok(await supabase.from('ofertas_aliexpress').update({ status }).eq('id', o.id)); recarregar() })
  }
  async function marcarTodasVistas() {
    // só as que estão na tela (respeita filtros e período)
    const ids = r?.idsVisiveis || []
    if (!ids.length) return
    await acao.executar(async () => { ok(await supabase.from('ofertas_aliexpress').update({ status: 'vista' }).in('id', ids)); recarregar() }, `${ids.length} oferta(s) marcada(s) como vista(s).`)
  }

  // "Comprei": já cria o pedido de compra (rascunho) com a quantidade e o preço da oferta
  async function comprei(o, p) {
    await acao.executar(async () => {
      const forn = ok(await supabase.from('fornecedores').select('id').eq('tipo', 'aliexpress').limit(1))
      if (!forn.length) throw new Error('Cadastre o fornecedor AliExpress em Fornecedores.')
      const qtd = Number(o.qtd_comprar || 1) * Number(o.unidades_por_item || 1)
      const id = ok(await supabase.rpc('criar_pedido_compra', { p: {
        fornecedor_id: forn[0].id, status: 'rascunho', data_pedido: hojeISO(),
        observacao: `AliExpress — ${o.loja || ''} (oferta do monitor ${dataBR(o.data_busca)}) ${o.url}`.trim(),
        itens: [{ produto_id: o.produto_id, quantidade: qtd, custo_unitario: Math.round(Number(o.preco_final_unit) * 100) / 100,
          descricao_externa: o.titulo || null, preco_original: o.preco_anuncio ?? null }],
      } }))
      ok(await supabase.from('ofertas_aliexpress').update({ status: 'comprada' }).eq('id', o.id))
      recarregar()
      return { id, qtd, sku: p.sku }
    }, (x) => `Pedido de compra #${x.id} criado como rascunho: ${x.qtd} × ${x.sku}. Confira em Pedidos de compra quando fizer o pedido no AliExpress.`)
  }

  return (
    <Pagina titulo="Ofertas no AliExpress"
      subtitulo={`Todo dia de manhã a rotina procura cada produto no AliExpress (pelo nome e pela foto), calcula o preço final por unidade com cupons, frete, desconto por quantidade e combos, e avisa quando sai ${LIMITE_OFERTA}% ou mais abaixo do custo médio.`}
      acoes={r?.idsVisiveis?.length ? <button className="botao" onClick={marcarTodasVistas}>Marcar {r.idsVisiveis.length} como vistas</button> : null}>
      <Mensagens acao={acao} />
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      {carregando && !dados && <Carregando />}
      {r && (
        <>
          <div className="numeros">
            <div className="numero"><span>Ofertas novas</span><b>{r.novas}</b><small>{LIMITE_OFERTA}%+ abaixo do custo</small></div>
            <div className="numero"><span>Maior economia</span><b>{pct(r.economiaMax)}</b><small>no período</small></div>
            <div className="numero"><span>Última busca</span><b>{r.ultima ? dataBR(r.ultima) : "—"}</b><small>{r.produtosHoje} produtos hoje</small></div>
            {dados.config?.meliuz_cashback_pct != null && (() => {
              const c = dados.config
              const hoje = c.meliuz_atualizado_em === hojeISO()
              const promo = c.meliuz_cashback_normal_pct != null && Number(c.meliuz_cashback_pct) > Number(c.meliuz_cashback_normal_pct)
              return (
                <a className="numero" href="https://www.meliuz.com.br/desconto/cupom-aliexpress" target="_blank" rel="noreferrer"
                  title="Abrir a página do AliExpress no Méliuz">
                  <span>Cashback Méliuz {hoje ? 'hoje' : `em ${dataBR(c.meliuz_atualizado_em)}`}</span>
                  <b className={promo ? 'pos' : undefined}>{pct(c.meliuz_cashback_pct)}</b>
                  <small>
                    {promo ? `era ${pct(c.meliuz_cashback_normal_pct)}` : 'no AliExpress'}
                    {c.meliuz_cashback_max ? ` · máx. ${moeda(c.meliuz_cashback_max)}/pedido` : ''}
                    {!hoje && c.meliuz_atualizado_em ? ' · desatualizado' : ''}
                  </small>
                </a>
              )
            })()}
          </div>

          <div className="filtros">
            <select value={f.so} onChange={(e) => setF({ ...f, so: e.target.value })} aria-label="Mostrar">
              <option value="todas">Todos os produtos</option>
              <option value="alertas">Só alertas ({LIMITE_OFERTA}%+ mais barato)</option>
              <option value="repor">Só o que precisa repor (estoque ≤ mínimo)</option>
            </select>
            <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Situação">
              <option value="abertas">Novas e vistas</option>
              <option value="">Todas</option>
              {Object.entries(STATUS).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}
            </select>
            <select value={f.dias} onChange={(e) => setF({ ...f, dias: Number(e.target.value) })} aria-label="Período">
              <option value={1}>Hoje</option><option value={7}>7 dias</option><option value={30}>30 dias</option><option value={90}>90 dias</option>
            </select>
            <input placeholder="Buscar produto" value={f.busca} onChange={(e) => setF({ ...f, busca: e.target.value })} />
          </div>

          {!r.grupos.length && <Vazio>{f.so === 'alertas' ? 'Nenhuma oferta abaixo do custo médio no período. 👍' : 'Nenhuma oferta registrada no período.'}</Vazio>}

          {r.grupos.map(({ p, os }) => (
            <Cartao key={p.id || p.sku} titulo={`${p.sku} — ${p.nome}`} className="cartao-oferta"
              acoes={<span className="sub">Custo médio {moeda(os[0].custo_medio_ref ?? p.custo)} · estoque {Number(p.estoque_real || 0)}{p.estoque_minimo ? ` / mín ${Number(p.estoque_minimo)}` : ''}</span>}>
              <div className="lista-ofertas">
                {os.map((o) => (
                  <div key={o.id} className={`oferta ${Number(o.economia_pct) >= LIMITE_OFERTA ? 'oferta-boa' : ''}`}>
                    {o.imagem && <img src={o.imagem} alt="" loading="lazy" referrerPolicy="no-referrer" />}
                    <div className="oferta-info">
                      <div className="oferta-topo">
                        <strong className={Number(o.economia_pct) > 0 ? 'pos' : 'neg'}>{moeda(o.preco_final_unit)}/un</strong>
                        {o.economia_pct != null && <Selo tipo={Number(o.economia_pct) >= LIMITE_OFERTA ? 'ok' : 'neutro'}>{Number(o.economia_pct) >= 0 ? `${pct(o.economia_pct)} mais barato` : `${pct(-o.economia_pct)} mais caro`}</Selo>}
                        <Selo tipo={statusDe(o.status)[1]}>{statusDe(o.status)[0]}</Selo>
                        <Selo tipo={confDe(o.confianca)[1]}>{o.metodo === 'imagem' ? '📷 ' : ''}{confDe(o.confianca)[0]}</Selo>
                      </div>
                      <div className="oferta-titulo">{o.titulo}</div>
                      <small className="sub">
                        {o.loja} · {dataBR(o.data_busca)} · comprando {Number(o.qtd_comprar)}{Number(o.unidades_por_item) > 1 ? ` × pack de ${Number(o.unidades_por_item)}` : ''}
                        {' '}· item {moeda(o.preco_anuncio)}{Number(o.frete) ? ` + frete ${moeda(o.frete)}` : ' · frete grátis'}{Number(o.descontos) ? ` − descontos ${moeda(o.descontos)}` : ''}
                      </small>
                      {o.detalhe_descontos && <small className="sub">🎟️ {o.detalhe_descontos}</small>}
                      {o.combo && <small className="sub">🧩 {o.combo}</small>}
                      {o.observacao && <small className="sub">{o.observacao}</small>}
                      <div className="acoes">
                        <a className="botao primario" href={o.url} target="_blank" rel="noreferrer">Abrir no AliExpress</a>
                        {o.status !== 'comprada' && <button className="botao" disabled={acao.ocupado} onClick={() => comprei(o, p)} title="Marca como comprada e cria o pedido de compra (rascunho)">Comprei → criar pedido</button>}
                        {o.status === 'nova' && <button className="botao" onClick={() => mudar(o, 'vista')}>Vi</button>}
                        {o.status !== 'descartada' && <button className="botao" onClick={() => mudar(o, 'descartada')}>Descartar</button>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Cartao>
          ))}
        </>
      )}
    </Pagina>
  )
}
