// Dados usados por várias telas (contas, produtos, tarifas...).
import { supabase } from '../supabase'
import { ok } from './erros'

// Cache curto (60 s) das tabelas de referência: trocar de tela não refaz as mesmas consultas.
// Qualquer gravação feita pelo app (useAcao) limpa este cache.
const TTL = 60 * 1000
const cacheBase = new Map()
export function invalidarBase() { cacheBase.clear() }

const CONSULTAS = {
  contas: () => supabase.from('contas').select('*').order('id'),
  produtos: () => supabase.from('vw_produtos').select('*').order('sku'),
  tarifas: () => supabase.from('tarifas').select('*').order('vigente_desde', { ascending: false }),
  config: () => supabase.from('config_geral').select('*').eq('id', 1).maybeSingle(),
  locais: () => supabase.from('locais').select('*').order('id'),
  produtoConta: () => supabase.from('produto_conta').select('*'),
}
function buscarTabela(k) {
  const c = cacheBase.get(k)
  if (c && Date.now() - c.em < TTL) return c.promessa
  const promessa = CONSULTAS[k]().then(ok)
  cacheBase.set(k, { em: Date.now(), promessa })
  promessa.catch(() => cacheBase.delete(k))
  return promessa
}

export async function carregarBase({ produtos = true, tarifas = false, config = false, locais = false, produtoConta = false } = {}) {
  const pedir = { contas: true, produtos, tarifas, config, locais, produtoConta }
  const chaves = Object.keys(pedir).filter((k) => pedir[k])
  const res = await Promise.all(chaves.map(buscarTabela))
  const out = {}
  chaves.forEach((k, i) => (out[k] = res[i]))
  return out
}

/** Busca todas as linhas (o Supabase devolve no máximo 1000 por vez).
 *  Depois da 1ª página cheia, pede as próximas 3 de uma vez (bem mais rápido no 4G). */
export async function buscarTudo(montarConsulta, tamanho = 1000) {
  const pagina = (n) => montarConsulta().range(n * tamanho, (n + 1) * tamanho - 1).then(ok)
  const todos = await pagina(0)
  if (todos.length < tamanho) return todos
  for (let n = 1; ; n += 3) {
    const lotes = await Promise.all([pagina(n), pagina(n + 1), pagina(n + 2)])
    for (const l of lotes) {
      todos.push(...l)
      if (l.length < tamanho) return todos
    }
  }
}

export const nomeProduto = (p) => (p ? `${p.sku} — ${p.nome}` : '')

/** Próximo SKU no padrão PREFIXO + número sequencial de 4 dígitos (ex.: FILTRO0031). */
export function proximoSku(prefixo, produtos) {
  const pre = prefixo.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const maior = produtos.reduce((m, p) => {
    const n = parseInt(String(p.sku).replace(/\s+/g, '').match(/(\d{1,4})$/)?.[1] || '0', 10)
    return Math.max(m, isNaN(n) ? 0 : n)
  }, 0)
  return `${pre}${String(maior + 1).padStart(4, '0')}`
}
