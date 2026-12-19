import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { Aviso, Carregando, Mensagens, Num, Pagina, Pilulas, Selo, useAcao, useDados, Vazio } from '../components/ui'
import { ok } from '../lib/erros'
import { carregarBase } from '../lib/base'
import { baixar, gerarCSV } from '../lib/planilha'
import { dataBR, hojeISO, moeda, numero } from '../lib/formato'

export default function Reposicao() {
  const nav = useNavigate()
  const { dados, erro, carregando } = useDados(async () => {
    const base = await carregarBase({ config: true })
    const [consumo, caminho, fornecedores] = await Promise.all([
      supabase.from('vw_consumo_pecas').select('*').then(ok),
      supabase.from('vw_a_caminho').select('*').then(ok),
      supabase.from('fornecedores').select('*').then(ok),
    ])
    return { ...base, consumo, caminho, fornecedores }
  })
  const [dias, setDias] = useState(null)
  const [marcados, setMarcados] = useState({})
  const [qtds, setQtds] = useState({})
  const [mostrar, setMostrar] = useState('comprar')
  const acao = useAcao()

  const linhas = useMemo(() => {
    if (!dados) return []
    const cfg = dados.config
    const janela = dias || cfg.dias_media_vendas || 30
    const consumoPor = new Map(dados.consumo.map((x) => [x.produto_id, x]))
    const caminhoPor = new Map(dados.caminho.map((x) => [x.produto_id, x]))
    const fornPor = new Map(dados.fornecedores.map((f) => [f.id, f]))
    return dados.produtos.filter((p) => p.tipo === 'peca' && p.ativo).map((p) => {
      const c = consumoPor.get(p.id) || {}
      const saida = Number(c[`saida_${janela}`] || 0)
      const media = saida / janela
      const caminho = caminhoPor.get(p.id)
      const aCaminho = Number(caminho?.quantidade || 0)
      const forn = fornPor.get(p.fornecedor_id)
      const prazo = p.prazo_entrega_dias ?? forn?.prazo_entrega_dias ?? 30
      const estoque = Math.max(0, Number(p.estoque_real))
      const cobertura = media > 0 ? estoque / media : null
      const pontoPedido = Math.ceil(media * (prazo + cfg.dias_seguranca))
      const alvo = Math.max(Math.ceil(media * (prazo + cfg.dias_seguranca + cfg.dias_cobertura_alvo)), Number(p.estoque_minimo))
      const sugerido = Math.max(0, alvo - estoque - aCaminho)
      const comprar = estoque + aCaminho <= Math.max(pontoPedido, Number(p.estoque_minimo)) && sugerido > 0
      return { p, media, saida, aCaminho, chegada: caminho?.proxima_chegada, prazo, estoque, cobertura, pontoPedido, sugerido, comprar, forn }
    }).sort((a, b) => (b.comprar - a.comprar) || ((a.cobertura ?? 1e9) - (b.cobertura ?? 1e9)))
  }, [dados, dias])

  if (carregando) return <Pagina titulo="Reposição"><Carregando /></Pagina>
  if (erro) return <Pagina titulo="Reposição"><Aviso tipo="erro">{erro}</Aviso></Pagina>

  const janela = dias || dados.config.dias_media_vendas
  const selecionados = linhas.filter((l) => marcados[l.p.id] ?? l.comprar)
  const qtd = (l) => qtds[l.p.id] ?? l.sugerido
  const visiveis = mostrar === 'comprar' ? linhas.filter((l) => l.comprar || marcados[l.p.id]) : mostrar === 'marcados' ? selecionados : linhas
  const semFornecedor = selecionados.filter((l) => !l.p.fornecedor_id && qtd(l) > 0)

  async function criarPedidos() {
    await acao.executar(async () => {
      const porFornecedor = {}
      for (const l of selecionados) {
        if (!qtd(l)) continue
        // sem fornecedor no produto: usa o AliExpress (o pedido fica como rascunho para revisar)
        const f = l.p.fornecedor_id || dados.fornecedores.find((x) => x.tipo === 'aliexpress')?.id
        if (!f) throw new Error(`Defina o fornecedor de ${l.p.sku} no cadastro do produto antes.`)
        ;(porFornecedor[f] ||= []).push({ produto_id: l.p.id, quantidade: qtd(l), custo_unitario: Number(l.p.custo_medio) || 0 })
      }
      const ids = []
      for (const [fornecedor_id, itens] of Object.entries(porFornecedor)) {
        ids.push(ok(await supabase.rpc('criar_pedido_compra', { p: { fornecedor_id: Number(fornecedor_id), status: 'rascunho', itens, observacao: 'Gerado pela lista de reposição' } })))
      }
      if (!ids.length) throw new Error('Nenhum item com quantidade para comprar.')
      return ids
    }, (ids) => `${ids.length} pedido(s) de compra criado(s) como rascunho: #${ids.join(', #')}. Abra “Pedidos de compra” para revisar.`)
  }

  function exportar() {
    baixar(gerarCSV(['SKU', 'Peça', 'Fornecedor', 'Estoque', 'A caminho', 'Venda média/dia', 'Cobertura (dias)', 'Comprar'],
      selecionados.map((l) => [l.p.sku, l.p.nome, l.forn?.nome || '', l.estoque, l.aCaminho, l.media.toFixed(2).replace('.', ','),
        l.cobertura === null ? '' : Math.floor(l.cobertura), qtd(l)])), `lista-de-compra-${hojeISO()}.csv`)
  }

  return (
    <Pagina titulo="Reposição de estoque"
      subtitulo={`Ponto de pedido = venda média/dia × (prazo do fornecedor + ${dados.config.dias_seguranca} dias de segurança). Sugestão cobre mais ${dados.config.dias_cobertura_alvo} dias. Ajuste em Configurações.`}
      acoes={<>
        <select value={janela} onChange={(e) => setDias(Number(e.target.value))}>
          <option value={30}>Média dos últimos 30 dias</option><option value={60}>Últimos 60 dias</option><option value={90}>Últimos 90 dias</option>
        </select>
        <button className="botao" onClick={exportar}>Baixar lista (.csv)</button>
        <button className="botao primario" onClick={criarPedidos} disabled={acao.ocupado || !selecionados.length}>Criar pedidos de compra</button>
      </>}>
      <Mensagens acao={acao} />
      {acao.msg && <button className="botao" onClick={() => nav('/compras')}>Ir para Pedidos de compra</button>}
      <div className="filtros">
        <Pilulas rotulo="Mostrar" valor={mostrar} onChange={setMostrar}
          opcoes={[['comprar', `Para comprar (${linhas.filter((l) => l.comprar).length})`], ['marcados', `Marcadas (${selecionados.length})`], ['todas', `Todas (${linhas.length})`]]} />
        <button className="botao" onClick={() => setMarcados({})} title="Volta a marcar só as recomendadas">Só recomendadas</button>
        <button className="botao" onClick={() => setMarcados(Object.fromEntries(linhas.map((l) => [l.p.id, false])))}>Desmarcar todas</button>
        {Object.keys(qtds).length > 0 && <button className="botao" onClick={() => setQtds({})}>Restaurar quantidades sugeridas</button>}
      </div>
      <p className="resumo-compra"><b>{selecionados.length}</b> peça{selecionados.length === 1 ? '' : 's'} marcada{selecionados.length === 1 ? '' : 's'} · <b>{numero(selecionados.reduce((s, l) => s + qtd(l), 0))}</b> unidades · ~<b>{moeda(selecionados.reduce((s, l) => s + qtd(l) * Number(l.p.custo_medio || 0), 0))}</b> pelo custo médio</p>
      {semFornecedor.length > 0 && <Aviso tipo="aviso">{semFornecedor.length} peça(s) sem fornecedor no cadastro ({semFornecedor.map((l) => l.p.sku).join(', ')}): vão para o pedido do AliExpress.</Aviso>}
      {!visiveis.length ? <Vazio>{mostrar === 'comprar' ? 'Nada para comprar agora. 👍' : 'Nenhuma peça nesta lista.'}</Vazio> : (
        <div className="tabela-rolagem">
          <table className="tabela">
            <thead><tr><th /><th>SKU</th><th>Peça</th><th className="num">Estoque</th><th className="num">A caminho</th><th className="num">Vendas/dia</th><th className="num">Cobertura</th><th className="num">Prazo</th><th className="num">Ponto de pedido</th><th>Situação</th><th className="num">Comprar</th></tr></thead>
            <tbody>
              {visiveis.map((l) => (
                <tr key={l.p.id}>
                  <td><input type="checkbox" checked={marcados[l.p.id] ?? l.comprar} onChange={(e) => setMarcados({ ...marcados, [l.p.id]: e.target.checked })} /></td>
                  <td><b>{l.p.sku}</b></td><td>{l.p.nome}<div className="dica">{l.forn?.nome || 'sem fornecedor'}</div></td>
                  <td className="num">{numero(l.estoque)}</td>
                  <td className="num">{l.aCaminho ? <>{numero(l.aCaminho)}<div className="dica">{l.chegada ? dataBR(l.chegada + 'T12:00') : 'sem previsão'}</div></> : '—'}</td>
                  <td className="num">{numero(l.media, 2)}<div className="dica">{numero(l.saida)} em {janela}d</div></td>
                  <td className={`num ${l.cobertura !== null && l.cobertura < l.prazo ? 'neg' : ''}`}>{l.cobertura === null ? 'sem vendas' : `${Math.floor(l.cobertura)} dias`}</td>
                  <td className="num">{l.prazo}d</td>
                  <td className="num">{numero(l.pontoPedido)}</td>
                  <td>{l.comprar ? <Selo tipo="neg">comprar</Selo> : l.media === 0 && l.estoque > 0 ? <Selo>parado</Selo> : <Selo tipo="ok">ok</Selo>}</td>
                  <td className="num"><Num casas={0} className="mini num" value={qtd(l)} onChange={(v) => setQtds({ ...qtds, [l.p.id]: Math.max(0, Math.round(v || 0)) })} aria-label={`Comprar ${l.p.sku}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="dica">Valor estimado da compra marcada: <b>{moeda(selecionados.reduce((s, l) => s + qtd(l) * Number(l.p.custo_medio || 0), 0))}</b> (pelo custo médio atual).</p>
    </Pagina>
  )
}
