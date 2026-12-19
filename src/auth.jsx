import { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from './supabase'

const Ctx = createContext(null)

export function AuthProvider({ children }) {
  const [sessao, setSessao] = useState(undefined)
  const [perfil, setPerfil] = useState(null)
  const [erroPerfil, setErroPerfil] = useState(null)

  useEffect(() => {
    supabase.auth.getSession().then(({ data, error }) => setSessao(error ? null : data.session)).catch(() => setSessao(null))
    // renovação de token troca o objeto da sessão; só atualizamos quando muda o usuário ou ele sai
    const { data: sub } = supabase.auth.onAuthStateChange((evento, s) => {
      if (evento === 'SIGNED_OUT') { setSessao(null); return }
      setSessao((atual) => (atual && s && atual.user.id === s.user.id && evento === 'TOKEN_REFRESHED' ? atual : s))
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!sessao) { setPerfil(null); setErroPerfil(null); return }
    let ativo = true
    setErroPerfil(null)
    supabase.from('perfis').select('*').eq('id', sessao.user.id).maybeSingle().then(({ data, error }) => {
      if (!ativo) return
      if (error) setErroPerfil(error)
      else if (!data) setErroPerfil({ message: 'Could not find the table perfis' })
      setPerfil(data)
    })
    return () => { ativo = false }
  }, [sessao?.user?.id])  // eslint-disable-line react-hooks/exhaustive-deps

  const valor = {
    sessao,
    perfil,
    erroPerfil,
    ehDono: perfil?.papel === 'dono',
    sair: () => supabase.auth.signOut(),
  }
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>
}

export const useAuth = () => useContext(Ctx)
