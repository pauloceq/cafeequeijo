// Gráficos simples em SVG/HTML, sem bibliotecas: colunas (empilhadas ou não), barras horizontais e mapa de calor.
// Cores das lojas seguem a conta (nunca a posição no ranking) e mudam sozinhas no modo escuro (variáveis do styles.css).
import { useEffect, useRef, useState } from 'react'

/** Cor fixa de cada conta (pelo id), validada para daltonismo em claro e escuro. */
export const corConta = (id) => `var(--serie-${((Number(id) - 1) % 6 + 6) % 6 + 1})`

/** Tooltip único que segue o mouse dentro de um contêiner. */
export function useDica() {
  const ref = useRef(null)
  const [dica, setDica] = useState(null)
  const mostrar = (e, conteudo) => {
    const caixa = ref.current?.getBoundingClientRect()
    if (!caixa) return
    const x = (e.clientX ?? caixa.left + caixa.width / 2) - caixa.left
    const y = (e.clientY ?? caixa.top) - caixa.top
    setDica({ x, y, conteudo, largura: caixa.width })
  }
  const esconder = () => setDica(null)
  // no celular: o toque fixa a dica; tocar fora do gráfico fecha
  useEffect(() => {
    if (!dica) return
    const fora = (e) => { if (ref.current && !ref.current.contains(e.target)) setDica(null) }
    document.addEventListener('pointerdown', fora)
    return () => document.removeEventListener('pointerdown', fora)
  }, [dica])
  const elemento = dica && (
    // acima do dedo/cursor, para não esconder os números
    <div className="dica-grafico" style={{ left: Math.min(Math.max(dica.x, 90), dica.largura - 90), top: Math.max(8, dica.y - 56) }}>{dica.conteudo}</div>
  )
  return { ref, mostrar, esconder, elemento }
}

function useLargura(ref) {
  const [w, setW] = useState(600)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.floor(e.contentRect.width))))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [ref])
  return w
}

/** Divisões "redondas" para o eixo. */
function escala(min, max, n = 4) {
  if (max === min) max = min + 1
  const bruto = (max - min) / n
  const p = Math.pow(10, Math.floor(Math.log10(bruto)))
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= bruto) || bruto
  const ini = Math.floor(min / passo) * passo, fim = Math.ceil(max / passo) * passo
  const ticks = []
  for (let v = ini; v <= fim + passo / 2; v += passo) ticks.push(Math.round(v * 100) / 100)
  return { min: ini, max: fim, ticks }
}

export const compacto = (v) => {
  const a = Math.abs(v)
  if (a >= 1e6) return `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
  if (a >= 1e4) return `${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })
}

/** Legenda com quadradinho da cor (texto sempre na cor do texto). */
export function Legenda({ itens }) {
  return (
    <div className="legenda">
      {itens.map((s) => <span key={s.id}><i style={{ background: s.cor }} />{s.nome}</span>)}
    </div>
  )
}

/**
 * Colunas por período. Várias séries = empilhadas (só valores ≥ 0); uma série pode ter negativos.
 * categorias: [{ chave, rotulo, titulo }]; series: [{ id, nome, cor }]; valor(chave, idSerie) -> número
 */
