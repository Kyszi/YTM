import { createConnection } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { BODY_LIMIT, HttpError, MiniApp } from '../src/plugins/stream-deck-api/mini-http'

let app: MiniApp | null = null
afterEach(async () => {
  await app?.close()
  app = null
})

async function start(): Promise<{ base: string; port: number }> {
  app = new MiniApp()
  app.setErrorHandler((err, _req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500
    reply.code(status).send({ error: status === 500 ? 'Internal error' : err.message })
  })
  app.register(
    (scope) => {
      scope.get('/', async () => ({ root: true }))
      scope.get('/echo', async (req) => ({ query: req.query }))
      scope.post('/body', async (req) => ({ got: req.body }))
      scope.post('/boom', async () => {
        throw new Error('secret internal detail /etc/passwd')
      })
      scope.post('/bad', async () => {
        throw new HttpError(400, 'nope')
      })
      scope.get('/silent', async () => undefined)
    },
    { prefix: '/api' }
  )
  await app.listen({ host: '127.0.0.1', port: 0 })
  const port = (app.server.address() as { port: number }).port
  return { base: `http://127.0.0.1:${port}`, port }
}

const JSON_HEADERS = { 'content-type': 'application/json' }

describe('MiniApp (the loopback API\'s HTTP layer)', () => {
  it('routes by method and exact path, with and without the trailing slash on the root', async () => {
    const { base } = await start()
    expect(await (await fetch(`${base}/api/`)).json()).toEqual({ root: true })
    expect(await (await fetch(`${base}/api`)).json()).toEqual({ root: true })
    expect((await fetch(`${base}/api/nope`)).status).toBe(404)
    expect((await fetch(`${base}/api/body`)).status).toBe(404) // wrong method = no route
    expect((await fetch(`${base}/api/echo/extra`)).status).toBe(404)
    expect((await fetch(`${base}/api/ECHO`)).status).toBe(404)
  })

  it('parses the query string and ignores a malformed one', async () => {
    const { base } = await start()
    expect(await (await fetch(`${base}/api/echo?a=1&b=two%20words&a=ignored`)).json()).toEqual({ query: { a: '1', b: 'two words' } })
    expect((await fetch(`${base}/api/echo?%E0%A4%A`)).status).toBe(200)
  })

  it('JSON bodies: parsed, empty means {}, malformed is 400, other content types are 415', async () => {
    const { base } = await start()
    const post = (body: string | undefined, headers: Record<string, string> = JSON_HEADERS) => fetch(`${base}/api/body`, { method: 'POST', headers, body })
    expect(await (await post('{"a":1}')).json()).toEqual({ got: { a: 1 } })
    expect(await (await post(undefined)).json()).toEqual({ got: {} })
    expect(await (await post('   ')).json()).toEqual({ got: {} })
    expect((await post('{oops')).status).toBe(400)
    expect((await post('{"a":1}', { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await post('a=1', { 'content-type': 'application/x-www-form-urlencoded' })).status).toBe(415)
    expect((await post('{"a":1}', { 'content-type': 'application/json; charset=utf-8' })).status).toBe(200)
  })

  it('refuses a body over the limit, and keeps serving afterwards', async () => {
    const { base } = await start()
    const exactly = JSON.stringify({ pad: 'x'.repeat(BODY_LIMIT - 20) })
    expect((await fetch(`${base}/api/body`, { method: 'POST', headers: JSON_HEADERS, body: exactly })).status).toBe(200)
    const tooBig = JSON.stringify({ pad: 'x'.repeat(BODY_LIMIT + 10) })
    const refused = await fetch(`${base}/api/body`, { method: 'POST', headers: JSON_HEADERS, body: tooBig }).then((r) => r.status, () => 'dropped')
    expect([413, 'dropped']).toContain(refused) // answered 413 or the connection was cut: never accepted
    expect((await fetch(`${base}/api/`)).status).toBe(200)
  })

  it('in-process inject enforces the same limit', async () => {
    await start()
    const res = await app!.inject({ method: 'POST', url: '/api/body', headers: JSON_HEADERS, payload: 'x'.repeat(BODY_LIMIT + 1) })
    expect(res.statusCode).toBe(413)
  })

  it('maps errors without leaking internals', async () => {
    const { base } = await start()
    const boom = await fetch(`${base}/api/boom`, { method: 'POST' })
    expect(boom.status).toBe(500)
    const text = await boom.text()
    expect(text).toBe('{"error":"Internal error"}')
    expect(text).not.toContain('passwd')
    const bad = await fetch(`${base}/api/bad`, { method: 'POST' })
    expect(bad.status).toBe(400)
    expect(await bad.json()).toEqual({ error: 'nope' })
  })

  it('a handler that answers nothing is a 500, never a hung request', async () => {
    const { base } = await start()
    expect((await fetch(`${base}/api/silent`)).status).toBe(500)
  })

  it('a pre-handler hook can answer first, and then no route runs', async () => {
    app = new MiniApp()
    let ran = false
    app.addHook('onRequest', (req, reply) => {
      if (req.headers['x-block']) return reply.code(401).send({ error: 'blocked' })
    })
    app.register((scope) => scope.get('/x', async () => ((ran = true), { ok: true })), { prefix: '/api' })
    expect((await app.inject({ method: 'GET', url: '/api/x', headers: { 'x-block': '1' } })).statusCode).toBe(401)
    expect(ran).toBe(false)
    expect((await app.inject({ method: 'GET', url: '/api/x' })).statusCode).toBe(200)
  })

  it('sets safe response headers and always answers JSON', async () => {
    const { base } = await start()
    const res = await fetch(`${base}/api/`)
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('access-control-allow-origin')).toBeNull() // never any CORS header
  })

  it('survives garbage on the socket and an abrupt disconnect', async () => {
    const { base, port } = await start()
    await new Promise<void>((resolve) => {
      const s = createConnection(port, '127.0.0.1', () => {
        s.write('GARBAGE\r\n\r\n')
      })
      s.on('data', () => undefined)
      s.on('close', () => resolve())
      s.on('error', () => resolve())
      setTimeout(() => s.destroy(), 300)
    })
    await new Promise<void>((resolve) => {
      const s = createConnection(port, '127.0.0.1', () => {
        s.write('POST /api/body HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 500\r\n\r\n{"half":')
        s.destroy() // vanishes mid-body
        resolve()
      })
      s.on('error', () => resolve())
    })
    expect((await fetch(`${base}/api/`)).status).toBe(200)
  })

  it('close() ends open connections so the server can really stop', async () => {
    const { port } = await start()
    const socket = createConnection(port, '127.0.0.1')
    await new Promise<void>((r) => socket.on('connect', () => r()))
    await app!.close()
    expect(app!.server.listening).toBe(false)
    socket.destroy()
  })
})
