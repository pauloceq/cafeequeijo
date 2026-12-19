import { lazy, Suspense, useEffect, useState } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth'
import { configurado } from './supabase'
import { Aviso, Carregando } from './components/ui'
import { mensagemErro } from './lib/erros'
import Configurar from './pages/Configurar'
import Login from './pages/Login'
import Painel from './pages/Painel'
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Produtos = lazy(() => import('./pages/Produtos'))
const Estoque = lazy(() => import('./pages/Estoque'))
const Reposicao = lazy(() => import('./pages/Reposicao'))
const Precificacao = lazy(() => import('./pages/Precificacao'))
const Vendas = lazy(() => import('./pages/Vendas'))
const ImportarVendas = lazy(() => import('./pages/ImportarVendas'))
const ExportarPlanilhas = lazy(() => import('./pages/ExportarPlanilhas'))
const Anuncios = lazy(() => import('./pages/Anuncios'))
const Conexoes = lazy(() => import('./pages/Conexoes'))
const Compras = lazy(() => import('./pages/Compras'))
const ImportarAliExpress = lazy(() => import('./pages/ImportarAliExpress'))
const Fornecedores = lazy(() => import('./pages/Fornecedores'))
const AnaliseCompras = lazy(() => import('./pages/AnaliseCompras'))
const Desempenho = lazy(() => import('./pages/Desempenho'))
const ComparadorPrecos = lazy(() => import('./pages/ComparadorPrecos'))
const Ocorrencias = lazy(() => import('./pages/Ocorrencias'))
const OfertasAliExpress = lazy(() => import('./pages/OfertasAliExpress'))
const Financeiro = lazy(() => import('./pages/Financeiro'))
const Relatorios = lazy(() => import('./pages/Relatorios'))
const Configuracoes = lazy(() => import('./pages/Configuracoes'))
const ImportacaoInicial = lazy(() => import('./pages/ImportacaoInicial'))
const Ajuda = lazy(() => import('./pages/Ajuda'))

const MENU = [
  ['Início', [['/', 'Painel', '📊'], ['/dashboard', 'Dashboard', '📈', true]]],
  ['Vendas', [['/vendas', 'Vendas', '🧾'], ['/ocorrencias', 'Ocorrências e devoluções', '↩️', true], ['/importar-vendas', 'Importar vendas', '📥']]],
  ['Produtos', [
    ['/produtos', 'Produtos e kits', '📦'], ['/estoque', 'Estoque', '🏷️'],
    ['/precificacao', 'Precificação', '💲', true], ['/reposicao', 'Reposição', '🔁', true],
  ]],
  ['Marketplaces', [
    ['/anuncios', 'Anúncios', '🔗'], ['/exportar', 'Exportar planilhas', '📤'], ['/conexoes', 'Conexão Mercado Livre', '🔌', true],
  ]],
  ['Compras', [
    ['/compras', 'Pedidos de compra', '🛒', true], ['/analise-compras', 'Análise de compras e giro', '📊', true], ['/ofertas', 'Ofertas no AliExpress', '🛍️', true], ['/aliexpress', 'Importar AliExpress', '🌏', true],
    ['/fornecedores', 'Fornecedores', '🏭', true],
  ]],
  ['Gestão', [
    ['/desempenho', 'Desempenho dos produtos', '🏆', true], ['/comparador', 'Comparador de preços', '⚖️', true], ['/financeiro', 'Financeiro', '💰', true], ['/relatorios', 'Relatórios', '📈', true],
    ['/configuracoes', 'Configurações', '⚙️', true], ['/importacao-inicial', 'Importação inicial', '🗂️', true],
  ]],
  ['', [['/ajuda', 'Ajuda e passo a passo', '❓']]],
]

// atalhos da barra inferior no celular (as telas do dia a dia)
const BARRA = [['/', 'Painel', '📊'], ['/vendas', 'Vendas', '🧾'], ['/estoque', 'Estoque', '🏷️'], ['/financeiro', 'Financeiro', '💰', true]]

// tema: sistema (padrão), claro ou escuro — guardado no aparelho
const TEMAS = { sistema: '🖥️ Tema do sistema', claro: '☀️ Tema claro', escuro: '🌙 Tema escuro' }
function usarTema() {
  const [tema, setTema] = useState(() => { try { return localStorage.getItem('tema') || 'sistema' } catch { return 'sistema' } })
  useEffect(() => {
    if (tema === 'sistema') document.documentElement.removeAttribute('data-tema')
    else document.documentElement.setAttribute('data-tema', tema)
    try { localStorage.setItem('tema', tema) } catch { /* sem armazenamento */ }
  }, [tema])
  const proximo = () => setTema((t) => (t === 'sistema' ? 'claro' : t === 'claro' ? 'escuro' : 'sistema'))
  return [tema, proximo]
}

