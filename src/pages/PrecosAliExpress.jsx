import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase'
import { Abas, Aviso, Campo, Carregando, Cartao, Mensagens, Modal, Num, Pagina, Selo, Vazio, useAcao, useDados } from '../components/ui'
import { buscarTudo } from '../lib/base'
import { ok } from '../lib/erros'
import { dataBR, dataHoraBR, moeda, pct } from '../lib/formato'

// Alertas de preço do AliExpress.
// Uma tarefa agendada no Chrome do Paulo (logado no AliExpress) abre esta tela e usa
// window.__aeMonitor para ler os produtos e gravar o que encontrou: preço do anúncio,
// cupons, combos, desconto por quantidade e vendedores mais baratos pela busca por foto.

const TIPOS = {
  preco: ['Preço caiu', 'ok'],
  cupom: ['Cupom', 'ok'],
  combo: ['Combo', 'ok'],
  quantidade: ['Desconto por quantidade', 'ok'],
  alternativa: ['Vendedor mais barato', 'aviso'],
  aumento: ['Preço subiu', 'neg'],
  indisponivel: ['Indisponível', 'neg'],
}
const ORIGENS = { anuncio: 'Anúncio de sempre', busca_foto: 'Busca por foto', busca_texto: 'Busca por nome', combo: 'Combo' }
const idDoLink = (url) => (String(url || '').match(/item\/(\d{8,20})/) || [])[1] || null
const linkSeguro = (u) => (/^https:\/\//.test(String(u || '')) ? u : null)

async function carregar() {
  const [produtos, vinculos, alertas, execucoes, compras] = await Promise.all([
    buscarTudo(() => supabase.from('produtos').select('id,sku,nome,tipo,categoria,custo_medio,estoque_real,estoque_minimo,ativo').eq('ativo', true).order('sku')),
    buscarTudo(() => supabase.from('ae_vinculos').select('*').order('id')),
    buscarTudo(() => supabase.from('ae_alertas').select('*').order('criado_em', { ascending: false }).limit(500)),
    supabase.from('ae_execucoes').select('*').order('iniciado_em', { ascending: false }).limit(10).then(ok),
    supabase.from('fornecedores').select('id,tipo,nome').then(ok).then((fs) => {
      const ids = fs.filter((f) => f.tipo === 'aliexpress' || /aliexpress/i.test(f.nome || '')).map((f) => f.id)
      return ids.length ? buscarTudo(() => supabase.from('pedido_compra_itens')
        .select('produto_id,custo_unitario,quantidade,descricao_externa,pedidos_compra!inner(data_pedido,fornecedor_id,status)')
        .in('pedidos_compra.fornecedor_id', ids).neq('pedidos_compra.status', 'cancelado')) : []
    }),
  ])
  // última oferta conferida de cada produto (as 4000 mais recentes bastam)
  const ofertas = ok(await supabase.from('ae_ofertas').select('*').order('capturado_em', { ascending: false }).limit(4000))
  return { produtos, vinculos, alertas, execucoes, compras, ofertas }
}

/** Monta a lista de produtos com referência de preço, vínculos e a melhor oferta recente. */
function montar(d) {
  const ultimaCompra = {}
  for (const c of d.compras) {
    const data = c.pedidos_compra?.data_pedido || ''
    const u = ultimaCompra[c.produto_id]
    if (!u || data > u.data) ultimaCompra[c.produto_id] = { data, custo: Number(c.custo_unitario), descricao: c.descricao_externa }
  }
  const vincs = {}
  for (const v of d.vinculos) (vincs[v.produto_id] ||= []).push(v)
  const ofs = {}
  for (const o of d.ofertas) (ofs[o.produto_id] ||= []).push(o)
  return d.produtos.map((p) => {
    const uc = ultimaCompra[p.id]
    const referencia = uc?.custo || Number(p.custo_medio) || null
    const lista = ofs[p.id] || []
    const ultimaData = lista[0]?.capturado_em || null
    const rodada = ultimaData ? lista.filter((o) => o.capturado_em.slice(0, 10) === ultimaData.slice(0, 10)) : []
    const melhor = rodada.filter((o) => o.preco_unit_final > 0).sort((a, b) => a.preco_unit_final - b.preco_unit_final)[0] || null
    return {
      ...p, referencia, ultimaCompra: uc || null, vinculos: vincs[p.id] || [], ultimaData, melhor,
      economia: referencia && melhor ? (1 - melhor.preco_unit_final / referencia) * 100 : null,
      historico: lista,
    }
  })
}

export default function PrecosAliExpress() {
  const { dados, erro, carregando, recarregar } = useDados(carregar)
  const [aba, setAba] = useState('alertas')
  const [busca, setBusca] = useState('')
  const [editar, setEditar] = useState(null)
  const [verProduto, setVerProduto] = useState(null)
  const acao = useAcao()
  const lista = useMemo(() => (dados ? montar(dados) : []), [dados])

  // Interface usada pela tarefa agendada (roda no Chrome do Paulo, logado).
  useEffect(() => {
    window.__aeMonitor = {
      versao: 1,
      async produtos() {
        const d = await carregar()
        return montar(d).map((p) => ({
          id: p.id, sku: p.sku, nome: p.nome, tipo: p.tipo, estoque: Number(p.estoque_real), estoque_minimo: Number(p.estoque_minimo),
          referencia: p.referencia, ultima_compra: p.ultimaCompra, ultima_conferencia: p.ultimaData,
          vinculos: p.vinculos.filter((v) => v.ativo).map((v) => ({ id: v.id, url: v.url, item_id: v.item_id, variacao: v.variacao, imagem_url: v.imagem_url, unidades_por_item: Number(v.unidades_por_item) })),
        }))
      },
      async vincular({ produto_id, url, variacao = null, imagem_url = null, unidades_por_item = 1, observacao = null }) {
        return ok(await supabase.from('ae_vinculos').upsert(
          { produto_id, url, item_id: idDoLink(url), variacao, imagem_url, unidades_por_item, observacao, ativo: true },
          { onConflict: 'produto_id,url' }).select())
      },
      async alertas(dias = 7) {
        const desde = new Date(Date.now() - dias * 86400000).toISOString()
        return ok(await supabase.from('ae_alertas').select('id,produto_id,tipo,titulo,preco_novo,url,visto,criado_em').gte('criado_em', desde).order('criado_em', { ascending: false }))
      },
      async salvar({ ofertas = [], alertas = [] }) {
        if (ofertas.length) ok(await supabase.from('ae_ofertas').insert(ofertas))
        if (alertas.length) ok(await supabase.from('ae_alertas').insert(alertas))
        return { ofertas: ofertas.length, alertas: alertas.length }
      },
      async iniciar(observacao = null) {
        return ok(await supabase.from('ae_execucoes').insert({ observacao }).select().single()).id
      },
      async terminar(id, { produtos_conferidos = 0, alertas_gerados = 0, observacao = null } = {}) {
        ok(await supabase.from('ae_execucoes').update({ terminado_em: new Date().toISOString(), produtos_conferidos, alertas_gerados, observacao }).eq('id', id))
        return true
      },
      recarregar,
    }
    return () => { delete window.__aeMonitor }
  }, [recarregar])

  const alertas = dados?.alertas || []
  const novos = alertas.filter((a) => !a.visto)
  const nomeDe = useMemo(() => Object.fromEntries(lista.map((p) => [p.id, p])), [lista])
  const semVinculo = lista.filter((p) => !p.vinculos.length).length
  const ultimaExec = dados?.execucoes?.[0]
  const economiaTotal = novos.reduce((s, a) => s + (a.economia_pct > 0 ? 1 : 0), 0)

  const marcar = (ids, visto = true) => acao.executar(async () => {
    ok(await supabase.from('ae_alertas').update({ visto }).in('id', ids))
    await recarregar()
  })

  const filtrados = lista.filter((p) => !busca || `${p.sku} ${p.nome}`.toLowerCase().includes(busca.toLowerCase()))

  return (
    <Pagina titulo="Alertas de preço AliExpress"
      subtitulo="Todo dia de manhã o seu Chrome confere os anúncios dos produtos, os cupons, os combos e o desconto por quantidade, e procura vendedores mais baratos pela busca por foto. Aqui aparece tudo o que vale a pena."
      acoes={<button className="botao" onClick={recarregar}>Atualizar</button>}>
      {carregando && <Carregando />}
      <Aviso tipo="erro">{erro}</Aviso>
      <Mensagens acao={acao} />
      {dados && (
        <>
          <div className="numeros">
            <div className="numero"><span>Alertas novos</span><b>{novos.length}</b></div>
            <div className="numero"><span>Produtos monitorados</span><b>{lista.length}</b></div>
            <div className="numero"><span>Sem anúncio vinculado</span><b>{semVinculo}</b></div>
            <div className="numero"><span>Última conferência</span><b>{ultimaExec ? dataHoraBR(ultimaExec.terminado_em || ultimaExec.iniciado_em) : '—'}</b></div>
          </div>
          {!dados.execucoes.length && (
            <Aviso>A primeira conferência ainda não rodou. Ela acontece sozinha todo dia de manhã, com o computador ligado e o Chrome aberto. Na primeira vez, ela também descobre o anúncio de cada produto pelo seu histórico de pedidos.</Aviso>
          )}
          <Abas abas={[['alertas', `Alertas${novos.length ? ` (${novos.length})` : ''}`], ['produtos', 'Produtos'], ['historico', 'Conferências']]} ativa={aba} onTrocar={setAba} />

          {aba === 'alertas' && (
            <Cartao titulo="O que vale a pena agora" acoes={novos.length > 0 && <button className="botao" onClick={() => marcar(novos.map((a) => a.id))}>Marcar todos como vistos</button>}>
              {!alertas.length ? <Vazio>Nenhum alerta ainda.</Vazio> : (
                <div className="ae-alertas">
                  {alertas.slice(0, 120).map((a) => {
                    const [rot, tipo] = TIPOS[a.tipo] || [a.tipo, 'info']
                    const p = nomeDe[a.produto_id]
                    const url = linkSeguro(a.url)
                    return (
                      <div key={a.id} className={`ae-alerta ${a.visto ? 'visto' : ''}`}>
                        <div className="ae-alerta-topo">
                          <Selo tipo={tipo}>{rot}</Selo>
                          <span className="dica">{dataHoraBR(a.criado_em)}{a.valido_ate ? ` · vale até ${dataBR(a.valido_ate + 'T12:00')}` : ''}</span>
                        </div>
                        <b>{a.titulo}</b>
                        {p && <div className="dica">{p.sku} — {p.nome}</div>}
                        {a.detalhe && <p>{a.detalhe}</p>}
                        {(a.preco_referencia || a.preco_novo) && (
                          <div className="ae-precos">
                            {a.preco_referencia ? <span>Hoje você paga <b>{moeda(a.preco_referencia)}</b></span> : null}
                            {a.preco_novo ? <span>Agora <b>{moeda(a.preco_novo)}</b> por peça</span> : null}
                            {a.economia_pct ? <Selo tipo={a.economia_pct > 0 ? 'ok' : 'neg'}>{a.economia_pct > 0 ? '−' : '+'}{pct(Math.abs(a.economia_pct))}</Selo> : null}
                          </div>
                        )}
                        <div className="acoes">
                          {url && <a className="botao primario" href={url} target="_blank" rel="noopener noreferrer">Abrir no AliExpress</a>}
                          <button className="botao" onClick={() => marcar([a.id], !a.visto)}>{a.visto ? 'Marcar como novo' : 'Já vi'}</button>
                          {p && <button className="link" onClick={() => setVerProduto(p)}>Ver produto</button>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </Cartao>
          )}

          {aba === 'produtos' && (
            <Cartao titulo="Produtos e anúncios" acoes={<input placeholder="Buscar produto" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar produto" />}>
              <p className="dica">Referência = custo da peça na última compra pelo AliExpress (ou o custo médio). Melhor oferta = menor preço por peça na última conferência, já com cupons, combo, frete e imposto.</p>
              <div className="tabela-rolagem">
                <table className="tabela">
                  <thead><tr><th>Produto</th><th>Anúncio</th><th className="num">Referência</th><th className="num">Melhor oferta</th><th className="num">Diferença</th><th>Conferido</th><th /></tr></thead>
                  <tbody>
                    {filtrados.map((p) => (
                      <tr key={p.id}>
                        <td><b>{p.nome}</b><div className="dica">{p.sku}{p.tipo === 'kit' ? ' · kit' : ''}</div></td>
                        <td>{p.vinculos.length ? p.vinculos.map((v) => linkSeguro(v.url) ? <div key={v.id}><a href={v.url} target="_blank" rel="noopener noreferrer">{v.item_id || 'abrir'}</a>{v.variacao ? <span className="dica"> · {v.variacao}</span> : null}</div> : null) : <Selo tipo="aviso">sem vínculo</Selo>}</td>
                        <td className="num">{p.referencia ? moeda(p.referencia) : '—'}</td>
                        <td className="num">{p.melhor ? <>{moeda(p.melhor.preco_unit_final)}<div className="dica">{ORIGENS[p.melhor.origem] || p.melhor.origem}</div></> : '—'}</td>
                        <td className="num">{p.economia == null ? '—' : <Selo tipo={p.economia >= 5 ? 'ok' : p.economia <= -5 ? 'neg' : 'info'}>{p.economia >= 0 ? '−' : '+'}{pct(Math.abs(p.economia))}</Selo>}</td>
                        <td>{p.ultimaData ? dataBR(p.ultimaData) : <span className="dica">nunca</span>}</td>
                        <td className="acoes-linha"><button className="link" onClick={() => setVerProduto(p)}>Detalhes</button> <button className="link" onClick={() => setEditar({ produto: p })}>Vincular</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Cartao>
          )}

          {aba === 'historico' && (
            <Cartao titulo="Últimas conferências">
              {!dados.execucoes.length ? <Vazio>Nenhuma conferência ainda.</Vazio> : (
                <table className="tabela">
                  <thead><tr><th>Início</th><th>Fim</th><th className="num">Produtos</th><th className="num">Alertas</th><th>Observação</th></tr></thead>
                  <tbody>{dados.execucoes.map((e) => (
                    <tr key={e.id}><td>{dataHoraBR(e.iniciado_em)}</td><td>{e.terminado_em ? dataHoraBR(e.terminado_em) : <Selo tipo="aviso">não terminou</Selo>}</td>
                      <td className="num">{e.produtos_conferidos}</td><td className="num">{e.alertas_gerados}</td><td>{e.observacao}</td></tr>
                  ))}</tbody>
                </table>
              )}
            </Cartao>
          )}
          {economiaTotal > 0 && <p className="dica">{economiaTotal} alerta(s) novo(s) com economia sobre o que você paga hoje.</p>}
        </>
      )}

      {editar && <Vincular produto={editar.produto} onFechar={() => setEditar(null)} onSalvo={() => { setEditar(null); recarregar() }} />}
      {verProduto && <Detalhes p={lista.find((x) => x.id === verProduto.id) || verProduto} onFechar={() => setVerProduto(null)} onVincular={() => { setEditar({ produto: verProduto }); setVerProduto(null) }} recarregar={recarregar} />}
    </Pagina>
  )
}

function Vincular({ produto, onFechar, onSalvo }) {
  const [f, setF] = useState({ url: '', variacao: '', imagem_url: '', unidades_por_item: 1 })
  const acao = useAcao()
  const salvar = () => acao.executar(async () => {
    const url = f.url.trim()
    if (!/^https:\/\/([a-z]+\.)?aliexpress\.(com|us)\//i.test(url)) throw new Error('Cole o link de um anúncio do AliExpress (começa com https://…aliexpress.com/item/…).')
    ok(await supabase.from('ae_vinculos').upsert({
      produto_id: produto.id, url, item_id: idDoLink(url), variacao: f.variacao || null,
      imagem_url: f.imagem_url || null, unidades_por_item: f.unidades_por_item || 1, ativo: true,
    }, { onConflict: 'produto_id,url' }))
    onSalvo()
  })
  return (
    <Modal titulo={`Vincular anúncio — ${produto.nome}`} onFechar={onFechar}>
      <Mensagens acao={acao} />
      <Campo rotulo="Link do anúncio no AliExpress"><input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://pt.aliexpress.com/item/1005….html" /></Campo>
      <Campo rotulo="Variação (cor, modelo, quantidade)"><input value={f.variacao} onChange={(e) => setF({ ...f, variacao: e.target.value })} /></Campo>
      <Campo rotulo="Peças em cada item do anúncio" dica="Ex.: um anúncio de 'kit com 3 cápsulas' = 3."><Num value={f.unidades_por_item} onChange={(v) => setF({ ...f, unidades_por_item: v })} casas={0} /></Campo>
      <Campo rotulo="Link da foto (opcional)" dica="Se ficar vazio, a conferência usa a foto principal do anúncio na busca por imagem."><input value={f.imagem_url} onChange={(e) => setF({ ...f, imagem_url: e.target.value })} /></Campo>
      <div className="acoes"><button className="botao primario" disabled={acao.ocupado} onClick={salvar}>Salvar</button><button className="botao" onClick={onFechar}>Cancelar</button></div>
    </Modal>
  )
}

function Detalhes({ p, onFechar, onVincular, recarregar }) {
  const acao = useAcao()
  const desvincular = (id) => acao.executar(async () => { ok(await supabase.from('ae_vinculos').update({ ativo: false }).eq('id', id)); await recarregar() })
  const hist = p.historico || []
  return (
    <Modal titulo={p.nome} onFechar={onFechar} largura={820}>
      <Mensagens acao={acao} />
      <div className="numeros">
        <div className="numero"><span>Referência</span><b>{p.referencia ? moeda(p.referencia) : '—'}</b></div>
        <div className="numero"><span>Melhor oferta</span><b>{p.melhor ? moeda(p.melhor.preco_unit_final) : '—'}</b></div>
        <div className="numero"><span>Estoque</span><b>{Number(p.estoque_real || 0).toLocaleString('pt-BR')} / mín. {Number(p.estoque_minimo || 0).toLocaleString('pt-BR')}</b></div>
      </div>
      {p.ultimaCompra && <p className="dica">Última compra no AliExpress em {dataBR(p.ultimaCompra.data + 'T12:00')}: {moeda(p.ultimaCompra.custo)} por peça{p.ultimaCompra.descricao ? ` — ${p.ultimaCompra.descricao}` : ''}.</p>}
      <h3>Anúncios vinculados</h3>
      {p.vinculos.filter((v) => v.ativo).length ? p.vinculos.filter((v) => v.ativo).map((v) => (
        <div key={v.id} className="linha-flex">
          {linkSeguro(v.url) ? <a href={v.url} target="_blank" rel="noopener noreferrer">{v.item_id || v.url}</a> : <span>{v.url}</span>}
          <span className="dica">{v.variacao || ''}{Number(v.unidades_por_item) > 1 ? ` · ${v.unidades_por_item} peças por item` : ''}</span>
          <button className="link" onClick={() => desvincular(v.id)}>Remover</button>
        </div>
      )) : <p className="dica">Nenhum. A conferência tenta achar pelo histórico de pedidos.</p>}
      <div className="acoes"><button className="botao" onClick={onVincular}>Vincular outro anúncio</button></div>
      <h3>Ofertas encontradas</h3>
      {!hist.length ? <Vazio>Ainda não conferido.</Vazio> : (
        <div className="tabela-rolagem">
          <table className="tabela">
            <thead><tr><th>Data</th><th>Origem</th><th>Anúncio</th><th>Cupons / combo</th><th className="num">Por peça</th></tr></thead>
            <tbody>{hist.slice(0, 60).map((o) => (
              <tr key={o.id}>
                <td>{dataBR(o.capturado_em)}</td>
                <td>{ORIGENS[o.origem] || o.origem}</td>
                <td>{linkSeguro(o.url) ? <a href={o.url} target="_blank" rel="noopener noreferrer">{o.titulo || 'abrir'}</a> : o.titulo}{o.loja ? <div className="dica">{o.loja}{o.avaliacao ? ` · ★ ${o.avaliacao}` : ''}{o.vendidos ? ` · ${o.vendidos} vendidos` : ''}</div> : null}</td>
                <td>{[o.cupons, o.desconto_qtd].filter(Boolean).join(' · ') || '—'}{o.qtd_simulada > 1 ? <div className="dica">comprando {o.qtd_simulada}</div> : null}</td>
                <td className="num"><b>{o.preco_unit_final ? moeda(o.preco_unit_final) : '—'}</b></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}