export function Colunas({ categorias, series, valor, formatar, altura = 230, extraDica, vazio = 'Sem dados no período.' }) {
  const caixa = useRef(null)
  const largura = useLargura(caixa)
  const { ref, mostrar, esconder, elemento } = useDica()
  const [ativa, setAtiva] = useState(null)
  if (!categorias.length) return <p className="dica">{vazio}</p>

  const empilhado = series.length > 1
  const totais = categorias.map((c) => series.reduce((s, x) => s + Math.max(0, empilhado ? valor(c.chave, x.id) : 0), 0))
  const valores1 = empilhado ? [] : categorias.map((c) => valor(c.chave, series[0].id))
  const maxV = Math.max(0, ...(empilhado ? totais : valores1))
  const minV = empilhado ? 0 : Math.min(0, ...valores1)
  const esc = escala(minV, maxV || 1)
  const esq = 52, dir = 8, topo = 10, base = 26
  const W = largura, H = altura, ph = H - topo - base, pw = W - esq - dir
  const y = (v) => topo + ph - ((v - esc.min) / (esc.max - esc.min)) * ph
  const banda = pw / categorias.length
  const lb = Math.max(3, Math.min(24, banda * 0.62))
  const passoRotulo = Math.max(1, Math.ceil(categorias.length / Math.max(2, Math.floor(pw / 62))))

  const caminho = (x, y0, y1, arred) => {
    // retângulo de y0 (base) até y1 (ponta); arredonda 4px só na ponta
    const r = Math.min(arred ? 4 : 0, Math.abs(y0 - y1), lb / 2)
    const sobe = y1 < y0
    const ponta = y1, b = y0
    if (!r) return `M${x},${b}V${ponta}H${x + lb}V${b}Z`
    return sobe
      ? `M${x},${b}V${ponta + r}Q${x},${ponta} ${x + r},${ponta}H${x + lb - r}Q${x + lb},${ponta} ${x + lb},${ponta + r}V${b}Z`
      : `M${x},${b}V${ponta - r}Q${x},${ponta} ${x + r},${ponta}H${x + lb - r}Q${x + lb},${ponta} ${x + lb},${ponta - r}V${b}Z`
  }

  const conteudoDica = (c, i) => (
    <>
      <div className="dica-titulo">{c.titulo || c.rotulo}</div>
      {series.map((s) => {
        const v = valor(c.chave, s.id)
        if (empilhado && !v) return null
        return <div key={s.id} className="dica-linha"><i style={{ background: s.cor }} /><b>{formatar(v)}</b><span>{s.nome}</span></div>
      })}
      {empilhado && <div className="dica-linha total"><b>{formatar(totais[i])}</b><span>total</span></div>}
      {extraDica?.(c)}
    </>
  )

  return (
    <div className="grafico" ref={(n) => { caixa.current = n; ref.current = n }} onMouseLeave={() => { esconder(); setAtiva(null) }}>
      <svg width={W} height={H} role="img" aria-label="Gráfico de colunas">
        {esc.ticks.map((t) => (
          <g key={t}>
            <line x1={esq} x2={W - dir} y1={y(t)} y2={y(t)} className={t === 0 ? 'eixo' : 'grade'} />
            <text x={esq - 6} y={y(t)} dy="0.32em" textAnchor="end" className="tick">{compacto(t)}</text>
          </g>
        ))}
        {categorias.map((c, i) => {
          const x = esq + i * banda + (banda - lb) / 2
          let acum = 0
          const partes = []
          if (empilhado) {
            const vis = series.map((s) => ({ s, v: Math.max(0, valor(c.chave, s.id)) })).filter((p) => p.v > 0)
            vis.forEach((p, k) => {
              const y0 = y(acum), y1 = y(acum + p.v)
              acum += p.v
              const gap = k > 0 ? 2 : 0 // 2px de respiro entre segmentos
              if (y0 - gap - y1 < 0.5) return
              partes.push(<path key={p.s.id} d={caminho(x, y0 - gap, y1, k === vis.length - 1)} fill={p.s.cor} />)
            })
          } else {
            const v = valores1[i]
            if (v) partes.push(<path key="v" d={caminho(x, y(0), y(v), true)} fill={v < 0 ? 'var(--neg)' : series[0].cor} />)
          }
          return (
            <g key={c.chave} className={ativa === i ? 'ativa' : ativa !== null ? 'apagada' : ''}>
              {partes}
              <rect x={esq + i * banda} y={topo} width={banda} height={ph} fill="transparent" tabIndex={0}
                onPointerMove={(e) => { setAtiva(i); mostrar(e, conteudoDica(c, i)) }} onPointerDown={(e) => { setAtiva(i); mostrar(e, conteudoDica(c, i)) }}
                onFocus={(e) => { setAtiva(i); const r = e.target.getBoundingClientRect(); mostrar({ clientX: r.left + r.width / 2, clientY: r.top + 20 }, conteudoDica(c, i)) }}
                onBlur={() => { esconder(); setAtiva(null) }} />
              {i % passoRotulo === 0 && <text x={esq + i * banda + banda / 2} y={H - 8} textAnchor="middle" className="tick">{c.rotulo}</text>}
            </g>
          )
        })}
      </svg>
      {elemento}
    </div>
  )
}