function Layout() {
  const { perfil, ehDono, sair, erroPerfil } = useAuth()
  const [menuAberto, setMenuAberto] = useState(false)
  const [tema, trocarTema] = usarTema()
  const loc = useLocation()
  // menu do celular: fecha com Esc e trava a rolagem do fundo enquanto aberto
  useEffect(() => {
    if (!menuAberto) return
    const esc = (e) => e.key === 'Escape' && setMenuAberto(false)
    window.addEventListener('keydown', esc)
    document.body.classList.add('sem-rolagem')
    return () => { window.removeEventListener('keydown', esc); document.body.classList.remove('sem-rolagem') }
  }, [menuAberto])
  useEffect(() => { window.scrollTo(0, 0) }, [loc.pathname])
  return (
    <div className="app">
      <a href="#conteudo" className="pular">Pular para o conteúdo</a>
      <header className="topo-movel">
        <button className="botao-menu" onClick={() => setMenuAberto(!menuAberto)} aria-label={menuAberto ? 'Fechar menu' : 'Abrir menu'} aria-expanded={menuAberto} aria-controls="menu-principal">☰</button>
        <strong>☕ Café &amp; Queijo</strong>
      </header>
      {menuAberto && <div className="menu-fundo" onClick={() => setMenuAberto(false)} aria-hidden />}
      <nav id="menu-principal" className={`menu ${menuAberto ? 'aberto' : ''}`} onClick={() => setMenuAberto(false)} aria-label="Menu principal">
        <div className="marca">☕ Café &amp; Queijo</div>
        {MENU.map(([grupo, itens]) => {
          const visiveis = itens.filter(([, , , soDono]) => !soDono || ehDono)
          if (!visiveis.length) return null
          return (
            <div key={grupo || 'x'} className="menu-grupo">
              {grupo && <div className="menu-titulo">{grupo}</div>}
              {visiveis.map(([para, nome, icone]) => (
                <NavLink key={para} to={para} end={para === '/'}>
                  <span aria-hidden>{icone}</span> {nome}
                </NavLink>
              ))}
            </div>
          )
        })}
        <div className="menu-rodape">
          <div>{perfil?.nome || perfil?.email}</div>
          <small>{ehDono ? 'Dono' : 'Ajudante'}</small>
          <button className="link" onClick={(e) => { e.stopPropagation(); trocarTema() }} title="Trocar o tema">{TEMAS[tema]}</button>
          <button className="link" onClick={sair}>Sair</button>
        </div>
      </nav>
      <main id="conteudo" className="conteudo" key={loc.pathname}>
        {erroPerfil && <Aviso tipo="erro">{mensagemErro(erroPerfil)}</Aviso>}
        <Suspense fallback={<Carregando />}>
        <Routes>
          <Route path="/" element={<Painel />} />
          <Route path="/vendas" element={<Vendas />} />
          <Route path="/importar-vendas" element={<ImportarVendas />} />
          <Route path="/produtos" element={<Produtos />} />
          <Route path="/estoque" element={<Estoque />} />
          <Route path="/anuncios" element={<Anuncios />} />
          <Route path="/exportar" element={<ExportarPlanilhas />} />
          <Route path="/ajuda" element={<Ajuda />} />
          <Route path="/ajuda/:topico" element={<Ajuda />} />
          {ehDono && (
            <>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/precificacao" element={<Precificacao />} />
              <Route path="/reposicao" element={<Reposicao />} />
              <Route path="/conexoes" element={<Conexoes />} />
              <Route path="/compras" element={<Compras />} />
              <Route path="/analise-compras" element={<AnaliseCompras />} />
              <Route path="/desempenho" element={<Desempenho />} />
              <Route path="/comparador" element={<ComparadorPrecos />} />
              <Route path="/ocorrencias" element={<Ocorrencias />} />
              <Route path="/ofertas" element={<OfertasAliExpress />} />
              <Route path="/aliexpress" element={<ImportarAliExpress />} />
              <Route path="/fornecedores" element={<Fornecedores />} />
              <Route path="/financeiro" element={<Financeiro />} />
              <Route path="/relatorios" element={<Relatorios />} />
              <Route path="/configuracoes" element={<Configuracoes />} />
              <Route path="/importacao-inicial" element={<ImportacaoInicial />} />
            </>
          )}
          <Route path="*" element={perfil || erroPerfil ? <Navigate to="/" /> : <Carregando />} />
        </Routes>
        </Suspense>
      </main>
      <nav className="barra-inferior" aria-label="Atalhos">
        {BARRA.filter(([, , , soDono]) => !soDono || ehDono).map(([para, nome, icone]) => (
          <NavLink key={para} to={para} end={para === '/'}><span aria-hidden>{icone}</span>{nome}</NavLink>
        ))}
        <button onClick={() => setMenuAberto(true)} aria-label="Abrir menu completo"><span aria-hidden>☰</span>Menu</button>
      </nav>
    </div>
  )
}

function Portao() {
  const { sessao } = useAuth()
  if (sessao === undefined) return <Carregando texto="Abrindo…" />
  if (!sessao) return <Login />
  return <Layout />
}

export default function App() {
  if (!configurado) return <Configurar />
  return (
    <AuthProvider>
      <Portao />
    </AuthProvider>
  )
}
