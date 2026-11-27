// Sollu, the talking capsule. Same drawing as docs/design/brand.html (states: idle, listening, thinking, happy).
// <div data-mascot="idle" data-size="200"></div>
(() => {
  const C = { ink: '#211A16', mar: '#F4A62A', soft: '#FCE7BF', terra: '#E2603A', vink: '#6E4A9E' }
  let n = 0
  function svg(state) {
    const id = 'mL' + (n++)
    const body = `<defs><clipPath id="${id}"><rect x="0" y="0" width="60" height="120"/></clipPath></defs>
      <path d="M30 78 L20 100 L50 80 Z" fill="${C.mar}" stroke="${C.ink}" stroke-width="3" stroke-linejoin="round"/>
      <rect x="8" y="16" width="104" height="66" rx="33" fill="${C.soft}" stroke="${C.ink}" stroke-width="3"/>
      <rect x="9.5" y="17.5" width="101" height="63" rx="31.5" fill="${C.mar}" clip-path="url(#${id})"/>
      <path d="M60 17.5 V80.5" stroke="${C.ink}" stroke-width="2" opacity=".35"/>
      <path d="M24 34 Q 30 26 40 25" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".6"/>`
    const cheeks = `<circle cx="36" cy="58" r="5" fill="${C.terra}" opacity=".35"/><circle cx="84" cy="58" r="5" fill="${C.terra}" opacity=".35"/>`
    let face = ''
    if (state === 'idle') face = `<circle cx="47" cy="45" r="4.5" fill="${C.ink}"/><circle cx="73" cy="45" r="4.5" fill="${C.ink}"/><path d="M52 57 Q60 64 68 57" stroke="${C.ink}" stroke-width="3" fill="none" stroke-linecap="round"/>` + cheeks
    if (state === 'listening') face = `<circle cx="47" cy="42" r="4.5" fill="${C.ink}"/><circle cx="73" cy="42" r="4.5" fill="${C.ink}"/>` +
      [6, 12, 18, 11, 7].map((h, i) => `<rect class="bar" style="--i:${i}" x="${49 + i * 5}" y="${59 - h / 2}" width="3" height="${h}" rx="1.5" fill="${C.ink}"/>`).join('') +
      `<path d="M116 38 q6 11 0 22" stroke="${C.vink}" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M106 42 q4 7 0 14" stroke="${C.vink}" stroke-width="3" fill="none" stroke-linecap="round" opacity=".6"/>` + cheeks
    if (state === 'thinking') face = `<circle cx="51" cy="43" r="4.5" fill="${C.ink}"/><circle cx="77" cy="43" r="4.5" fill="${C.ink}"/><path d="M53 59 H67" stroke="${C.ink}" stroke-width="3" stroke-linecap="round"/>
      <circle cx="96" cy="10" r="3" fill="${C.ink}"/><circle cx="105" cy="6" r="3" fill="${C.ink}" opacity=".6"/><circle cx="114" cy="3" r="3" fill="${C.ink}" opacity=".3"/>` + cheeks
    if (state === 'happy') face = `<path d="M42 47 Q47 39 52 47" stroke="${C.ink}" stroke-width="3.2" fill="none" stroke-linecap="round"/><path d="M68 47 Q73 39 78 47" stroke="${C.ink}" stroke-width="3.2" fill="none" stroke-linecap="round"/>
      <path d="M49 55 Q60 69 71 55 Z" fill="${C.ink}"/><path d="M106 12 l2 6 6 2 -6 2 -2 6 -2 -6 -6 -2 6 -2z" fill="${C.mar}" stroke="${C.ink}" stroke-width="1.5"/>` + cheeks
    return `<svg viewBox="0 -2 122 106" overflow="visible" aria-hidden="true">${body}${face}</svg>`
  }
  document.querySelectorAll('[data-mascot]').forEach(el => {
    el.innerHTML = svg(el.dataset.mascot || 'idle')
    const s = +el.dataset.size || 120
    el.style.width = s + 'px'; el.style.flex = 'none'
  })
})()
