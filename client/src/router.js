// Hash-based router.
// Routes are defined as { path, render } where render(params) returns an HTML string
// and optionally calls mount(el) for event binding after insertion into the DOM.

const routes = []

export function addRoute(path, handler) {
  routes.push({ path, handler })
}

function matchRoute(hash) {
  const path = hash.replace(/^#/, '') || '/'
  for (const route of routes) {
    if (route.path instanceof RegExp) {
      const m = path.match(route.path)
      if (m) return { handler: route.handler, params: m.groups ?? {} }
    }
    if (route.path === path) {
      return { handler: route.handler, params: {} }
    }
  }
  return null
}

export function navigate(path) {
  window.location.hash = path
}

// Move the persistent Spotify bar to match the on-page placeholder (home)
// or shrink it to a fixed corner widget (all other pages).
let spotifyHome = false

function snapToPlaceholder(bar, animate) {
  const placeholder = document.getElementById('spotify-placeholder')
  if (!placeholder) return
  const r = placeholder.getBoundingClientRect()
  if (!animate) bar.classList.add('no-transition')
  bar.style.top    = r.top  + 'px'
  bar.style.left   = r.left + 'px'
  bar.style.width  = r.width + 'px'
  bar.style.height = r.height + 'px'
  bar.style.bottom = 'auto'
  bar.style.right  = 'auto'
  if (!animate) requestAnimationFrame(() => bar.classList.remove('no-transition'))
}

function positionSpotifyBar(isHome) {
  const bar = document.getElementById('spotify-bar')
  if (!bar) return
  spotifyHome = isHome

  if (isHome) {
    snapToPlaceholder(bar, true)
    bar.classList.remove('spotify-floating')
  } else {
    bar.style.top    = 'auto'
    bar.style.left   = 'auto'
    bar.style.width  = '300px'
    bar.style.height = '114px'
    bar.style.bottom = '0'
    bar.style.right  = '0'
    bar.classList.add('spotify-floating')
  }
}

// Keep the bar glued to its placeholder while scrolling / resizing on home
function followPlaceholder() {
  if (!spotifyHome) return
  const bar = document.getElementById('spotify-bar')
  if (bar) snapToPlaceholder(bar, false)
}
window.addEventListener('scroll', followPlaceholder, { passive: true })
window.addEventListener('resize', followPlaceholder)
// Layout shifts (web fonts loading, cards collapsing) also move the placeholder
document.fonts?.ready.then(followPlaceholder)
if ('ResizeObserver' in window) {
  new ResizeObserver(followPlaceholder).observe(document.getElementById('app') ?? document.body)
}

export function initRouter(appEl) {
  async function render() {
    const hash = window.location.hash || '#/'
    const match = matchRoute(hash)
    const isHome = (hash === '#/' || hash === '#' || hash === '')

    // Highlight active nav link (game/training count as PLAY)
    const path = hash.replace('#', '') || '/'
    const section = /^\/(game|training)\//.test(path) ? '/' : path
    document.querySelectorAll('.nav-link').forEach(a => {
      a.classList.toggle('active', a.dataset.route === section)
    })
    document.onkeydown = null
    window.scrollTo({ top: 0 })

    if (!match) {
      appEl.innerHTML = `
        <div class="empty-state anim-fade-in">
          <div class="empty-icon">🎯</div>
          <div class="pixel-font text-red">404 — DANEBEN!</div>
          <div class="mt-3">Diese Seite gibt es nicht.</div>
          <a class="btn btn-primary mt-5" href="#/">⌂ ZUR STARTSEITE</a>
        </div>`
      positionSpotifyBar(false)
      return
    }

    appEl.innerHTML = `<div class="loading">LOADING</div>`
    try {
      await match.handler(appEl, match.params)
      // After the page has rendered, position the Spotify bar
      // (small delay so the placeholder is in the DOM and has its final size)
      // (and once more after the entrance animations have settled)
      setTimeout(() => positionSpotifyBar(isHome), 60)
      if (isHome) setTimeout(followPlaceholder, 650)
    } catch (err) {
      console.error(err)
      appEl.innerHTML = `
        <div class="empty-state anim-fade-in">
          <div class="empty-icon">⚠</div>
          <div class="pixel-font text-red">FEHLER</div>
          <div class="mt-3">${String(err.message).replace(/</g, '&lt;')}</div>
          <a class="btn btn-primary mt-5" href="#/">⌂ ZUR STARTSEITE</a>
        </div>`
      positionSpotifyBar(false)
    }
  }

  window.addEventListener('hashchange', render)
  render()
}
