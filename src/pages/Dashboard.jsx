import { useMemo, useState } from 'react'
import { supabase } from '../supabase'
import { Abas, Aviso, Carregando, Cartao, Pagina, useDados, Vazio } from '../components/ui'
import { BarrasH, Colunas, corConta, Legenda, MapaCalor } from '../components/graficos'
import { ok } from '../lib/erros'
import { buscarTudo, carregarBase } from '../lib/base'
import { hojeISO, moeda, numero, pct } from '../lib/formato'

const DIA = 864e5
const somaDias = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * DIA).toISOString().slice(0, 10)
const diasEntre = (de, ate) => Math.round((Date.parse(ate + 'T12:00:00Z') - Date.parse(de + 'T12:00:00Z')) / DIA) + 1
const local = (d) => new Date(new Date(d).getTime() - 3 * 3600e3) // horário de Brasília
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const ddmm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const rotMes = (ym) => `${MESES[+ym.slice(5, 7) - 1]}/${ym.slice(2, 4)}`
const n = (v) => Number(v) || 0

const PERIODOS = [
  ['7', '7 dias', () => [somaDias(hojeISO(), -6), hojeISO()]],
  ['30', '30 dias', () => [somaDias(hojeISO(), -29), hojeISO()]],
  ['90', '90 dias', () => [somaDias(hojeISO(), -89), hojeISO()]],
  ['mes', 'Este mês', () => [hojeISO().slice(0, 8) + '01', hojeISO()]],
  ['12m', '12 meses', () => { const d = new Date(hojeISO() + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 11, 1); return [d.toISOString().slice(0, 10), hojeISO()] }],
  ['ano', 'Este ano', () => [hojeISO().slice(0, 4) + '-01-01', hojeISO()]],
]

