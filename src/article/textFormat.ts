// Texte de l'article modifiable à la main sur téléphone : le HTML du corps est présenté dans un format simple,
// puis reconverti en HTML à la republication.
//   ligne vide = nouveau paragraphe ; « ## » = intertitre ; « > » = citation ; « - » = liste ; « 1. » = liste numérotée ;
//   **gras**, *italique*, [texte](https://lien) ; un bloc commençant par « < » est gardé tel quel (HTML).

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const attr = (s: string) => esc(s).replace(/"/g, '&quot;')

/** Mise en forme dans une ligne : gras, italique, liens. */
function inline(s: string): string {
  return esc(s)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, t: string, u: string) => `<a href="${attr(u.replace(/&amp;/g, '&'))}">${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
}

export function textToHtml(text: string): string {
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/).map(b => b.trim()).filter(Boolean)
  const out: string[] = []
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim())
    if (block.startsWith('<')) { out.push(block); continue }
    if (lines.every(l => /^[-•]\s+/.test(l))) { out.push('<ul>' + lines.map(l => `<li>${inline(l.replace(/^[-•]\s+/, ''))}</li>`).join('') + '</ul>'); continue }
    if (lines.every(l => /^\d+[.)]\s+/.test(l))) { out.push('<ol>' + lines.map(l => `<li>${inline(l.replace(/^\d+[.)]\s+/, ''))}</li>`).join('') + '</ol>'); continue }
    if (lines.every(l => l.startsWith('>'))) {
      out.push('<blockquote><p>' + lines.map(l => inline(l.replace(/^>\s?/, ''))).join('<br>') + '</p></blockquote>'); continue
    }
    const rest = [...lines]
    while (rest.length && /^#{2,3}\s+/.test(rest[0])) {
      const l = rest.shift()!
      const level = l.startsWith('###') ? 3 : 2
      out.push(`<h${level}>${inline(l.replace(/^#{2,3}\s+/, ''))}</h${level}>`)
    }
    if (rest.length) out.push(`<p>${rest.map(inline).join('<br>')}</p>`)
  }
  return out.join('\n')
}

/** Contenu d'une ligne (gras, italique, liens, retours à la ligne). */
function inlineText(node: Node): string {
  let s = ''
  node.childNodes.forEach(n => {
    if (n.nodeType === Node.TEXT_NODE) { s += (n.textContent ?? '').replace(/\s+/g, ' '); return }
    if (n.nodeType !== Node.ELEMENT_NODE) return
    const el = n as Element
    const tag = el.tagName.toLowerCase()
    const inner = inlineText(el)
    if (tag === 'br') s += '\n'
    else if (tag === 'strong' || tag === 'b') s += inner.trim() ? `**${inner}**` : inner
    else if (tag === 'em' || tag === 'i') s += inner.trim() ? `*${inner}*` : inner
    else if (tag === 'a' && el.getAttribute('href')) s += `[${inner}](${el.getAttribute('href')})`
    else s += inner
  })
  return s
}

export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  const out: string[] = []
  const lines = (s: string) => s.split('\n').map(l => l.trim()).join('\n').trim()
  doc.body.childNodes.forEach(n => {
    if (n.nodeType === Node.TEXT_NODE) { const t = (n.textContent ?? '').trim(); if (t) out.push(t); return }
    if (n.nodeType !== Node.ELEMENT_NODE) return
    const el = n as Element
    const tag = el.tagName.toLowerCase()
    if (tag === 'p') { const t = lines(inlineText(el)); if (t) out.push(t) }
    else if (/^h[1-6]$/.test(tag)) out.push((tag === 'h3' ? '### ' : '## ') + inlineText(el).trim())
    else if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(el.children).filter(c => c.tagName.toLowerCase() === 'li')
      out.push(items.map((li, i) => (tag === 'ol' ? `${i + 1}. ` : '- ') + inlineText(li).replace(/\s*\n\s*/g, ' ').trim()).join('\n'))
    } else if (tag === 'blockquote') {
      const parts = Array.from(el.querySelectorAll('p')).map(p => lines(inlineText(p)))
      const t = parts.length ? parts.join('\n') : lines(inlineText(el))
      out.push(t.split('\n').map(l => `> ${l}`).join('\n'))
    } else out.push(el.outerHTML) // élément particulier (tableau, image…) : gardé tel quel
  })
  return out.join('\n\n')
}
