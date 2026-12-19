import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../supabase'
import { useAuth } from '../auth'
import { Aviso, BotaoAtualizar, Campo, Carregando, Mensagens, Modal, Num, Pagina, Pilulas, Selo, useAcao, useDados, Vazio } from '../components/ui'
import { ok } from '../lib/erros'
import { buscarTudo, carregarBase } from '../lib/base'
import { agoraBrasilia, brasiliaParaISO, dataHoraBR, hojeISO, moeda, numero, somarDias } from '../lib/formato'

const STATUS = { concluida: ['ok', 'concluída'], cancelada: ['neutro', 'cancelada'], devolvida: ['aviso', 'devolvida'] }
const statusDe = (s) => STATUS[s] || ['neutro', s || '—']
const ORIGEM = { api: 'API', importacao: 'importada', historico: 'histórico', manual: 'manual' }

// atalhos de período (de, até)
function intervalo(k) {
  const h = hojeISO()
  if (k === 'hoje') return [h, h]
  if (k === 'd7') return [somarDias(h, -6), h]
  if (k === 'd30') return [somarDias(h, -29), h]
  if (k === 'mes') return [h.slice(0, 8) + '01', h]
  if (k === 'mesPassado') { const ini = somarDias(h.slice(0, 8) + '01', -1).slice(0, 8) + '01'; return [ini, somarDias(h.slice(0, 8) + '01', -1)] }
  return null
}
const ATALHOS = [['hoje', 'Hoje'], ['d7', '7 dias'], ['mes', 'Este mês'], ['mesPassado', 'Mês passado'], ['d30', '30 dias']]

