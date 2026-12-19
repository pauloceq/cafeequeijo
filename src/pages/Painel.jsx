import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { LIMITE_OFERTA } from './OfertasAliExpress'
import { useAuth } from '../auth'
import { Aviso, BotaoAtualizar, Carregando, Cartao, Pagina, Pilulas, Selo, useDados, Vazio } from '../components/ui'
import { ok } from '../lib/erros'
import { carregarBase, buscarTudo } from '../lib/base'
import { dataBR, hojeISO, moeda, numero, pct } from '../lib/formato'
import { analisar, parametros, tarifaVigente } from '../lib/precificacao'

const PERIODOS = { hoje: 'Hoje', d7: '7 dias', mes: 'Este mês', mesPassado: 'Mês passado', ano: 'Este ano' }
const NOME_PERIODO = { hoje: 'hoje', d7: 'nos últimos 7 dias', mes: 'no mês', mesPassado: 'no mês passado', ano: 'no ano' }
const semCentavosZerados = (txt) => txt.replace(/,00$/, '')

export default function Painel() {
  const { ehDono } = useAuth()
  const navigate = useNavigate()
  const [periodo, setPeriodo] = useState(() => { try { return localStorage.getItem('painel.periodo') || 'mes' } catch { return 'mes' } })
  const mudarPeriodo = (p) => { setPeriodo(p); try { localStorage.setItem('painel.periodo', p) } catch { /* sem armazenamento */ } }
  const { dados, erro, carregando, atualizando, atualizadoEm, recarregar } = useDados(async () => {
    const hoje = hojeISO()
    const inicioMes = `${hoje.slice(0, 8)}01T00:00:00-03:00`
    const d = new Date(`${hoje}T12:00:00-03:00`); d.setDate(1); d.setMonth(d.getMonth() - 1)
    const inicioMesPassado = d.toISOString().slice(0, 10)
    const inicioCarga = `${[inicioMesPassado, `${hoje.slice(0, 4)}-01-01`].sort()[0]}T00:00:00-03:00`
    const base = await carregarBase({ tarifas: ehDono, config: true, produtoConta: ehDono })
    const [vendasMes, compras, prejuizo, pagar, aLiberar, ofertas, ocorrenciasAbertas] = await Promise.all([
      buscarTudo(() => supabase.from('vw_vendas').select('id,data,conta_id,status,receita,lucro,liquido_previsto').gte('data', inicioCarga).eq('status', 'concluida')),
      supabase.from('pedidos_compra').select('id,status,data_pedido,previsao_chegada,fornecedores(nome),numero_externo')
        .in('status', ['rascunho', 'enviado']).order('previsao_chegada', { nullsFirst: false }).then(ok),
      ehDono ? supabase.from('vw_vendas').select('id,data,conta_nome,codigo_externo,receita,lucro,itens_resumo')
        .eq('status', 'concluida').lt('lucro', 0).gte('data', new Date(Date.now() - 30 * 864e5).toISOString())
        .order('data', { ascending: false }).limit(20).then(ok) : [],
      ehDono ? supabase.from('contas_pagar').select('*').is('pago_em', null)
        .lte('vencimento', new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)).order('vencimento').then(ok) : [],
      // vendas cujo dinheiro ainda não foi liberado pela plataforma
      // (todas as contas e todos os meses; mesma regra da aba "A receber" do Financeiro)
      ehDono ? buscarTudo(() => supabase.from('vw_vendas').select('id,data,conta_nome,liquido_previsto,previsao_recebimento')
        .eq('status', 'concluida').is('valor_recebido', null)
        .or(`origem.neq.historico,previsao_recebimento.gte.${new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10)}`)) : [],
      // ofertas novas do AliExpress bem abaixo do custo médio (monitor diário)
      ehDono ? supabase.from('ofertas_aliexpress').select('id,produto_id,preco_final_unit,economia_pct,produtos(sku,nome)')
        .eq('status', 'nova').gte('economia_pct', LIMITE_OFERTA).order('economia_pct', { ascending: false }).limit(50)
        .then((r) => r.data || []) : [],
      // ocorrências (reclamações, devoluções) ainda não resolvidas
      supabase.from('ocorrencias').select('id', { count: 'exact', head: true }).in('status', ['aberta', 'em_andamento'])
        .then((r) => r.count || 0),
    ])
    return { tarifas: [], produtoConta: [], ...base, vendasMes: vendasMes.filter((v) => new Date(v.data) >= new Date(inicioMes)), vendasPeriodo: vendasMes, inicioMesPassado, inicioMes,
      compras, prejuizo, pagar, aLiberar, ofertas, ocorrenciasAbertas, inicioDia: new Date(`${hoje}T00:00:00-03:00`), carregadoComoDono: ehDono }
  }, [ehDono])

  if (carregando) return <Pagina titulo="Painel"><Carregando /></Pagina>
  if (!dados) return <Pagina titulo="Painel"><Aviso tipo="erro">{erro}</Aviso></Pagina>

  const { vendasPeriodo, inicioMesPassado, inicioMes } = dados
  const desde = {
    hoje: dados.inicioDia, d7: new Date(dados.inicioDia.getTime() - 6 * 864e5), mes: new Date(inicioMes),
    mesPassado: new Date(`${inicioMesPassado}T00:00:00-03:00`), ano: new Date(`${hojeISO().slice(0, 4)}-01-01T00:00:00-03:00`),
  }[periodo]
  const ate = periodo === 'mesPassado' ? new Date(inicioMes) : null
  const noPeriodo = vendasPeriodo.filter((v) => { const t = new Date(v.data); return t >= desde && (!ate || t < ate) })
  const somaP = (l, k) => l.reduce((s, v) => s + Number(v[k] || 0), 0)
  const porContaPeriodo = {}
  for (const v of noPeriodo) (porContaPeriodo[v.conta_id] ||= []).push(v)
  // contas desativadas só aparecem se tiverem venda no período
  const linhasPeriodo = dados.contas.filter((c) => c.ativa !== false || porContaPeriodo[c.id]).map((c) => {
    const l = porContaPeriodo[c.id] || []
    return { conta: c, q: l.length, fat: somaP(l, 'receita'), liq: somaP(l, 'liquido_previsto'), luc: somaP(l, 'lucro') }
  })
  const totP = { q: noPeriodo.length, fat: somaP(noPeriodo, 'receita'), liq: somaP(noPeriodo, 'liquido_previsto'), luc: somaP(noPeriodo, 'lucro') }

  const { contas, produtos, vendasMes, compras, prejuizo, pagar, aLiberar = [], ofertas = [], inicioDia, tarifas, config, produtoConta, carregadoComoDono } = dados
  const porConta = contas.map((c) => {
    const mes = vendasMes.filter((v) => v.conta_id === c.id)
    const dia = mes.filter((v) => new Date(v.data) >= inicioDia)
    const soma = (l, k) => l.reduce((s, v) => s + Number(v[k] || 0), 0)
    return { conta: c, qDia: dia.length, fDia: soma(dia, 'receita'), qMes: mes.length, fMes: soma(mes, 'receita'), lMes: soma(mes, 'lucro') }
  })
  const tot = porConta.reduce((t, r) => ({ qDia: t.qDia + r.qDia, fDia: t.fDia + r.fDia, qMes: t.qMes + r.qMes, fMes: t.fMes + r.fMes, lMes: t.lMes + r.lMes }),
    { qDia: 0, fDia: 0, qMes: 0, fMes: 0, lMes: 0 })

  // A liberar: tudo o que as plataformas ainda vão repassar (todas as contas, vendas de qualquer mês)
  const totalALiberar = aLiberar.reduce((s, v) => s + Number(v.liquido_previsto || 0), 0)
  const hojeStr = hojeISO()
  const proximaLiberacao = aLiberar.map((v) => v.previsao_recebimento).filter((d) => d && d >= hojeStr).sort()[0]
  const aLiberarPorConta = Object.entries(aLiberar.reduce((a, v) => { a[v.conta_nome] = (a[v.conta_nome] || 0) + Number(v.liquido_previsto || 0); return a }, {}))
    .sort((a, b) => b[1] - a[1])
  // mais críticos primeiro (maior falta em relação ao mínimo)
  const abaixoMinimo = produtos.filter((p) => p.ativo && p.tipo === 'peca' && Number(p.estoque_real) <= Number(p.estoque_minimo))
    .sort((a, b) => (Number(a.estoque_real) - Number(a.estoque_minimo)) - (Number(b.estoque_real) - Number(b.estoque_minimo)))
  const situacaoCompra = (c) => {
    if (c.status !== 'enviado' || !c.previsao_chegada) return null
    if (c.previsao_chegada < hojeStr) return 'atrasado'
    if (c.previsao_chegada === hojeStr) return 'hoje'
    return null
  }
  const comprasAtrasadas = compras.filter((c) => situacaoCompra(c) === 'atrasado').length
  const ofertasPorProduto = Object.values(ofertas.reduce((a, o) => { (a[o.produto_id] ||= o); return a }, {}))

  // anúncios abaixo do preço mínimo (lucro zero)
  const alertasPreco = []
  if (ehDono && carregadoComoDono) {
    const prodPorId = new Map(produtos.map((p) => [p.id, p]))
    const contaPorId = new Map(contas.map((c) => [c.id, c]))
    for (const pc of produtoConta) {
      const prod = prodPorId.get(pc.produto_id)
      const conta = contaPorId.get(pc.conta_id)
      if (!prod || !conta || !pc.preco || !pc.ativo) continue
      const par = parametros({ produto: prod, conta, tarifa: tarifaVigente(tarifas, conta.id), config, pc })
      const a = analisar(Number(pc.preco), par)
      if (a.alerta === 'abaixo_minimo') alertasPreco.push({ prod, conta, preco: pc.preco, minimo: a.minimo })
    }
  }

  return (
    <Pagina titulo="Painel" subtitulo={`Hoje, ${new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}`}
      acoes={<BotaoAtualizar recarregar={recarregar} atualizando={atualizando} atualizadoEm={atualizadoEm} />}>
      {erro && <Aviso tipo="erro">Não consegui atualizar agora ({erro}). Mostrando os últimos dados carregados.</Aviso>}
      <Pilulas rotulo="Período" opcoes={Object.entries(PERIODOS)} valor={periodo} onChange={mudarPeriodo} />
      <div className="numeros">
        <Link to="/vendas" className="numero"><span>Vendas hoje</span><b>{tot.qDia}</b><small>{moeda(tot.fDia)}</small></Link>
        {periodo !== 'hoje' && <div className="numero"><span>Vendas {NOME_PERIODO[periodo]}</span><b>{totP.q}</b><small>{moeda(totP.fat)}</small></div>}
        {ehDono && <div className="numero"><span>Lucro {NOME_PERIODO[periodo]}</span><b className={totP.luc < 0 ? 'neg' : ''}>{moeda(totP.luc)}</b><small>{totP.fat ? pct((totP.luc / totP.fat) * 100) + ' de margem' : '—'}</small></div>}
        {ehDono
          ? <Link to="/financeiro" className="numero"><span>A liberar (todas as contas)</span><b>{moeda(totalALiberar)}</b>
              <small>{aLiberar.length} venda{aLiberar.length === 1 ? '' : 's'}{proximaLiberacao ? ` · próxima em ${proximaLiberacao.slice(8, 10)}/${proximaLiberacao.slice(5, 7)}` : ''}</small>
              <small className="sub por-conta">{aLiberarPorConta.map(([n, v]) => `${n.replace('Mercado Livre', 'ML')} ${semCentavosZerados(moeda(v))}`).join(' · ')}</small></Link>
          : <div className="numero"><span>Abaixo do mínimo</span><b className={abaixoMinimo.length ? 'neg' : ''}>{abaixoMinimo.length}</b><small>peças</small></div>}
      </div>

      {/* o que pede atenção agora — cada item leva à tela certa */}
      {(() => {
        const itens = [
          [abaixoMinimo.length, 'abaixo do estoque mínimo', '/reposicao', 'neg'],
          [comprasAtrasadas, `compra${comprasAtrasadas === 1 ? '' : 's'} atrasada${comprasAtrasadas === 1 ? '' : 's'}`, '/compras', 'neg'],
          [dados.ocorrenciasAbertas || 0, 'ocorrências em aberto', '/ocorrencias', 'aviso'],
          ...(ehDono ? [
            [pagar.length, 'contas a pagar em 7 dias', '/financeiro', 'aviso'],
            [prejuizo.length, 'vendas com prejuízo (30 dias)', '/vendas', 'neg'],
            [alertasPreco.length, 'anúncios abaixo do preço mínimo', '/precificacao', 'neg'],
            [ofertasPorProduto.length, 'ofertas no AliExpress abaixo do custo', '/ofertas', 'ok'],
          ] : []),
        ].filter(([n]) => n > 0)
        return itens.length ? (
          <div className="atencao" aria-label="Pede atenção">
            {itens.map(([n, txt, rota, tipo]) => <Link key={rota + txt} to={rota} className={`atencao-item atencao-${tipo}`}><b>{n}</b> {txt}</Link>)}
          </div>
        ) : null
      })()}

      <div className="grade-2">
        <Cartao titulo={`Vendas por conta · ${PERIODOS[periodo].toLowerCase()}`} className="cartao-contas">
          <table className="tabela tabela-contas">
            <thead><tr><th>Conta</th><th className="num">Vendas</th><th className="num">Faturamento</th>
              <th className="num" title="Preço menos tarifa e frete da plataforma">Líquido</th>{ehDono && <th className="num">Lucro</th>}</tr></thead>
            <tbody>
              {linhasPeriodo.map((r) => (
                <tr key={r.conta.id} className="clicavel" onClick={() => navigate(`/vendas?conta=${r.conta.id}`)} title="Ver as vendas desta conta">
                  <td className="nowrap"><span className="bolinha" style={{ background: r.conta.cor }} />{r.conta.nome}</td>
                  <td className="num">{r.q}</td><td className="num">{moeda(r.fat)}</td>
                  <td className="num">{moeda(r.liq)}{r.fat > 0 && <small className="sub"> {pct((r.liq / r.fat) * 100)}</small>}</td>
                  {ehDono && <td className={`num ${r.luc < 0 ? 'neg' : ''}`}>{moeda(r.luc)}</td>}
                </tr>
              ))}
              <tr className="destaque">
                <td><b>Total</b></td><td className="num"><b>{totP.q}</b></td><td className="num"><b>{moeda(totP.fat)}</b></td>
                <td className="num"><b>{moeda(totP.liq)}</b>{totP.fat > 0 && <small className="sub"> {pct((totP.liq / totP.fat) * 100)}</small>}</td>
                {ehDono && <td className={`num ${totP.luc < 0 ? 'neg' : ''}`}><b>{moeda(totP.luc)}</b></td>}
              </tr>
            </tbody>
          </table>
          <div className="lista-contas">
            {[...linhasPeriodo.map((r) => ({ ...r, nome: r.conta.nome, cor: r.conta.cor })), { ...totP, nome: 'Total', total: true }].map((r) => (
              <div key={r.nome} className={`linha-conta ${r.total ? 'total' : ''}`}>
                <div className="linha-conta-topo">
                  <span>{r.cor && <span className="bolinha" style={{ background: r.cor }} />}<b>{r.nome}</b></span>
                  <small>{r.q} venda{r.q === 1 ? '' : 's'}</small>
                </div>
                <div className="linha-conta-valores">
                  <div><small>Faturamento</small><span>{moeda(r.fat)}</span></div>
                  <div><small>Líquido{r.fat > 0 ? ` · ${pct((r.liq / r.fat) * 100)}` : ''}</small><span>{moeda(r.liq)}</span></div>
                  {ehDono && <div><small>Lucro</small><span className={r.luc < 0 ? 'neg' : ''}>{moeda(r.luc)}</span></div>}
                </div>
              </div>
            ))}
          </div>
          <p className="dica">Líquido = o que a plataforma repassa (preço − tarifa − frete). O lucro desconta ainda custo do produto, publicidade e embalagem.</p>
        </Cartao>

        <Cartao titulo="Produtos abaixo do estoque mínimo" acoes={ehDono && <Link to="/reposicao" className="botao">Lista de compra</Link>}>
          {abaixoMinimo.length === 0 ? <Vazio>Tudo certo! Nenhuma peça abaixo do mínimo.</Vazio> : (
            <table className="tabela">
              <thead><tr><th>SKU</th><th>Produto</th><th className="num">Estoque</th><th className="num">Mínimo</th></tr></thead>
              <tbody>
                {abaixoMinimo.slice(0, 12).map((p) => (
                  <tr key={p.id}><td>{p.sku}</td><td>{p.nome}</td><td className="num neg">{numero(p.estoque_real)}</td><td className="num">{numero(p.estoque_minimo)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {abaixoMinimo.length > 12 && <p className="dica">+ {abaixoMinimo.length - 12} outras peças. <Link to="/reposicao">Ver todas</Link></p>}
        </Cartao>

        <Cartao titulo="Pedidos de compra pendentes" acoes={ehDono && <Link to="/compras" className="botao">Ver compras</Link>}>
          {compras.length === 0 ? <Vazio>Nenhum pedido pendente.</Vazio> : (
            <table className="tabela">
              <thead><tr><th>#</th><th>Fornecedor</th><th>Status</th><th>Chegada prevista</th></tr></thead>
              <tbody>
                {compras.map((c) => {
                  const sit = situacaoCompra(c)
                  const atrasado = sit === 'atrasado'
                  return (
                    <tr key={c.id}>
                      <td>{c.id}{c.numero_externo ? <small className="dica"> ({c.numero_externo})</small> : null}</td>
                      <td>{c.fornecedores?.nome}</td>
                      <td><Selo tipo={c.status === 'enviado' ? 'info' : 'neutro'}>{c.status === 'enviado' ? 'a caminho' : 'rascunho'}</Selo></td>
                      <td className={atrasado ? 'neg' : ''}>{c.previsao_chegada ? dataBR(c.previsao_chegada + 'T12:00') : '—'}{atrasado ? ' (atrasado)' : sit === 'hoje' ? ' (chega hoje)' : ''}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </Cartao>

        {ehDono && (
          <Cartao titulo="Alertas">
            {!alertasPreco.length && !prejuizo.length && !pagar.length && !ofertas.length && <Vazio>Nenhum alerta. 🎉</Vazio>}
            {ofertas.length > 0 && (
              <>
                <h3>🛍️ Ofertas no AliExpress abaixo do custo médio</h3>
                <ul className="lista">
                  {ofertasPorProduto.slice(0, 8).map((o) => (
                    <li key={o.id}><b>{o.produtos?.sku}</b> {o.produtos?.nome}: {moeda(o.preco_final_unit)}/un — <span className="pos">{pct(o.economia_pct)} mais barato</span></li>
                  ))}
                </ul>
                <Link to="/ofertas" className="botao">Ver ofertas de {ofertasPorProduto.length} produto{ofertasPorProduto.length > 1 ? 's' : ''}</Link>
              </>
            )}
            {alertasPreco.length > 0 && (
              <>
                <h3>Anúncios abaixo do preço mínimo (dão prejuízo)</h3>
                <ul className="lista">
                  {alertasPreco.map((a, i) => (
                    <li key={i}><b>{a.prod.sku}</b> em {a.conta.nome}: {moeda(a.preco)} — mínimo {moeda(a.minimo)} <Link to="/precificacao">ajustar</Link></li>
                  ))}
                </ul>
              </>
            )}
            {prejuizo.length > 0 && (
              <>
                <h3>Vendas com prejuízo (últimos 30 dias)</h3>
                <ul className="lista">
                  {prejuizo.map((v) => (
                    <li key={v.id}>{dataBR(v.data)} · {v.conta_nome} · {v.itens_resumo}: <span className="neg">{moeda(v.lucro)}</span></li>
                  ))}
                </ul>
              </>
            )}
            {pagar.length > 0 && (
              <>
                <h3>Contas a pagar nos próximos 7 dias</h3>
                <ul className="lista">
                  {pagar.map((c) => (
                    <li key={c.id} className={c.vencimento < hojeISO() ? 'neg' : ''}>{dataBR(c.vencimento + 'T12:00')} · {c.descricao} {c.parcela && `(${c.parcela})`}: <b>{moeda(c.valor)}</b></li>
                  ))}
                </ul>
                <Link to="/financeiro">Abrir financeiro</Link>
              </>
            )}
          </Cartao>
        )}
      </div>
    </Pagina>
  )
}
