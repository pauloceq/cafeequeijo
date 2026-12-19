import { useMemo, useState } from 'react'
import { supabase } from '../supabase'
import { Aviso, Carregando, Cartao, Pagina, useDados, Vazio } from '../components/ui'
import { buscarTudo, carregarBase } from '../lib/base'
import { hojeISO, moeda, pct } from '../lib/formato'

// Comparador de preços: o mesmo produto vendido em lojas diferentes (ou a preços diferentes na mesma loja),
// com cada despesa separada por unidade vendida. Usa as vendas reais do período.

const diasAtras = (n) => { const d = new Date(hojeISO() + 'T12:00'); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10) }
const int = (v) => Math.round(Number(v) || 0).toLocaleString('pt-BR')

// partes do preço, na ordem em que aparecem na barra
const PARTES = [
  ['custo', 'Custo do produto', '#8a6d5a'],
  ['taxa', 'Tarifa da loja', '#d97706'],
  ['frete', 'Frete', '#2563eb'],
  ['ads', 'Publicidade e impostos', '#7c3aed'],
  ['emb', 'Embalagem e indiretos', '#64748b'],
  ['lucro', 'Lucro', '#16a34a'],
]

export default function ComparadorPrecos() {
  const [f, setF] = useState({ de: diasAtras(89), ate: hojeISO(), produto: '', por: 'loja' })
  const base = useDados(() => carregarBase({ produtos: true }))
  const { dados, erro, carregando } = useDados(() => buscarTudo(() =>
    supabase.from('vw_vendas_itens')
      .select('venda_id,produto_id,sku,produto_nome,conta_id,conta_nome,quantidade,preco_unitario,receita,taxa,frete,custos_venda,ads_impostos,custo,lucro')
      .eq('status', 'concluida').gte('data', `${f.de}T00:00:00-03:00`).lte('data', `${f.ate}T23:59:59-03:00`)
  ), [f.de, f.ate])

  const r = useMemo(() => {
    if (!dados || !base.dados) return null
    const contas = Object.fromEntries(base.dados.contas.map((c) => [c.id, c]))
    const porProduto = {}
    for (const v of dados) {
      const p = (porProduto[v.produto_id] ||= { id: v.produto_id, sku: v.sku, nome: v.produto_nome, qtd: 0, grupos: {} })
      const preco = Math.round(Number(v.preco_unitario) * 100) / 100
      const chave = f.por === 'preco' ? `${v.conta_id}|${preco}` : `${v.conta_id}`
      const g = (p.grupos[chave] ||= { chave, conta: contas[v.conta_id] || { nome: v.conta_nome }, preco: f.por === 'preco' ? preco : null,
        qtd: 0, vendas: 0, idsVendas: new Set(), receita: 0, taxa: 0, frete: 0, custo: 0, ads: 0, emb: 0, lucro: 0 })
      const q = Number(v.quantidade)
      p.qtd += q; g.qtd += q; g.idsVendas.add(v.venda_id); g.vendas = g.idsVendas.size  // pedidos distintos, não itens
      g.receita += Number(v.receita); g.taxa += Number(v.taxa); g.frete += Number(v.frete); g.custo += Number(v.custo)
      g.ads += Number(v.ads_impostos); g.emb += Number(v.custos_venda); g.lucro += Number(v.lucro)
    }
    const produtos = Object.values(porProduto).map((p) => {
      const grupos = Object.values(p.grupos).map((g) => {
        const un = (k) => g.qtd ? g[k] / g.qtd : 0
        return { ...g, un: { preco: un('receita'), taxa: un('taxa'), frete: un('frete'), custo: un('custo'), ads: un('ads'), emb: un('emb'), lucro: un('lucro') },
          margem: g.receita ? g.lucro / g.receita * 100 : 0 }
      }).sort((a, b) => b.un.lucro - a.un.lucro)
      const melhor = grupos[0], pior = grupos[grupos.length - 1]
      return { ...p, grupos, melhor, pior, diferenca: grupos.length > 1 ? melhor.un.lucro - pior.un.lucro : 0 }
    }).sort((a, b) => b.qtd - a.qtd)
    return { produtos }
  }, [dados, base.dados, f.por])

  const [buscaProd, setBuscaProd] = useState('')
  const produtosFiltrados = r ? r.produtos.filter((p) => !buscaProd || `${p.sku} ${p.nome}`.toLowerCase().includes(buscaProd.toLowerCase())) : []
  const selecionado = r && (r.produtos.find((p) => String(p.id) === f.produto) || produtosFiltrados[0] || r.produtos[0])

  return (
    <Pagina titulo="Comparador de preços" subtitulo="O mesmo produto em cada loja (ou a cada preço na mesma loja), com tudo o que sai de cada venda separado: custo do produto, tarifa, frete, publicidade, embalagem e o lucro que sobra. Valores médios por unidade, a partir das vendas reais do período.">
      <div className="filtros">
        <label>De <input type="date" value={f.de} onChange={(e) => setF({ ...f, de: e.target.value })} /></label>
        <label>Até <input type="date" value={f.ate} onChange={(e) => setF({ ...f, ate: e.target.value })} /></label>
        {[['30 dias', 29], ['90 dias', 89], ['6 meses', 182], ['12 meses', 364]].map(([t, n]) => (
          <button key={t} className="botao" onClick={() => setF({ ...f, de: diasAtras(n), ate: hojeISO() })}>{t}</button>
        ))}
        <select value={f.por} onChange={(e) => setF({ ...f, por: e.target.value })} aria-label="Comparar">
          <option value="loja">Comparar por loja</option>
          <option value="preco">Por loja e por preço (anúncios/preços diferentes)</option>
        </select>
      </div>
      {(carregando || base.carregando) && <Carregando />}
      <Aviso tipo="erro">{erro || base.erro}</Aviso>
      {r && (!r.produtos.length ? <Vazio>Nenhuma venda no período.</Vazio> : (
        <>
          <div className="filtros">
            <input type="search" placeholder="🔎 Filtrar produto ou SKU" value={buscaProd} onChange={(e) => { setBuscaProd(e.target.value); setF({ ...f, produto: '' }) }} aria-label="Filtrar produto" />
            <select className="largo" value={selecionado?.id || ''} onChange={(e) => setF({ ...f, produto: e.target.value })} aria-label="Produto">
              {produtosFiltrados.map((p) => <option key={p.id} value={p.id}>{p.nome} — {p.sku} ({int(p.qtd)} vendidas)</option>)}
            </select>
          </div>
          {selecionado && <Produto p={selecionado} porPreco={f.por === 'preco'} />}
          <Resumo produtos={r.produtos} onEscolher={(id) => { setF({ ...f, produto: String(id) }); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
        </>
      ))}
    </Pagina>
  )
}

function Produto({ p, porPreco }) {
  const maxPreco = Math.max(...p.grupos.map((g) => g.un.preco), 1)
  return (
    <Cartao titulo={`${p.nome}`} acoes={<span className="dica">{p.sku} · {int(p.qtd)} vendidas no período</span>}>
      <div className="legenda-partes">
        {PARTES.map(([k, nome, cor]) => <span key={k}><i style={{ background: cor }} />{nome}</span>)}
      </div>
      <div className="comparador">
        {p.grupos.map((g, i) => (
          <div key={g.chave} className={`comp-cartao ${i === 0 && p.grupos.length > 1 ? 'melhor' : ''}`}>
            <div className="comp-topo">
              <span><span className="bolinha" style={{ background: g.conta.cor }} /><b>{g.conta.nome}</b>{porPreco && <span className="dica"> a {moeda(g.preco)}</span>}</span>
              {i === 0 && p.grupos.length > 1 && <span className="selo selo-ok">mais lucro por unidade</span>}
            </div>
            <div className="dica">{int(g.qtd)} unidade(s) em {g.vendas} venda(s){g.vendas < 3 ? ' · poucas vendas, compare com cuidado' : ''}</div>
            <BarraPartes un={g.un} max={maxPreco} />
            <table className="comp-tabela">
              <tbody>
                <tr><td>Preço médio de venda</td><td className="num"><b>{moeda(g.un.preco)}</b></td><td className="num dica">100%</td></tr>
                {PARTES.filter(([k]) => k !== 'lucro').map(([k, nome, cor]) => (
                  <tr key={k}><td><i className="ponto" style={{ background: cor }} />{nome}</td>
                    <td className="num neg">− {moeda(g.un[k])}</td>
                    <td className="num dica">{pct(g.un.preco ? g.un[k] / g.un.preco * 100 : 0)}</td></tr>
                ))}
                <tr className="comp-lucro"><td><i className="ponto" style={{ background: '#16a34a' }} />Lucro por unidade</td>
                  <td className={`num ${g.un.lucro < 0 ? 'neg' : 'pos'}`}><b>{moeda(g.un.lucro)}</b></td>
                  <td className="num"><b>{pct(g.margem)}</b></td></tr>
                <tr><td>Lucro total no período</td><td className={`num ${g.lucro < 0 ? 'neg' : ''}`}>{moeda(g.lucro)}</td><td /></tr>
              </tbody>
            </table>
          </div>
        ))}
      </div>
      {p.grupos.length > 1 && (
        <p className="dica">
          Vendendo em <b>{p.melhor.conta.nome}{porPreco ? ` a ${moeda(p.melhor.preco)}` : ''}</b> sobram {moeda(p.melhor.un.lucro)} por unidade;
          em <b>{p.pior.conta.nome}{porPreco ? ` a ${moeda(p.pior.preco)}` : ''}</b>, {moeda(p.pior.un.lucro)} — diferença de {moeda(p.diferenca)} por unidade.
        </p>
      )}
    </Cartao>
  )
}

function BarraPartes({ un, max }) {
  const total = Math.max(un.preco, 0.01)
  const larg = (un.preco / max) * 100
  return (
    <div className="barra-partes" style={{ width: `${Math.max(larg, 8)}%` }} title="Como o preço se divide">
      {PARTES.map(([k, nome, cor]) => {
        const v = Math.max(un[k], 0)
        const w = (v / total) * 100
        return w > 0 ? <div key={k} style={{ width: `${w}%`, background: cor }} title={`${nome}: ${moeda(un[k])}`} /> : null
      })}
    </div>
  )
}

function Resumo({ produtos, onEscolher }) {
  const lista = produtos.filter((p) => p.grupos.length > 1).sort((a, b) => b.diferenca * b.qtd - a.diferenca * a.qtd)
  return (
    <Cartao titulo="Todos os produtos: onde cada um rende mais">
      <p className="dica">Produtos vendidos em mais de uma loja (ou preço), ordenados pelo quanto você ganharia a mais vendendo sempre na melhor opção. Clique para comparar.</p>
      {!lista.length ? <Vazio>Nenhum produto foi vendido em mais de uma loja no período.</Vazio> : (
        <div className="tabela-rolagem">
          <table className="tabela compacta">
            <thead><tr><th>Produto</th><th className="num">Vendidas</th><th>Melhor</th><th className="num">Lucro/un</th><th>Pior</th><th className="num">Lucro/un</th><th className="num">Diferença</th></tr></thead>
            <tbody>
              {lista.map((p) => (
                <tr key={p.id} className="clicavel" onClick={() => onEscolher(p.id)}>
                  <td className="col-produto"><span className="nome-produto" title={p.nome}>{p.nome}</span><div className="dica">{p.sku}</div></td>
                  <td className="num">{int(p.qtd)}</td>
                  <td className="sem-quebra">{p.melhor.conta.nome}{p.melhor.preco != null && <div className="dica">{moeda(p.melhor.preco)}</div>}</td>
                  <td className="num pos">{moeda(p.melhor.un.lucro)}</td>
                  <td className="sem-quebra">{p.pior.conta.nome}{p.pior.preco != null && <div className="dica">{moeda(p.pior.preco)}</div>}</td>
                  <td className={`num ${p.pior.un.lucro < 0 ? 'neg' : ''}`}>{moeda(p.pior.un.lucro)}</td>
                  <td className="num"><b>{moeda(p.diferenca)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Cartao>
  )
}
