/*
 * Shared Property Inspector logic: the "Pair with YTM Desktop" section that every action shows.
 *
 * The inspector is a web page, and YTM Desktop's local API refuses requests that carry a browser Origin, so the
 * inspector never talks to the app itself. It asks the plugin worker (plain Node) to run the handshake and shows the
 * result. No token ever passes through this page: the worker stores it (Windows DPAPI) and uses it directly.
 *
 * Built with DOM APIs only (no innerHTML), so nothing received from the plugin is ever parsed as markup.
 */
;(function () {
  var root = document.getElementById('pairing-root')
  if (!root || !window.SDPIComponents) return
  var client = window.SDPIComponents.streamDeckClient

  var TEXT = {
    connected: 'Connected to YTM Desktop',
    waiting: 'Waiting for your approval in YTM Desktop…',
    offline: 'YTM Desktop is not running',
    unpaired: 'Not paired yet',
    denied: 'Pairing was denied',
    rejected: 'YTM Desktop no longer accepts the saved pairing'
  }
  var COLOR = { connected: '#3ddc84', waiting: '#f5b942', offline: '#8d8ca1', unpaired: '#8d8ca1', denied: '#ff5a6e', rejected: '#ff5a6e' }

  function el(tag, props, children) {
    var node = document.createElement(tag)
    Object.keys(props || {}).forEach(function (k) {
      if (k === 'text') node.textContent = props[k]
      else node.setAttribute(k, props[k])
    })
    ;(children || []).forEach(function (c) {
      node.appendChild(c)
    })
    return node
  }

  var dot = el('span', { style: 'display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px;background:#8d8ca1' })
  var label = el('span', { text: TEXT.unpaired })
  var detail = el('div', { style: 'margin-top:4px;font-size:11px;color:#9a9aa8' })
  var statusRow = el('sdpi-item', { label: 'Status' }, [el('div', {}, [el('div', { style: 'display:flex;align-items:center' }, [dot, label]), detail])])

  var pairButton = el('sdpi-button', { text: 'Pair with YTM Desktop' })
  pairButton.addEventListener('click', function () {
    window.SDPIComponents.streamDeckClient.getGlobalSettings().then(function (s) {
      client.send('sendToPlugin', { event: 'pair', port: s && s.port ? Number(s.port) : undefined })
    })
  })
  var pairRow = el('sdpi-item', {}, [pairButton])
  var hint = el('sdpi-item', {}, [
    el('sdpi-note', {
      text: 'Click Pair, then choose Allow in the window that opens in YTM Desktop. Check that the code matches. No token to copy.'
    })
  ])

  var forget = el('sdpi-button', { text: 'Forget saved pairing' })
  forget.addEventListener('click', function () {
    client.send('sendToPlugin', { event: 'forget' })
  })
  var advanced = el('details', { style: 'margin:6px 0 10px 0' }, [
    el('summary', { text: 'Advanced / Manual token', style: 'cursor:pointer;color:#9a9aa8;padding:4px 0' }),
    el('sdpi-item', { label: 'Host' }, [el('sdpi-textfield', { setting: 'host', global: '', placeholder: '127.0.0.1' })]),
    el('sdpi-item', { label: 'Port' }, [el('sdpi-textfield', { setting: 'port', global: '', placeholder: '26538', pattern: '[0-9]{4,5}' })]),
    el('sdpi-item', { label: 'Token' }, [el('sdpi-password', { setting: 'token', global: '', placeholder: 'Only for manual setups' })]),
    el('sdpi-item', {}, [forget]),
    el('sdpi-item', {}, [
      el('sdpi-note', { text: 'A token typed here overrides the paired one. Copy it from YTM Desktop: Settings, Devices & Integrations, Stream Deck.' })
    ])
  ])

  ;[statusRow, pairRow, hint, advanced].forEach(function (n) {
    root.appendChild(n)
  })

  function render(view) {
    var state = view && TEXT[view.state] ? view.state : 'unpaired'
    dot.style.background = COLOR[state]
    label.textContent = TEXT[state] + (state === 'waiting' && view.code ? '  ·  code ' + String(view.code).replace(/[^0-9]/g, '') : '')
    var note = ''
    if (state === 'connected') note = view.encrypted === true ? 'Token stored with Windows encryption (DPAPI).' : view.encrypted === false ? 'Windows encryption was unavailable; the token is stored unencrypted.' : ''
    else if (typeof view.message === 'string') note = view.message.slice(0, 160)
    detail.textContent = note
    pairButton.disabled = state === 'waiting'
  }

  client.sendToPropertyInspector.subscribe(function (ev) {
    var p = ev && ev.payload
    if (p && p.event === 'pairStatus') render(p)
  })
  client.send('sendToPlugin', { event: 'getPairStatus' })
})()