export default function Vendas() {
  const { ehDono } = useAuth()
  const [params] = useSearchParams()
  const [filtro, setFiltro] = useState({ de: params.get('busca') ? somarDias(hojeISO(), -180) : hojeISO().slice(0, 8) + '01', ate: hojeISO(), conta: params.get('conta') || '', status: '' })
  const [busca, setBusca] = useState(params.get('busca') || '')
  const [nova, setNova] = useState(false)
  const [cancelando, setCancelando] = useState(null)
  const [editando, setEditando] = useState(null)
  const atalho = ATALHOS.find(([k]) => { const i = intervalo(k); return i && i[0] === filtro.de && i[1] === filtro.ate })?.[0] || ''
  const base = useDados(() => carregarBase({ locais: true }))
  const { dados: todasVendas, erro, carregando, atualizando, atualizadoEm, recarregar } = useDados(async () => buscarTudo(() => {
    let q = supabase.from('vw_vendas').select('*')
      .gte('data', `${filtro.de}T00:00:00-03:00`).lte('data', `${filtro.ate}T23:59:59-03:00`)
      .order('data', { ascending: false }).order('id', { ascending: false })
    if (filtro.conta) q = q.eq('conta_id', Number(filtro.conta))
    if (filtro.status) q = q.eq('status', filtro.status)
    return q
  }), [filtro])

  // busca por nº do pedido, produto/SKU ou comprador (na hora, sem ir ao servidor)
  const vendas = useMemo(() => {
    const t = busca.trim().toLowerCase()
    if (!todasVendas || !t) return todasVendas
    return todasVendas.filter((v) => `${v.codigo_externo || ''} #${v.id} ${v.itens_resumo || ''} ${v.comprador || ''}`.toLowerCase().includes(t))
  }, [todasVendas, busca])

  const tot = (vendas || []).filter((v) => v.status === 'concluida').reduce((t, v) => ({
    n: t.n + 1, receita: t.receita + Number(v.receita), taxa: t.taxa + Number(v.taxa_marketplace), frete: t.frete + Number(v.frete), lucro: t.lucro + Number(v.lucro),
  }), { n: 0, receita: 0, taxa: 0, frete: 0, lucro: 0 })

  return (
    <Pagina titulo="Vendas" acoes={<>
      <BotaoAtualizar recarregar={recarregar} atualizando={atualizando} atualizadoEm={atualizadoEm} />
      <Link to="/importar-vendas" className="botao">📥 Importar</Link>
      <button className="botao primario" onClick={() => setNova(true)}>+ Lançar venda</button>
    </>}>
      <Pilulas rotulo="Período" opcoes={ATALHOS} valor={atalho} onChange={(k) => { const [de, ate] = intervalo(k); setFiltro({ ...filtro, de, ate }) }} />
      <div className="filtros">
        <input type="search" placeholder="🔎 Pedido, produto, SKU ou comprador" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ flex: '1 1 220px' }} aria-label="Buscar venda" />
        <label>De <input type="date" value={filtro.de} onChange={(e) => setFiltro({ ...filtro, de: e.target.value })} /></label>
        <label>Até <input type="date" value={filtro.ate} onChange={(e) => setFiltro({ ...filtro, ate: e.target.value })} /></label>
        <select value={filtro.conta} onChange={(e) => setFiltro({ ...filtro, conta: e.target.value })}>
          <option value="">Todas as contas</option>
          {base.dados?.contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </select>
        <select value={filtro.status} onChange={(e) => setFiltro({ ...filtro, status: e.target.value })}>
          <option value="">Todos os status</option><option value="concluida">Concluídas</option><option value="cancelada">Canceladas</option><option value="devolvida">Devolvidas</option>
        </select>
      </div>
      <div className="numeros">
        <div className="numero"><span>Vendas</span><b>{tot.n}</b></div>
        <div className="numero"><span>Faturamento</span><b>{moeda(tot.receita)}</b></div>
        {ehDono && <div className="numero"><span>Tarifas + frete</span><b>{moeda(tot.taxa + tot.frete)}</b></div>}
        {ehDono && <div className="numero"><span>Lucro</span><b className={tot.lucro < 0 ? 'neg' : ''}>{moeda(tot.lucro)}</b></div>}
      </div>
      {carregando && <Carregando />}
      <Aviso tipo="erro">{erro}</Aviso>
      {vendas && (vendas.length === 0 ? <Vazio>{busca ? 'Nenhuma venda encontrada com essa busca.' : 'Nenhuma venda no período.'}</Vazio> : (<>
        {/* celular: cartões */}
        <div className="lista-vendas">
          {vendas.map((v) => (
            <div key={v.id} className={`venda-cartao ${v.status !== 'concluida' ? 'inativo' : ''}`}>
              <div className="venda-topo">
                <span><b>{v.conta_nome}</b> · {dataHoraBR(v.data)}</span>
                <Selo tipo={statusDe(v.status)[0]}>{statusDe(v.status)[1]}</Selo>
              </div>
              <div className="venda-itens">{v.itens_resumo}</div>
              <div className="venda-valores">
                <span>{moeda(v.receita)}</span>
                {ehDono && <span className="sub">− {moeda(Number(v.taxa_marketplace) + Number(v.frete))} tarifas/frete</span>}
                {ehDono && <span className={v.lucro < 0 ? 'neg' : 'pos'}>lucro {moeda(v.lucro)}</span>}
              </div>
              <div className="venda-rodape">
                <small className="dica">{v.codigo_externo || `#${v.id}`} · {ORIGEM[v.origem] || v.origem}</small>
                {ehDono && <AcoesVenda v={v} onEditar={setEditando} onCancelar={setCancelando} />}
              </div>
            </div>
          ))}
        </div>
        <div className="tabela-rolagem tabela-vendas">
          <table className="tabela">
            <thead><tr><th>Data</th><th>Conta</th><th>Pedido</th><th>Itens</th><th className="num">Receita</th>{ehDono && <><th className="num">Tarifas</th><th className="num">Frete</th><th className="num">Lucro</th></>}<th>Status</th><th /></tr></thead>
            <tbody>
              {vendas.map((v) => (
                <tr key={v.id} className={v.status !== 'concluida' ? 'inativo' : ''}>
                  <td>{dataHoraBR(v.data)}</td><td>{v.conta_nome}</td>
                  <td>{v.codigo_externo || `#${v.id}`}<div className="dica">{ORIGEM[v.origem] || v.origem}{v.envio?.rastreio ? ` · rastreio ${v.envio.rastreio}` : ''}</div></td>
                  <td>{v.itens_resumo}</td>
                  <td className="num">{moeda(v.receita)}</td>
                  {ehDono && <>
                    <td className="num">{moeda(v.taxa_marketplace)}</td><td className="num">{moeda(v.frete)}</td>
                    <td className={`num ${v.lucro < 0 ? 'neg' : ''}`}>{moeda(v.lucro)}</td>
                  </>}
                  <td><Selo tipo={statusDe(v.status)[0]}>{statusDe(v.status)[1]}</Selo></td>
                  <td className="nowrap">{ehDono && <AcoesVenda v={v} onEditar={setEditando} onCancelar={setCancelando} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>))}
      {nova && base.dados && <NovaVenda base={base.dados} onFechar={() => setNova(false)} onSalvo={() => { setNova(false); recarregar() }} />}
      {editando && <EditarVenda venda={editando} onFechar={() => setEditando(null)} onSalvo={() => { setEditando(null); recarregar() }} />}
      {cancelando && <Cancelar venda={cancelando} onFechar={() => setCancelando(null)} onSalvo={() => { setCancelando(null); recarregar() }} />}
    </Pagina>
  )
}

function AcoesVenda({ v, onEditar, onCancelar }) {
  return (
    <span className="acoes-linha">
      <button className="link" onClick={() => onEditar(v)}>editar</button>
      {v.status === 'concluida' && <button className="link" onClick={() => onCancelar(v)}>cancelar/devolver</button>}
      <Link className="link" to={`/ocorrencias?nova=1&conta=${v.conta_id}&pedido=${encodeURIComponent(v.codigo_externo || '')}&produto=${encodeURIComponent(v.itens_resumo || '')}&valor=${v.receita}`}>ocorrência</Link>
    </span>
  )
}

/** Corrige dados da venda que não mexem no estoque (tarifas, frete, nº do pedido, data, observação). */
function EditarVenda({ venda, onFechar, onSalvo }) {
  const local = (iso) => new Date(new Date(iso).getTime() - 3 * 3600e3).toISOString().slice(0, 16)
  const [v, setV] = useState({ data: local(venda.data), codigo_externo: venda.codigo_externo || '', comprador: venda.comprador || '', taxa_marketplace: venda.taxa_marketplace, frete: venda.frete, observacao: venda.observacao || '' })
  const acao = useAcao()
  return (
    <Modal titulo={`Editar venda ${venda.codigo_externo || '#' + venda.id}`} onFechar={onFechar}>
      <div className="form">
        <p className="dica">{venda.conta_nome} · {venda.itens_resumo} — {moeda(venda.receita)}. Para trocar produtos ou quantidades, cancele esta venda e lance de novo.</p>
        <div className="linha">
          <Campo rotulo="Data e hora"><input type="datetime-local" value={v.data} onChange={(e) => setV({ ...v, data: e.target.value })} /></Campo>
          <Campo rotulo="Nº do pedido"><input value={v.codigo_externo} onChange={(e) => setV({ ...v, codigo_externo: e.target.value })} /></Campo>
        </div>
        <div className="linha">
          <Campo rotulo="Tarifas do marketplace (R$)"><Num value={v.taxa_marketplace} onChange={(x) => setV({ ...v, taxa_marketplace: x })} /></Campo>
          <Campo rotulo="Frete pago por você (R$)"><Num value={v.frete} onChange={(x) => setV({ ...v, frete: x })} /></Campo>
        </div>
        <Campo rotulo="Comprador"><input value={v.comprador} onChange={(e) => setV({ ...v, comprador: e.target.value })} /></Campo>
        <Campo rotulo="Observação"><input value={v.observacao} onChange={(e) => setV({ ...v, observacao: e.target.value })} /></Campo>
        <Mensagens acao={acao} />
        <div className="acoes-form"><span style={{ flex: 1 }} /><button className="botao" onClick={onFechar}>Cancelar</button>
          <button className="botao primario" disabled={acao.ocupado} onClick={() => acao.executar(async () => {
            ok(await supabase.from('vendas').update({
              data: brasiliaParaISO(v.data), codigo_externo: v.codigo_externo.trim() || null, comprador: v.comprador.trim() || null,
              taxa_marketplace: v.taxa_marketplace ?? 0, frete: v.frete ?? 0, observacao: v.observacao.trim() || null,
            }).eq('id', venda.id))
            onSalvo()
          })}>{acao.ocupado ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </div>
    </Modal>
  )
}

function NovaVenda({ base, onFechar, onSalvo }) {
  const [v, setV] = useState({ conta_id: base.contas[0]?.id, data: agoraBrasilia(), codigo_externo: '', comprador: '', taxa_marketplace: null, frete: null, local_id: '' })
  const [itens, setItens] = useState([{ produto_id: '', quantidade: 1, preco_unitario: null }])
  const acao = useAcao()
  const produtos = base.produtos.filter((p) => p.ativo).sort((a, b) => a.sku.localeCompare(b.sku))

  async function salvar() {
    await acao.executar(async () => {
      const its = itens.filter((i) => i.produto_id && i.quantidade > 0)
      if (!its.length) throw new Error('Adicione pelo menos um produto.')
      const id = ok(await supabase.rpc('registrar_venda', {
        p_venda: {
          ...v, data: brasiliaParaISO(v.data), local_id: v.local_id || null,
          usar_taxa_prevista: v.taxa_marketplace === null,
          taxa_marketplace: v.taxa_marketplace ?? 0, frete: v.frete ?? 0,
          itens: its.map((i) => ({ produto_id: Number(i.produto_id), quantidade: i.quantidade, preco_unitario: i.preco_unitario || 0 })),
        },
      }))
      if (id === null) throw new Error('Já existe uma venda com esse número de pedido nessa conta.')
      onSalvo()
    })
  }

  return (
    <Modal titulo="Lançar venda" onFechar={onFechar} largura={760}>
      <div className="form">
        <div className="linha">
          <Campo rotulo="Conta"><select value={v.conta_id} onChange={(e) => setV({ ...v, conta_id: Number(e.target.value) })}>{base.contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Campo>
          <Campo rotulo="Data e hora"><input type="datetime-local" value={v.data} onChange={(e) => setV({ ...v, data: e.target.value })} /></Campo>
          <Campo rotulo="Nº do pedido no marketplace" dica="Evita lançar duas vezes"><input value={v.codigo_externo} onChange={(e) => setV({ ...v, codigo_externo: e.target.value })} /></Campo>
        </div>
        <fieldset>
          <legend>Produtos (kits baixam as peças automaticamente)</legend>
          {itens.map((it, i) => {
            const prod = produtos.find((p) => p.id === Number(it.produto_id))
            const up = (k, val) => setItens((l) => l.map((x, j) => (j === i ? { ...x, [k]: val } : x)))
            return (
              <div className="linha" key={i}>
                <select style={{ flex: 1 }} value={it.produto_id} onChange={(e) => {
                  const p = produtos.find((x) => x.id === Number(e.target.value))
                  setItens((l) => l.map((x, j) => (j === i ? { ...x, produto_id: e.target.value, preco_unitario: x.preco_unitario ?? (Number(p?.preco_venda) || null) } : x)))
                }}>
                  <option value="">Produto…</option>
                  {produtos.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.nome} {p.tipo === 'kit' ? '(kit)' : ''} · disp. {numero(p.disponivel)}</option>)}
                </select>
                <Num casas={0} style={{ width: 70 }} value={it.quantidade} onChange={(val) => up('quantidade', val || 0)} title="Quantidade" />
                <Num style={{ width: 100 }} value={it.preco_unitario} onChange={(val) => up('preco_unitario', val)} placeholder="Preço un." />
                {prod && Number(prod.disponivel) < it.quantidade && <Selo tipo="aviso">estoque insuficiente</Selo>}
                <button className="link" onClick={() => setItens((l) => l.filter((_, j) => j !== i))}>remover</button>
              </div>
            )
          })}
          <button className="botao" onClick={() => setItens([...itens, { produto_id: '', quantidade: 1, preco_unitario: null }])}>+ Produto</button>
        </fieldset>
        <div className="linha">
          <Campo rotulo="Tarifas do marketplace (R$)" dica="Vazio = calcula pela tabela de tarifas"><Num value={v.taxa_marketplace} onChange={(x) => setV({ ...v, taxa_marketplace: x })} /></Campo>
          <Campo rotulo="Frete pago por você (R$)"><Num value={v.frete} onChange={(x) => setV({ ...v, frete: x })} /></Campo>
          <Campo rotulo="Baixar do local">
            <select value={v.local_id} onChange={(e) => setV({ ...v, local_id: e.target.value ? Number(e.target.value) : '' })}>
              <option value="">Local padrão</option>{base.locais.filter((l) => l.ativo).map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
            </select>
          </Campo>
        </div>
        <Campo rotulo="Comprador (opcional)"><input value={v.comprador} onChange={(e) => setV({ ...v, comprador: e.target.value })} /></Campo>
        <Mensagens acao={acao} />
        <div className="acoes-form"><span style={{ flex: 1 }} /><button className="botao" onClick={onFechar}>Cancelar</button><button className="botao primario" disabled={acao.ocupado} onClick={salvar}>{acao.ocupado ? 'Salvando…' : 'Salvar venda'}</button></div>
      </div>
    </Modal>
  )
}

function Cancelar({ venda, onFechar, onSalvo }) {
  const [status, setStatus] = useState('cancelada')
  const [volta, setVolta] = useState(true)
  const acao = useAcao()
  return (
    <Modal titulo={`Venda ${venda.codigo_externo || '#' + venda.id}`} onFechar={onFechar}>
      <div className="form">
        <p>{venda.itens_resumo} — {moeda(venda.receita)}</p>
        <Campo rotulo="O que aconteceu?">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="cancelada">Cancelada (não foi enviada)</option>
            <option value="devolvida">Devolvida pelo cliente</option>
          </select>
        </Campo>
        <label className="check"><input type="checkbox" checked={volta} onChange={(e) => setVolta(e.target.checked)} /> Os produtos voltam para o estoque (desmarque se vieram estragados)</label>
        <Mensagens acao={acao} />
        <div className="acoes-form"><span style={{ flex: 1 }} /><button className="botao" onClick={onFechar}>Voltar</button>
          <button className="botao perigo" disabled={acao.ocupado} onClick={() => acao.executar(async () => {
            ok(await supabase.rpc('cancelar_venda', { p_venda_id: venda.id, p_status: status, p_volta_estoque: volta })); onSalvo()
          })}>{acao.ocupado ? 'Confirmando…' : 'Confirmar'}</button>
        </div>
      </div>
    </Modal>
  )
}
