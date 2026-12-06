// Celular com o Chrome em "Site para computador" (ou o app instalado herdando isso):
// a página é desenhada com ~1000 px de largura e fica minúscula, com o menu lateral aberto.
// Aqui detectamos esse caso, ampliamos a página para a largura real da tela e ativamos
// as regras de celular do CSS (as @media max-width), que o navegador não ativaria sozinho.

const ESTILO_ID = 'modo-celular-regras'

function larguraRealDaTela() {
  const s = window.screen || {}
  return Math.min(s.width || 0, s.height || 0) || 0
}

function emModoComputadorNoCelular() {
  const toque = window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0
  const tela = larguraRealDaTela()
  return toque && tela > 0 && tela <= 600 && window.innerWidth > tela * 1.3
}

function regrasParaLargura(largura) {
  const partes = []
  for (const folha of document.styleSheets) {
    let regras
    try { regras = folha.cssRules } catch { continue }
    if (!regras) continue
    for (const r of regras) {
      if (r.type !== CSSRule.MEDIA_RULE) continue
      const m = /max-width:\s*(\d+)px/.exec(r.conditionText || r.media?.mediaText || '')
      if (!m || /min-width/.test(r.conditionText || '')) continue
      if (largura <= Number(m[1])) for (const inner of r.cssRules) partes.push(inner.cssText)
    }
  }
  return partes.join('\n')
}

function aplicar() {
  const html = document.documentElement
  const antigo = document.getElementById(ESTILO_ID)
  if (!emModoComputadorNoCelular()) {
    html.style.zoom = ''
    html.classList.remove('modo-celular')
    antigo?.remove()
    return
  }
  // largura útil da janela (sem zoom) dividida pela largura do celular
  html.style.zoom = ''
  const zoom = window.innerWidth / (window.screen.width || larguraRealDaTela())
  html.style.zoom = String(zoom)
  html.classList.add('modo-celular')
  const css = regrasParaLargura(window.innerWidth / zoom)
  const el = antigo || Object.assign(document.createElement('style'), { id: ESTILO_ID })
  el.textContent = css
  if (!antigo) document.head.appendChild(el)
}

export function iniciarModoCelular() {
  window.__modoCelular = aplicar
  aplicar()
  window.addEventListener('load', aplicar)
  window.addEventListener('resize', () => { clearTimeout(window.__mcT); window.__mcT = setTimeout(aplicar, 150) })
}
