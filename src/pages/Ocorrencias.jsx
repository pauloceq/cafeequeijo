import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../supabase'
import { Aviso, Campo, Carregando, Cartao, Mensagens, Modal, Num, Pagina, Selo, useAcao, useDados, Vazio } from '../components/ui'
import { carregarBase } from '../lib/base'
import { ok } from '../lib/erros'
import { hojeISO, moeda, pct } from '../lib/formato'

// Cancelamentos, devoluções, reclamações e problemas das vendas — com o que fazer em cada caso.

const diasAtras = (n) => { const d = new Date(hojeISO() + 'T12:00'); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10) }
const dataBR = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}` : '')

export const TIPOS = {
  cancelamento: ['🚫 Cancelamento', 'neutro'],
  devolucao: ['↩️ Devolução', 'aviso'],
  reclamacao: ['⚠️ Reclamação / mediação', 'neg'],
  problema: ['📦 Problema na entrega', 'aviso'],
}
export const STATUS = {
  aberta: ['Aberta', 'neg'],
  em_andamento: ['Em andamento', 'aviso'],
  resolvida: ['Resolvida', 'ok'],
  perdida: ['Encerrada com prejuízo', 'neutro'],
}
const MOTIVOS = {
  cancelamento: ['Comprador desistiu antes do envio', 'Pagamento não aprovado', 'Sem estoque', 'Atraso no envio', 'Cancelado pela plataforma', 'Endereço com problema'],
  devolucao: ['Arrependimento (até 7 dias)', 'Não serviu / incompatível com a máquina', 'Produto com defeito', 'Chegou quebrado / danificado', 'Diferente do anúncio', 'Produto errado enviado', 'Faltou peça'],
  reclamacao: ['Mediação aberta', 'Não recebeu o produto', 'Produto com defeito', 'Diferente do anúncio', 'Garantia A-to-Z (Amazon)', 'Avaliação negativa'],
  problema: ['Extraviado / não entregue', 'Atraso na entrega', 'Devolvido ao remetente', 'Etiqueta/rastreio com problema'],
}

// Sugestões de solução a partir do tipo, do motivo e da plataforma
export function sugestoes(o, marketplace = '') {
  const m = `${o.motivo || ''} ${o.observacao || ''}`.toLowerCase()
  const mk = (marketplace || '').toLowerCase()
  const s = []
  const tem = (...ks) => ks.some((k) => m.includes(k))
  if (o.tipo === 'cancelamento') {
    if (tem('estoque', 'falta')) s.push('Cancelamento por falta de estoque pesa na reputação: deixe o estoque dos anúncios igual ao do painel e pause o anúncio quando zerar.')
    else if (tem('atraso', 'envio', 'prazo')) s.push('Despache dentro do prazo (ou aumente o prazo de manuseio do anúncio) para não perder a venda.')
    else if (tem('pagamento')) s.push('Nada a fazer: o pagamento não foi aprovado e a plataforma cancelou sozinha.')
    else if (tem('endereço', 'endereco')) s.push('Fale com o comprador pela mensagem da venda para confirmar o endereço antes de despachar.')
    else s.push('Desistência do comprador: nada a fazer. Se repetir no mesmo produto, revise prazo de entrega, frete e descrição.')
    s.push('Se a venda já estava no painel, ela foi cancelada aqui e as peças voltaram ao estoque.')
  }
  if (o.tipo === 'devolucao') {
    if (tem('defeito', 'quebr', 'danific', 'amass', 'trinc')) {
      s.push('Peça fotos/vídeo ao comprador e, se o defeito veio de fábrica, abra disputa com o fornecedor no AliExpress (até 15 dias do recebimento).')
      s.push('Reforce a embalagem (plástico bolha + caixa) e confira o produto antes de embalar.')
    } else if (tem('serv', 'compat', 'medida', 'tamanho', 'modelo', 'máquina', 'maquina', '51', '53', '58')) {
      s.push('Deixe a compatibilidade clara no anúncio: medida em mm, lista de máquinas compatíveis e foto com régua.')
      s.push('Responda dúvidas de compatibilidade antes da compra e use o título para dizer o tamanho.')
    } else if (tem('diferente', 'descri', 'errado', 'trocad', 'faltou', 'falta', 'esperav', 'não é igual', 'nao e igual')) {
      s.push('Confira a separação: SKU da etiqueta × produto na caixa (foto do pacote antes de fechar ajuda nas disputas).')
      s.push('Revise fotos e título para mostrar exatamente o que vai no pacote.')
    } else {
      s.push('Arrependimento (7 dias): aceite a devolução; quando o produto voltar, confira e, se estiver bom, deixe "produto voltou" marcado para ele voltar ao estoque.')
    }
    s.push('Na devolução a venda é marcada como devolvida no painel; registre em "prejuízo" o frete de volta ou o produto perdido.')
  }
  if (o.tipo === 'reclamacao') {
    if (mk.includes('mercado')) s.push('Mercado Livre: responda a reclamação em até 24 h com fotos e rastreio; oferecer troca ou reembolso antes da mediação protege a reputação.')
    else if (mk.includes('amazon')) s.push('Amazon: responda pela Central de Garantia A-to-Z em até 48 h com rastreio e comprovante de entrega; reembolsar antes de virar reclamação evita impacto na conta.')
    else if (mk.includes('shopee')) s.push('Shopee: responda em "Retornos e Pedidos cancelados" no prazo e envie evidências (vídeo da embalagem, rastreio).')
    if (tem('não recebeu', 'nao recebeu', 'entreg')) s.push('Confira o rastreio: se consta entregue, mande o comprovante; se não, abra chamado de extravio com a plataforma (envio gerenciado costuma ser coberto).')
    if (tem('avalia')) s.push('Responda a avaliação de forma educada e objetiva, oferecendo solução.')
    if (!s.length) s.push('Responda rápido, com educação e evidências; ofereça troca ou reembolso quando o custo for baixo.')
  }
  if (o.tipo === 'problema') {
    if (tem('extravi', 'não entreg', 'nao entreg', 'perd')) s.push('Abra chamado de extravio na plataforma: no envio gerenciado (Mercado Envios, DBA, Shopee Xpress) o valor costuma ser reembolsado ao vendedor.')
    if (tem('atraso')) s.push('Avise o comprador do atraso e acompanhe o rastreio; se passar do prazo, a plataforma pode cancelar sozinha.')
    if (tem('devolvido ao remetente', 'remetente')) s.push('Confirme o endereço com o comprador e reenvie, ou cancele e coloque o produto de volta no estoque.')
    if (tem('etiqueta', 'rastreio')) s.push('Reimprima a etiqueta pela plataforma e confira se a coleta/postagem foi registrada.')
    if (!s.length) s.push('Acompanhe o rastreio e fale com o suporte da plataforma.')
  }
  return s
}

export default function Ocorrencias() {
  const [f, setF] = useState({ de: diasAtras(89), ate: hojeISO(), conta: '', tipo: '', status: '' })
  const [ed, setEd] = useState(null)
  const acao = useAcao()
  // vindo da tela Vendas ("ocorrência" numa venda): abre o formulário já preenchido
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    if (params.get('nova') !== '1') return
    setEd({ data: hojeISO(), tipo: 'reclamacao', status: 'aberta', produto_voltou: true, conta_id: params.get('conta') || '',
      codigo_externo: params.get('pedido') || '', produto: params.get('produto') || '', valor: Number(params.get('valor')) || '' })
    setParams({}, { replace: true })
  }, [params, setParams])
  const base = useDados(() => carregarBase({ produtos: false }))
  const { dados, erro, carregando, recarregar } = useDados(async () => {
    // só a contagem de vendas do período (para a % de ocorrências), sem baixar as vendas
    let qv = supabase.from('vendas').select('id', { count: 'exact', head: true }).gte('data', `${f.de}T00:00:00-03:00`).lte('data', `${f.ate}T23:59:59-03:00`)
    if (f.conta) qv = qv.eq('conta_id', Number(f.conta))
    const [lista, contagem] = await Promise.all([
      ok(await supabase.from('ocorrencias').select('*').gte('data', f.de).lte('data', f.ate).order('data', { ascending: false }).order('id', { ascending: false })),
      qv,
    ])
    return { lista, nVendas: contagem.count || 0 }
  }, [f.de, f.ate, f.conta])

  const contas = base.dados?.contas || []
  const conta = (id) => contas.find((c) => c.id === id) || { nome: '?' }

  const r = useMemo(() => {
    if (!dados) return null
    const lista = dados.lista.filter((o) => (!f.conta || o.conta_id === Number(f.conta)) && (!f.tipo || o.tipo === f.tipo) && (!f.status || o.status === f.status))
    const nVendas = dados.nVendas
    const daLoja = dados.lista.filter((o) => !f.conta || o.conta_id === Number(f.conta)).length
    const por = (k) => lista.reduce((a, o) => { const x = typeof k === 'function' ? k(o) : o[k]; a[x] = (a[x] || 0) + 1; return a }, {})
    return {
      lista, nVendas, daLoja,
      abertas: lista.filter((o) => o.status === 'aberta' || o.status === 'em_andamento').length,
      prejuizo: lista.reduce((s, o) => s + Number(o.prejuizo || 0), 0),
      porTipo: por('tipo'), porConta: por('conta_id'),
      porMotivo: Object.entries(por((o) => o.motivo || 'sem motivo')).sort((a, b) => b[1] - a[1]).slice(0, 6),
      porProduto: Object.entries(por((o) => o.produto || 'sem produto')).sort((a, b) => b[1] - a[1]).slice(0, 6),
    }
  }, [dados, f.conta, f.tipo, f.status])

  const set = (k) => (v) => setEd((x) => ({ ...x, [k]: v?.target ? (v.target.type === 'checkbox' ? v.target.checked : v.target.value) : v }))

  async function salvar() {
    await acao.executar(async () => {
      if (!ed.conta_id) throw new Error('Escolha a loja.')
      if (!ed.tipo) throw new Error('Escolha o tipo.')
      if (ed.id) {
        ok(await supabase.from('ocorrencias').update({
          data: ed.data, motivo: ed.motivo || null, produto: ed.produto || null, valor: Number(ed.valor) || 0, prejuizo: Number(ed.prejuizo) || 0,
          produto_voltou: ed.produto_voltou ?? null, status: ed.status, solucao: ed.solucao || null, observacao: ed.observacao || null,
        }).eq('id', ed.id))
      } else {
        ok(await supabase.rpc('registrar_ocorrencia', { p: { ...ed, conta_id: Number(ed.conta_id), valor: ed.valor === '' ? null : ed.valor } }))
      }
      setEd(null); recarregar()
    }, ed.id ? 'Ocorrência atualizada.' : 'Ocorrência registrada. Cancelamentos e devoluções de vendas do painel já foram baixados.')
  }

  async function mudarStatus(o, status) {
    await acao.executar(async () => { ok(await supabase.from('ocorrencias').update({ status }).eq('id', o.id)); recarregar() })
  }

  return (
    <Pagina titulo="Ocorrências" subtitulo="Cancelamentos, devoluções, reclamações e problemas de entrega, por loja, com o que fazer em cada caso. Cancelamento ou devolução de uma venda que está no painel cancela a venda aqui e devolve as peças ao estoque."
      acoes={<button className="botao primario" onClick={() => setEd({ data: hojeISO(), tipo: 'devolucao', status: 'aberta', produto_voltou: true })}>+ Registrar ocorrência</button>}>
      <div className="filtros">
        <label>De <input type="date" value={f.de} onChange={(e) => setF({ ...f, de: e.target.value })} /></label>
        <label>Até <input type="date" value={f.ate} onChange={(e) => setF({ ...f, ate: e.target.value })} /></label>
        {[['30 dias', 29], ['90 dias', 89], ['12 meses', 364]].map(([t, n]) => <button key={t} className="botao" onClick={() => setF({ ...f, de: diasAtras(n), ate: hojeISO() })}>{t}</button>)}
        <select value={f.conta} onChange={(e) => setF({ ...f, conta: e.target.value })} aria-label="Loja"><option value="">Todas as lojas</option>{contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select>
        <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })} aria-label="Tipo"><option value="">Todos os tipos</option>{Object.entries(TIPOS).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}</select>
        <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Situação"><option value="">Todas as situações</option>{Object.entries(STATUS).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}</select>
      </div>
      <Mensagens acao={acao} />
      {(carregando || base.carregando) && <Carregando />}
      <Aviso tipo="erro">{erro || base.erro}</Aviso>
      {r && (
        <>
          <div className="numeros">
            <div className="numero"><span>Ocorrências</span><b>{r.lista.length}</b><small>{r.nVendas ? pct(r.daLoja / r.nVendas * 100) + ` das ${r.nVendas} vendas do período${f.conta ? ' da loja' : ''}` : '—'}</small></div>
            <div className="numero"><span>Em aberto</span><b className={r.abertas ? 'neg' : ''}>{r.abertas}</b><small>aguardando ação</small></div>
            <div className="numero"><span>Devoluções</span><b>{r.porTipo.devolucao || 0}</b><small>{r.porTipo.cancelamento || 0} cancelamento(s)</small></div>
            <div className="numero"><span>Prejuízo registrado</span><b className={r.prejuizo ? 'neg' : ''}>{moeda(r.prejuizo)}</b><small>frete de volta, produto perdido…</small></div>
          </div>

          {!r.lista.length ? <Vazio>Nenhuma ocorrência no período. 🎉</Vazio> : (
            <>
              <div className="lista-ocorrencias">
                {r.lista.map((o) => {
                  const c = conta(o.conta_id)
                  const sug = sugestoes(o, c.marketplace || c.nome)
                  return (
                    <div key={o.id} className={`ocorrencia status-${o.status}`}>
                      <div className="ocorrencia-topo">
                        <span><Selo tipo={TIPOS[o.tipo][1]}>{TIPOS[o.tipo][0]}</Selo> <span className="bolinha" style={{ background: c.cor }} /><b>{c.nome}</b></span>
                        <span className="dica">{dataBR(o.data)}{o.codigo_externo && <> · pedido <Link to={`/vendas?busca=${encodeURIComponent(o.codigo_externo)}`}>{o.codigo_externo}</Link></>}</span>
                      </div>
                      <div className="ocorrencia-corpo">
                        <div><b>{o.motivo || 'Motivo não informado'}</b>{o.produto && <div className="dica">{o.produto}{Number(o.valor) ? ` · ${moeda(o.valor)}` : ''}</div>}
                          {o.observacao && <div className="dica">📝 {o.observacao}</div>}
                          {Number(o.prejuizo) > 0 && <div className="neg">Prejuízo: {moeda(o.prejuizo)}</div>}
                          {o.tipo === 'devolucao' && o.produto_voltou === false && <div className="dica">Produto não voltou para o estoque</div>}
                        </div>
                        <div className="ocorrencia-solucoes">
                          {o.solucao && <div><b>Feito / decidido:</b> {o.solucao}</div>}
                          <div className="dica"><b>Possíveis soluções</b></div>
                          <ul>{sug.map((x, i) => <li key={i}>{x}</li>)}</ul>
                        </div>
                      </div>
                      <div className="ocorrencia-acoes">
                        <select value={o.status} onChange={(e) => mudarStatus(o, e.target.value)} aria-label="Situação">
                          {Object.entries(STATUS).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}
                        </select>
                        <button className="link" onClick={() => setEd({ ...o })}>editar</button>
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="grade-2">
                <Cartao titulo="Por loja">
                  <table className="tabela compacta"><tbody>
                    {Object.entries(r.porConta).sort((a, b) => b[1] - a[1]).map(([id, n]) => { const c = conta(Number(id)); return <tr key={id}><td><span className="bolinha" style={{ background: c.cor }} />{c.nome}</td><td className="num">{n}</td></tr> })}
                  </tbody></table>
                </Cartao>
                <Cartao titulo="Motivos mais comuns">
                  <table className="tabela compacta"><tbody>{r.porMotivo.map(([m, n]) => <tr key={m}><td>{m}</td><td className="num">{n}</td></tr>)}</tbody></table>
                </Cartao>
                <Cartao titulo="Produtos com mais ocorrências">
                  <table className="tabela compacta"><tbody>{r.porProduto.map(([m, n]) => <tr key={m}><td>{m}</td><td className="num">{n}</td></tr>)}</tbody></table>
                </Cartao>
              </div>
            </>
          )}
        </>
      )}

      {ed && (
        <Modal titulo={ed.id ? 'Editar ocorrência' : 'Registrar ocorrência'} onFechar={() => setEd(null)}>
          <div className="form">
            <div className="linha">
              <Campo rotulo="Loja"><select value={ed.conta_id || ''} onChange={set('conta_id')} disabled={!!ed.id}><option value="">Escolha…</option>{contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Campo>
              <Campo rotulo="Nº do pedido na loja" dica="Se a venda estiver no painel, ela é encontrada sozinha"><input value={ed.codigo_externo || ''} onChange={set('codigo_externo')} disabled={!!ed.id} /></Campo>
              <Campo rotulo="Data"><input type="date" value={ed.data || ''} onChange={set('data')} /></Campo>
            </div>
            <div className="linha">
              <Campo rotulo="Tipo"><select value={ed.tipo} onChange={set('tipo')} disabled={!!ed.id}>{Object.entries(TIPOS).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}</select></Campo>
              <Campo rotulo="Situação"><select value={ed.status} onChange={set('status')}>{Object.entries(STATUS).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}</select></Campo>
            </div>
            <Campo rotulo="Motivo">
              <input list="motivos" value={ed.motivo || ''} onChange={set('motivo')} placeholder="Escolha ou escreva" />
              <datalist id="motivos">{(MOTIVOS[ed.tipo] || []).map((m) => <option key={m} value={m} />)}</datalist>
            </Campo>
            <div className="linha">
              <Campo rotulo="Produto" dica="Vazio = pega da venda"><input value={ed.produto || ''} onChange={set('produto')} /></Campo>
              <Campo rotulo="Valor do pedido (R$)"><Num value={ed.valor} onChange={set('valor')} /></Campo>
              <Campo rotulo="Prejuízo (R$)" dica="Frete de volta, produto perdido…"><Num value={ed.prejuizo} onChange={set('prejuizo')} /></Campo>
            </div>
            {(ed.tipo === 'devolucao' || ed.tipo === 'cancelamento') && (
              <label className="check"><input type="checkbox" checked={ed.produto_voltou !== false} onChange={set('produto_voltou')} disabled={!!ed.id} /> O produto volta (ou nem saiu) em condição de venda — devolver as peças ao estoque</label>
            )}
            <Campo rotulo="O que foi feito / decidido"><textarea rows={2} value={ed.solucao || ''} onChange={set('solucao')} /></Campo>
            <Campo rotulo="Observação"><textarea rows={2} value={ed.observacao || ''} onChange={set('observacao')} /></Campo>
            {ed.tipo && <div className="dica"><b>Sugestões:</b><ul>{sugestoes(ed, conta(Number(ed.conta_id)).marketplace || conta(Number(ed.conta_id)).nome).map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
            <Mensagens acao={acao} />
            <div className="acoes-form"><span style={{ flex: 1 }} /><button className="botao" onClick={() => setEd(null)}>Cancelar</button><button className="botao primario" onClick={salvar} disabled={acao.ocupado}>Salvar</button></div>
          </div>
        </Modal>
      )}
    </Pagina>
  )
}
