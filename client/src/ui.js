// ─── Shared UI helpers: toasts, dialogs, number tweens, effects ──────────────
// Replaces the browser's alert()/confirm() with styled, non-blocking versions.

export const reducedMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

// ─── Toasts ──────────────────────────────────────────────────────────────────
function toastHost() {
  let host = document.getElementById('toast-host')
  if (!host) {
    host = document.createElement('div')
    host.id = 'toast-host'
    host.setAttribute('aria-live', 'polite')
    document.body.appendChild(host)
  }
  return host
}

/** type: 'info' | 'success' | 'error' | 'warn' */
export function toast(message, type = 'info', ms = 2600) {
  const icons = { info: 'ℹ', success: '✔', error: '✖', warn: '⚠' }
  const el = document.createElement('div')
  el.className = `toast toast-${type}`
  el.innerHTML = `<span class="toast-icon">${icons[type] ?? ''}</span><span>${esc(message)}</span>`
  toastHost().appendChild(el)
  const close = () => {
    el.classList.add('toast-out')
    setTimeout(() => el.remove(), 250)
  }
  el.addEventListener('click', close)
  setTimeout(close, ms)
}

// ─── Confirm dialog (returns a Promise<boolean>) ─────────────────────────────
export function confirmDialog({
  title = 'SICHER?', text = '', confirmLabel = 'OK', cancelLabel = 'ABBRECHEN', danger = false
} = {}) {
  return new Promise(resolve => {
    const overlay = document.createElement('div')
    overlay.className = 'modal-overlay'
    overlay.innerHTML = `
      <div class="modal-box ${danger ? 'modal-danger' : ''}" role="dialog" aria-modal="true">
        <div class="modal-title">${esc(title)}</div>
        ${text ? `<div class="modal-text">${esc(text)}</div>` : ''}
        <div class="modal-actions">
          <button class="btn btn-ghost"  data-act="cancel">${esc(cancelLabel)}</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${esc(confirmLabel)}</button>
        </div>
      </div>`
    document.body.appendChild(overlay)

    const prevKeys = document.onkeydown
    const done = ok => {
      document.onkeydown = prevKeys
      overlay.classList.add('modal-out')
      setTimeout(() => overlay.remove(), 200)
      resolve(ok)
    }
    // Capture keys while open so game shortcuts don't fire underneath
    document.onkeydown = e => {
      e.preventDefault()
      if (e.key === 'Escape') done(false)
      if (e.key === 'Enter')  done(true)
    }
    overlay.addEventListener('click', e => {
      if (e.target === overlay) return done(false)
      const act = e.target.closest('[data-act]')?.dataset.act
      if (act) done(act === 'ok')
    })
    overlay.querySelector('[data-act="ok"]').focus()
  })
}

// ─── Number tween (e.g. score counting down) ────────────────────────────────
export function animateNumber(el, from, to, duration = 450) {
  if (!el || from === to || reducedMotion()) { if (el) el.textContent = to; return }
  const start = performance.now()
  const step = now => {
    const t = Math.min(1, (now - start) / duration)
    const eased = 1 - Math.pow(1 - t, 3)
    el.textContent = Math.round(from + (to - from) * eased)
    if (t < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

// ─── Floating "-60" popup above an element ───────────────────────────────────
export function popText(anchorEl, text, cls = '') {
  if (!anchorEl) return
  const r = anchorEl.getBoundingClientRect()
  const el = document.createElement('div')
  el.className = `pop-text ${cls}`
  el.textContent = text
  el.style.left = `${r.left + r.width / 2}px`
  el.style.top  = `${r.top + r.height / 2}px`
  document.body.appendChild(el)
  setTimeout(() => el.remove(), 1100)
}

// ─── Full-screen colour flash ────────────────────────────────────────────────
export function flashScreen(color = 'var(--red)') {
  if (reducedMotion()) return
  const el = document.createElement('div')
  el.className = 'screen-flash'
  el.style.setProperty('--flash', color)
  document.body.appendChild(el)
  setTimeout(() => el.remove(), 600)
}

// ─── 180 celebration ─────────────────────────────────────────────────────────
export function show180(playerName) {
  const el = document.createElement('div')
  el.className = 'max-overlay'
  el.innerHTML = `
    <div class="max-rays"></div>
    <div class="max-content">
      <div class="max-number">180</div>
      <div class="max-sub">ONE HUNDRED AND EIGHTY!</div>
      <div class="max-name">${esc(playerName)}</div>
    </div>`
  document.body.appendChild(el)
  el.addEventListener('click', () => el.remove())
  setTimeout(() => el.classList.add('max-out'), 1500)
  setTimeout(() => el.remove(), 1900)
}