/**
 * Barras horizontais com nome, barra e valor. linhas: [{ id, nome, valor, cor?, sub?, dica? }]
 */
export function BarrasH({ linhas, formatar, cor = 'var(--serie-1)', vazio = 'Sem dados no período.' }) {
  const { ref, mostrar, esconder, elemento } = useDica()
  if (!linhas.length) return <p className="dica">{vazio}</p>
  const max = Math.max(1e-9, ...linhas.map((l) => Math.abs(l.valor)))
  return (
    <div className="barras-h" ref={ref} onMouseLeave={esconder}>
      {linhas.map((l) => (
        <div key={l.id} className="barra-h" tabIndex={0}
          onPointerMove={(e) => mostrar(e, l.dica || <><div className="dica-titulo">{l.nome}</div><b>{formatar(l.valor)}</b></>)} onPointerDown={(e) => mostrar(e, l.dica || <><div className="dica-titulo">{l.nome}</div><b>{formatar(l.valor)}</b></>)}
          onFocus={(e) => { const r = e.currentTarget.getBoundingClientRect(); mostrar({ clientX: r.left + r.width / 2, clientY: r.top }, l.dica || <><div className="dica-titulo">{l.nome}</div><b>{formatar(l.valor)}</b></>) }}
          onBlur={esconder}>
          <div className="barra-h-topo">
            <span className="nome-produto" title={l.nome}>{l.nome}</span>
            <b className={l.valor < 0 ? 'neg' : ''}>{formatar(l.valor)}</b>
          </div>
          <div className="barra-h-trilho">
            <div style={{ width: `${(Math.abs(l.valor) / max) * 100}%`, background: l.valor < 0 ? 'var(--neg)' : (l.cor || cor) }} />
          </div>
          {l.sub && <small className="dica">{l.sub}</small>}
        </div>
      ))}
      {elemento}
    </div>
  )
}

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

/** Mapa de calor dia da semana × hora. contagem[dia][hora] = número de vendas. */
export function MapaCalor({ contagem, rotuloValor = (n) => `${n} venda(s)` }) {
  const { ref, mostrar, esconder, elemento } = useDica()
  const max = Math.max(1, ...contagem.flat())
  const nivel = (n) => (n <= 0 ? 0 : Math.min(5, Math.ceil((n / max) * 5)))
  return (
    <div className="mapa-calor" ref={ref} onMouseLeave={esconder}>
      <div className="mapa-grade">
        <div className="mapa-linha mapa-horas">
          <span />
          {Array.from({ length: 24 }, (_, h) => <span key={h} className="tick">{h % 3 === 0 ? `${h}h` : ''}</span>)}
        </div>
        {contagem.map((linha, d) => (
          <div key={d} className="mapa-linha">
            <span className="tick">{DIAS[d]}</span>
            {linha.map((n, h) => (
              <span key={h} className={`celula n${nivel(n)}`} tabIndex={n ? 0 : -1}
                onPointerMove={(e) => mostrar(e, <><div className="dica-titulo">{DIAS[d]}, {h}h–{h + 1}h</div><b>{rotuloValor(n)}</b></>)} onPointerDown={(e) => mostrar(e, <><div className="dica-titulo">{DIAS[d]}, {h}h–{h + 1}h</div><b>{rotuloValor(n)}</b></>)}
                onFocus={(e) => { const r = e.currentTarget.getBoundingClientRect(); mostrar({ clientX: r.left, clientY: r.top }, <><div className="dica-titulo">{DIAS[d]}, {h}h–{h + 1}h</div><b>{rotuloValor(n)}</b></>) }}
                onBlur={esconder} />
            ))}
          </div>
        ))}
      </div>
      <div className="mapa-legenda dica">menos {[1, 2, 3, 4, 5].map((n) => <span key={n} className={`celula n${n}`} />)} mais</div>
      {elemento}
    </div>
  )
}