/** Períodos do gráfico: dias (até 31), semanas (até 120 dias) ou meses. */
function montarPeriodos(de, ate) {
  const dias = diasEntre(de, ate)
  const tipo = dias <= 31 ? 'dia' : dias <= 120 ? 'semana' : 'mes'
  const chave = (iso) => {
    if (tipo === 'dia') return iso
    if (tipo === 'mes') return iso.slice(0, 7)
    const d = new Date(iso + 'T12:00:00Z'); const dow = (d.getUTCDay() + 6) % 7 // segunda = 0
    return somaDias(iso, -dow)
  }
  const cats = []
  const vistos = new Set()
  for (let iso = de; iso <= ate; iso = somaDias(iso, 1)) {
    const k = chave(iso)
    if (vistos.has(k)) continue
    vistos.add(k)
    if (tipo === 'mes') cats.push({ chave: k, rotulo: rotMes(k), titulo: rotMes(k) })
    else if (tipo === 'semana') cats.push({ chave: k, rotulo: ddmm(k), titulo: `Semana de ${ddmm(k)} a ${ddmm(somaDias(k, 6))}` })
    else cats.push({ chave: k, rotulo: ddmm(k), titulo: new Date(k + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' }) })
  }
  return { tipo, cats, chave }
}

const variacao = (atual, antes) => (antes ? ((atual - antes) / Math.abs(antes)) * 100 : null)

function Numero({ titulo, valor, sub, delta, bomSubir = true }) {
  const cls = delta === null || delta === undefined || Math.abs(delta) < 0.5 ? '' : (delta > 0) === bomSubir ? 'pos' : 'neg'
  return (
    <div className="numero">
      <span>{titulo}</span>
      <b>{valor}</b>
      <small>
        {delta !== null && delta !== undefined && <span className={`delta ${cls}`}>{delta > 0 ? '▲' : delta < 0 ? '▼' : '•'} {pct(Math.abs(delta))} </span>}
        {sub}
      </small>
    </div>
  )
}

export default function Dashboard() {
  const [periodo, setPeriodo] = useState('30')
  const [f, setF] = useState(() => { const [de, ate] = PERIODOS[1][2](); return { de, ate, conta: '' } })
  const [visao, setVisao] = useState('fat')
  const base = useDados(() => carregarBase({ produtos: true }))
  const dias = diasEntre(f.de, f.ate)
  const ant = { de: somaDias(f.de, -dias), ate: somaDias(f.de, -1) }

  const { dados, erro, carregando } = useDados(async () => {
    const periodo = (q, de, ate) => q.gte('data', `${de}T00:00:00-03:00`).lte('data', `${ate}T23:59:59-03:00`)
    const daConta = (q) => (f.conta ? q.eq('conta_id', Number(f.conta)) : q)
    const dozeMeses = (() => { const d = new Date(hojeISO() + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 11, 1); return d.toISOString().slice(0, 10) })()
    const [itens, vendas, consumo, compras] = await Promise.all([
      buscarTudo(() => daConta(periodo(supabase.from('vw_vendas_itens')
        .select('item_id,venda_id,data,conta_id,produto_id,sku,produto_nome,quantidade,receita,taxa,frete,custos_venda,custo,lucro')
        .eq('status', 'concluida'), ant.de, f.ate)).order('item_id')),
      buscarTudo(() => daConta(periodo(supabase.from('vendas').select('id,conta_id,status,ads_pct,imposto_pct'), f.de, f.ate)).order('id')),
      supabase.from('vw_consumo_pecas').select('*').then(ok),
      buscarTudo(() => supabase.from('pedidos_compra')
        .select('id,data_pedido,status,cotacao,frete,imposto_importacao,icms,iof,outras_despesas,pedido_compra_itens(quantidade,custo_unitario)')
        .in('status', ['enviado', 'recebido']).gte('data_pedido', dozeMeses).order('id')),
    ])
    return { itens, vendas, consumo, compras, dozeMeses }
  }, [f.de, f.ate, f.conta])

  const r = useMemo(() => {
    if (!dados || !base.dados) return null
    const { contas, produtos } = base.dados
    const vendaInfo = new Map(dados.vendas.map((v) => [v.id, v]))
    const inicio = Date.parse(`${f.de}T00:00:00-03:00`)
    const atuais = [], anteriores = []
    for (const i of dados.itens) (Date.parse(i.data) >= inicio ? atuais : anteriores).push(i)

    // completa cada item com publicidade e imposto (o % fica gravado em cada venda)
    const its = atuais.map((i) => {
      const v = vendaInfo.get(i.venda_id) || {}
      const ads = n(i.receita) * n(v.ads_pct) / 100, imposto = n(i.receita) * n(v.imposto_pct) / 100
      const d = local(i.data)
      return { ...i, receita: n(i.receita), taxa: n(i.taxa), frete: n(i.frete), embalagem: n(i.custos_venda), custo: n(i.custo), lucro: n(i.lucro), quantidade: n(i.quantidade), ads, imposto, dia: d.toISOString().slice(0, 10), dow: d.getUTCDay(), hora: d.getUTCHours() }
    })
    const soma = (l, k) => l.reduce((s, x) => s + n(x[k]), 0)
    const tot = {
      receita: soma(its, 'receita'), lucro: soma(its, 'lucro'), custo: soma(its, 'custo'), taxa: soma(its, 'taxa'), frete: soma(its, 'frete'),
      ads: soma(its, 'ads'), imposto: soma(its, 'imposto'), embalagem: soma(its, 'embalagem'), un: soma(its, 'quantidade'), vendas: new Set(its.map((i) => i.venda_id)).size,
    }
    const totAnt = { receita: soma(anteriores, 'receita'), lucro: soma(anteriores, 'lucro'), un: soma(anteriores, 'quantidade'), vendas: new Set(anteriores.map((i) => i.venda_id)).size }

    // períodos do gráfico
    const P = montarPeriodos(f.de, f.ate)
    const porPeriodo = {}
    for (const i of its) {
      const k = P.chave(i.dia)
      const g = (porPeriodo[k] ||= { lucro: 0, receita: 0, contas: {} })
      g.lucro += i.lucro; g.receita += i.receita
      const c = (g.contas[i.conta_id] ||= { receita: 0, un: 0, ads: 0 })
      c.receita += i.receita; c.un += i.quantidade; c.ads += i.ads
    }

    // lojas
    const lojas = contas.filter((c) => !f.conta || c.id === Number(f.conta)).map((c) => {
      const l = its.filter((i) => i.conta_id === c.id)
      const vs = dados.vendas.filter((v) => v.conta_id === c.id)
      const perdidas = vs.filter((v) => v.status !== 'concluida').length
      const receita = soma(l, 'receita'), lucro = soma(l, 'lucro'), nV = new Set(l.map((i) => i.venda_id)).size
      return {
        id: c.id, nome: c.nome, cor: corConta(c.id), receita, lucro, vendas: nV, un: soma(l, 'quantidade'), ads: soma(l, 'ads'),
        custo: soma(l, 'custo'), tarifas: soma(l, 'taxa') + soma(l, 'frete'),
        margem: receita ? (lucro / receita) * 100 : 0, ticket: nV ? receita / nV : 0, perdidas: vs.length ? (perdidas / vs.length) * 100 : 0,
      }
    })
    const lojasComVenda = lojas.filter((l) => l.receita > 0 || l.vendas > 0)
    const series = lojas.map((l) => ({ id: l.id, nome: l.nome, cor: l.cor }))

    // produtos (pelo SKU vendido)
    const pm = {}
    for (const i of its) {
      const g = (pm[i.produto_id] ||= { id: i.produto_id, sku: i.sku, nome: `${i.sku} — ${i.produto_nome}`, un: 0, receita: 0, lucro: 0, custo: 0, vendas: new Set() })
      g.un += i.quantidade; g.receita += i.receita; g.lucro += i.lucro; g.custo += i.custo; g.vendas.add(i.venda_id)
    }
    const prods = Object.values(pm).map((g) => ({ ...g, nVendas: g.vendas.size, margem: g.receita ? (g.lucro / g.receita) * 100 : 0, custoUn: g.un ? g.custo / g.un : 0, semCusto: g.custo <= 0 }))
    const top = (campo, filtro = () => true, asc = false, k = 8) => [...prods].filter(filtro).sort((a, b) => (asc ? a[campo] - b[campo] : b[campo] - a[campo])).slice(0, k)

    // vendas com prejuízo
    const porVenda = {}
    for (const i of its) { const g = (porVenda[i.venda_id] ||= { lucro: 0, receita: 0 }); g.lucro += i.lucro; g.receita += i.receita }
    const prejuizo = Object.values(porVenda).filter((v) => v.lucro < 0)

    // quando vende (dia da semana × hora), contando vendas
    const calor = Array.from({ length: 7 }, () => Array(24).fill(0))
    const contadas = new Set()
    for (const i of its) { if (contadas.has(i.venda_id)) continue; contadas.add(i.venda_id); calor[i.dow][i.hora]++ }

    // estoque: dinheiro parado, cobertura e mínimo
    const pecas = produtos.filter((p) => p.tipo === 'peca' && p.ativo !== false)
    const consumo = new Map(dados.consumo.map((c) => [c.produto_id, c]))
    const parado = pecas.filter((p) => n(p.estoque_real) > 0).map((p) => ({ id: p.id, nome: `${p.sku} — ${p.nome}`, valor: n(p.estoque_real) * n(p.custo), sub: `${numero(p.estoque_real)} un × ${moeda(p.custo)}` }))
      .sort((a, b) => b.valor - a.valor)
    const cobertura = pecas.map((p) => {
      const porDia = n(consumo.get(p.id)?.saida_30) / 30
      return { p, porDia, dias: porDia > 0 ? Math.max(0, n(p.estoque_real)) / porDia : null }
    }).filter((x) => x.dias !== null && x.dias < 21).sort((a, b) => a.dias - b.dias)
    const abaixoMin = pecas.filter((p) => n(p.estoque_minimo) > 0 && n(p.estoque_real) < n(p.estoque_minimo))
    const caros = [...pecas].filter((p) => n(p.custo) > 0).sort((a, b) => n(b.custo) - n(a.custo)).slice(0, 8)

    // compras por mês (últimos 12 meses, todas as contas)
    const comprasMes = {}
    for (const pc of dados.compras) {
      const itens = (pc.pedido_compra_itens || []).reduce((s, x) => s + n(x.quantidade) * n(x.custo_unitario), 0)
      const extras = n(pc.frete) + n(pc.imposto_importacao) + n(pc.icms) + n(pc.iof) + n(pc.outras_despesas)
      const k = String(pc.data_pedido).slice(0, 7)
      comprasMes[k] = (comprasMes[k] || 0) + itens + extras
    }
    const mesesCompra = montarPeriodos(dados.dozeMeses, hojeISO()).cats

    return { tot, totAnt, P, porPeriodo, lojas, lojasComVenda, series, prods, top, prejuizo, calor, parado, cobertura, abaixoMin, caros, comprasMes, mesesCompra }
  }, [dados, base.dados, f.de, f.conta])

  const escolher = (id) => { const p = PERIODOS.find((x) => x[0] === id); setPeriodo(id); const [de, ate] = p[2](); setF({ ...f, de, ate }) }

  return (
    <Pagina titulo="Dashboard" subtitulo="Visão geral das lojas, produtos e custos. Lucro já desconta custo do produto, tarifas, frete, embalagem, publicidade e impostos.">
      <div className="filtros">
        <div className="segmentos" role="group" aria-label="Período">
          {PERIODOS.map(([id, nome]) => <button key={id} className={periodo === id ? 'ativo' : ''} onClick={() => escolher(id)}>{nome}</button>)}
        </div>
        <label>De <input type="date" value={f.de} max={f.ate} onChange={(e) => { setPeriodo(''); setF({ ...f, de: e.target.value }) }} /></label>
        <label>Até <input type="date" value={f.ate} min={f.de} onChange={(e) => { setPeriodo(''); setF({ ...f, ate: e.target.value }) }} /></label>
        <select value={f.conta} onChange={(e) => setF({ ...f, conta: e.target.value })}>
          <option value="">Todas as lojas</option>{base.dados?.contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </select>
      </div>
      <Aviso tipo="erro">{erro || base.erro}</Aviso>
      {!r && (carregando || base.carregando) && <Carregando />}
      {r && (
        <div className={carregando ? 'recarregando' : ''}>
          {!r.tot.vendas ? <Vazio>Nenhuma venda concluída no período.</Vazio> : <Conteudo r={r} f={f} dias={dias} visao={visao} setVisao={setVisao} />}
        </div>
      )}
    </Pagina>
  )
}

function Conteudo({ r, f, dias, visao, setVisao }) {
  const { tot, totAnt } = r
  const pctFat = (v) => pct(tot.receita ? (v / tot.receita) * 100 : 0)
  const dicaLucro = (c) => { const g = r.porPeriodo[c.chave]; return g ? <div className="dica-linha total"><b>{moeda(g.lucro)}</b><span>lucro ({pct(g.receita ? g.lucro / g.receita * 100 : 0)})</span></div> : null }

  const composicao = [
    ['custo', 'Custo dos produtos', tot.custo],
    ['taxa', 'Tarifas do marketplace', tot.taxa],
    ['frete', 'Frete pago por você', tot.frete],
    ['ads', 'Publicidade', tot.ads],
    ['emb', 'Embalagem e custo indireto', tot.embalagem],
    ['imp', 'Impostos', tot.imposto],
  ].filter(([, , v]) => v > 0.005)

  return (
    <>
      <div className="numeros numeros-dash">
        <Numero titulo="Faturamento" valor={moeda(tot.receita)} delta={variacao(tot.receita, totAnt.receita)} sub={`vs ${dias} dias anteriores`} />
        <Numero titulo="Lucro" valor={moeda(tot.lucro)} delta={variacao(tot.lucro, totAnt.lucro)} sub={`margem ${pct(tot.receita ? tot.lucro / tot.receita * 100 : 0)}`} />
        <Numero titulo="Vendas" valor={numero(tot.vendas)} delta={variacao(tot.vendas, totAnt.vendas)} sub={`ticket médio ${moeda(tot.vendas ? tot.receita / tot.vendas : 0)}`} />
        <Numero titulo="Unidades vendidas" valor={numero(tot.un)} delta={variacao(tot.un, totAnt.un)} sub={`${numero(tot.un / dias, 1)} por dia`} />
        <Numero titulo="Custo dos produtos" valor={moeda(tot.custo)} sub={`${pctFat(tot.custo)} do faturamento`} />
        <Numero titulo="Publicidade" valor={moeda(tot.ads)} sub={`${pctFat(tot.ads)} do faturamento`} />
        <Numero titulo="Tarifas + frete" valor={moeda(tot.taxa + tot.frete)} sub={`${pctFat(tot.taxa + tot.frete)} do faturamento`} />
      </div>

      <Cartao titulo={visao === 'fat' ? 'Faturamento por loja' : visao === 'un' ? 'Unidades vendidas por loja' : 'Lucro'}
        acoes={<Abas abas={[['fat', 'Faturamento'], ['lucro', 'Lucro'], ['un', 'Unidades']]} ativa={visao} onTrocar={setVisao} />}>
        <p className="dica">Por {r.P.tipo === 'dia' ? 'dia' : r.P.tipo === 'semana' ? 'semana (começando na segunda)' : 'mês'}. Passe o mouse (ou toque) numa coluna para ver os valores.</p>
        {visao === 'lucro' ? (
          <Colunas categorias={r.P.cats} series={[{ id: 'l', nome: 'Lucro', cor: 'var(--serie-6)' }]} formatar={moeda}
            valor={(k) => r.porPeriodo[k]?.lucro || 0} />
        ) : (
          <>
            {r.series.length > 1 && <Legenda itens={r.series} />}
            <Colunas categorias={r.P.cats} series={r.series} formatar={visao === 'un' ? (v) => `${numero(v)} un` : moeda}
              valor={(k, id) => r.porPeriodo[k]?.contas[id]?.[visao === 'un' ? 'un' : 'receita'] || 0}
              extraDica={visao === 'fat' ? dicaLucro : undefined} />
          </>
        )}
      </Cartao>

      <Cartao titulo="Comparativo das lojas">
        {!r.lojasComVenda.length ? <Vazio>Sem vendas.</Vazio> : (
          <div className="tabela-rolagem">
            <table className="tabela compacta">
              <thead><tr><th>Loja</th><th className="num">Vendas</th><th className="num">Faturamento</th><th className="num">Lucro</th><th className="num">Margem</th><th className="num">Ticket</th><th className="num">Publicidade</th><th className="num">Cancel./devol.</th></tr></thead>
              <tbody>
                {[...r.lojasComVenda].sort((a, b) => b.receita - a.receita).map((l) => (
                  <tr key={l.id}>
                    <td className="sem-quebra"><i className="marca-cor" style={{ background: l.cor }} />{l.nome}</td>
                    <td className="num">{numero(l.vendas)}</td>
                    <td className="num">{moeda(l.receita)}<div className="mini-barra"><div style={{ width: `${tot.receita ? l.receita / tot.receita * 100 : 0}%`, background: l.cor }} /></div></td>
                    <td className={`num ${l.lucro < 0 ? 'neg' : ''}`}><b>{moeda(l.lucro)}</b></td>
                    <td className={`num ${l.margem < 10 ? 'neg' : ''}`}>{pct(l.margem)}</td>
                    <td className="num">{moeda(l.ticket)}</td>
                    <td className="num">{moeda(l.ads)}<div className="dica">{pct(l.receita ? l.ads / l.receita * 100 : 0)}</div></td>
                    <td className={`num ${l.perdidas > 5 ? 'neg' : ''}`}>{pct(l.perdidas)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Cartao>

      <div className="grade-2">
        <Cartao titulo="Para onde vai o faturamento">
          <p className="dica">De cada {moeda(100)} vendidos no período{f.conta ? ' nesta loja' : ''}:</p>
          <BarrasH formatar={moeda} cor="var(--texto-2)"
            linhas={[...composicao.map(([id, nome, v]) => ({ id, nome: `${nome} · ${pctFat(v)}`, valor: v * 100 / tot.receita, dica: <><div className="dica-titulo">{nome}</div><b>{moeda(v)}</b> no período ({pctFat(v)})</> })),
              { id: 'lucro', nome: `Lucro · ${pctFat(tot.lucro)}`, valor: tot.lucro * 100 / tot.receita, cor: 'var(--ok)', dica: <><div className="dica-titulo">Lucro</div><b>{moeda(tot.lucro)}</b> no período</> }]} />
        </Cartao>
        <Cartao titulo="🚨 Pontos de atenção">
          <ul className="lista-alertas">
            <li className={r.prejuizo.length ? 'neg' : ''}>
              <b>{r.prejuizo.length}</b> venda(s) com prejuízo no período{r.prejuizo.length > 0 && <> (somando {moeda(r.prejuizo.reduce((s, v) => s + v.lucro, 0))}) — confira tarifa, frete e preço em Precificação</>}.
            </li>
            <li className={r.abaixoMin.length ? 'neg' : ''}>
              <b>{r.abaixoMin.length}</b> peça(s) abaixo do estoque mínimo{r.abaixoMin.length > 0 && <>: {r.abaixoMin.slice(0, 8).map((p) => p.sku).join(', ')}{r.abaixoMin.length > 8 ? '…' : ''}</>}.
            </li>
            <li className={r.cobertura.length ? 'neg' : ''}><b>{r.cobertura.length}</b> peça(s) acabam em menos de 3 semanas (confira em Reposição, que já conta o que está a caminho).</li>
            {r.lojasComVenda.filter((l) => l.perdidas > 5).map((l) => <li key={l.id} className="neg">{l.nome}: <b>{pct(l.perdidas)}</b> das vendas canceladas ou devolvidas.</li>)}
            {r.lojasComVenda.filter((l) => l.vendas >= 3 && l.margem < 15).map((l) => <li key={'m' + l.id} className="neg">{l.nome}: margem de só <b>{pct(l.margem)}</b>.</li>)}
          </ul>
        </Cartao>
      </div>

      <h2 className="subtitulo-secao">Produtos <small className="dica">(pelo SKU vendido; kits contam como o kit)</small></h2>
      <div className="grade-cartoes">
        <Cartao titulo="🏆 Mais vendidos">
          <BarrasH formatar={(v) => `${numero(v)} un`} linhas={r.top('un').map((p) => ({ id: p.id, nome: p.nome, valor: p.un, sub: `${moeda(p.receita)} em ${p.nVendas} venda(s)` }))} />
        </Cartao>
        <Cartao titulo="💰 Mais rentáveis (lucro total)">
          <BarrasH formatar={moeda} cor="var(--serie-6)" linhas={r.top('lucro', (p) => !p.semCusto).map((p) => ({ id: p.id, nome: p.nome, valor: p.lucro, sub: `margem ${pct(p.margem)} · ${moeda(p.un ? p.lucro / p.un : 0)} por unidade` }))} />
        </Cartao>
        <Cartao titulo="📈 Melhor margem (mín. 3 vendas)">
          <BarrasH formatar={pct} cor="var(--serie-6)" linhas={r.top('margem', (p) => !p.semCusto && p.nVendas >= 3).map((p) => ({ id: p.id, nome: p.nome, valor: p.margem, sub: `${numero(p.un)} un · lucro ${moeda(p.lucro)}` }))} />
        </Cartao>
        <Cartao titulo="🧾 Maior custo de produto vendido">
          <BarrasH formatar={moeda} cor="var(--serie-2)" linhas={r.top('custo').map((p) => ({ id: p.id, nome: p.nome, valor: p.custo, sub: `${numero(p.un)} un × ${moeda(p.custoUn)}` }))} />
        </Cartao>
        <Cartao titulo="🔻 Menor margem (atenção)">
          <BarrasH formatar={pct} cor="var(--neg)" linhas={r.top('margem', (p) => !p.semCusto, true).map((p) => ({ id: p.id, nome: p.nome, valor: p.margem, sub: `${numero(p.un)} un · lucro ${moeda(p.lucro)}` }))} />
        </Cartao>
        <Cartao titulo="💵 Maior faturamento">
          <BarrasH formatar={moeda} linhas={r.top('receita').map((p) => ({ id: p.id, nome: p.nome, valor: p.receita, sub: `${pct(tot.receita ? p.receita / tot.receita * 100 : 0)} do total` }))} />
        </Cartao>
      </div>
      {r.prods.some((p) => p.semCusto) && <Aviso tipo="aviso">Sem custo cadastrado (ficam fora dos rankings de lucro e margem): {r.prods.filter((p) => p.semCusto).map((p) => p.sku).join(', ')}.</Aviso>}

      <h2 className="subtitulo-secao">Publicidade e custos</h2>
      <div className="grade-2">
        <Cartao titulo="Publicidade por loja">
          <p className="dica">Estimada pelo % de publicidade gravado em cada venda (atualizado quando chega a fatura do Mercado Livre ou a cobrança da Amazon). Total: <b>{moeda(tot.ads)}</b> ({pctFat(tot.ads)} do faturamento).</p>
          {r.series.length > 1 && <Legenda itens={r.series} />}
          <Colunas categorias={r.P.cats} series={r.series} formatar={moeda} altura={200}
            valor={(k, id) => r.porPeriodo[k]?.contas[id]?.ads || 0} />
        </Cartao>
        <Cartao titulo="Compras de mercadoria por mês">
          <p className="dica">Pedidos de compra enviados ou recebidos nos últimos 12 meses (todas as lojas), com frete e impostos.</p>
          <Colunas categorias={r.mesesCompra} series={[{ id: 'c', nome: 'Compras', cor: 'var(--serie-2)' }]} formatar={moeda} altura={200}
            valor={(k) => r.comprasMes[k] || 0} vazio="Nenhuma compra registrada." />
        </Cartao>
      </div>
      <div className="grade-cartoes">
        <Cartao titulo={`📦 Dinheiro parado em estoque · ${moeda(r.parado.reduce((s, x) => s + x.valor, 0))}`}>
          <BarrasH formatar={moeda} cor="var(--serie-7)" linhas={r.parado.slice(0, 8)} vazio="Nenhuma peça em estoque." />
        </Cartao>
        <Cartao titulo="🏷️ Peças de maior custo unitário">
          <BarrasH formatar={moeda} cor="var(--serie-2)" linhas={r.caros.map((p) => ({ id: p.id, nome: `${p.sku} — ${p.nome}`, valor: n(p.custo), sub: `estoque ${numero(p.estoque_real)} un` }))} vazio="Nenhuma peça com custo." />
        </Cartao>
        <Cartao titulo="⏳ Vai acabar (menos de 21 dias)">
          {!r.cobertura.length ? <p className="dica">Nenhuma peça acaba nas próximas 3 semanas pelo ritmo dos últimos 30 dias. 🎉</p> : (
            <BarrasH formatar={(v) => `${numero(v, 0)} dias`} cor="var(--aviso)"
              linhas={r.cobertura.slice(0, 8).map(({ p, porDia, dias }) => ({ id: p.id, nome: `${p.sku} — ${p.nome}`, valor: dias, sub: `estoque ${numero(p.estoque_real)} · vende ${numero(porDia, 1)}/dia` }))} />
          )}
        </Cartao>
      </div>

      <h2 className="subtitulo-secao">Mais ideias</h2>
      <Cartao titulo="🕒 Quando você vende">
        <p className="dica">Vendas por dia da semana e hora (horário de Brasília). Bom para escolher quando ligar campanhas e promoções.</p>
        <MapaCalor contagem={r.calor} />
      </Cartao>
    </>
  )
}
