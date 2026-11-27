import { createServer } from 'node:http'
import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from 'node:http'

/**
 * A deliberately small HTTP layer for the loopback control API (about 15 JSON routes). It replaces Fastify, which for
 * this job cost ~155 ms of startup, ~15 MB of memory in the main process and ~7 MB on disk (with its dependency
 * tree), and whose features (schemas, plugins, logging) were not used.
 *
 * Behaviour kept from before: JSON in / JSON out, a 16 KB body limit, an empty body is `{}`, malformed JSON is 400,
 * unknown route or method is 404, handler errors are mapped by one error handler, and a pre-handler hook can answer
 * a request before routing (the access checks). `inject()` runs a request in-process for tests, with no socket.
 */

export interface Req {
  method: string
  /** Path and query, exactly as received. */
  url: string
  path: string
  query: Record<string, string>
  headers: IncomingHttpHeaders
  body: unknown
}

export class Reply {
  statusCode = 200
  payload: unknown = undefined
  sent = false
  code(status: number): this {
    this.statusCode = status
    return this
  }
  send(payload: unknown): this {
    this.payload = payload
    this.sent = true
    return this
  }
}

export type Handler = (req: Req, reply: Reply) => unknown | Promise<unknown>
type ErrorHandler = (err: Error & { statusCode?: number }, req: Req, reply: Reply) => void
type Hook = (req: Req, reply: Reply) => unknown

export interface InjectOptions {
  method: string
  url: string
  headers?: Record<string, string>
  payload?: string
}

export interface InjectResponse {
  statusCode: number
  headers: Record<string, string>
  body: string
  json(): any
}

export const BODY_LIMIT = 16 * 1024

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string
  ) {
    super(message)
  }
}

export class MiniApp {
  readonly server: Server
  private routes = new Map<string, Handler>()
  private hooks: Hook[] = []
  private onError: ErrorHandler = (err, _req, reply) => {
    reply.code(err.statusCode && err.statusCode >= 400 ? err.statusCode : 500).send({ error: 'Internal error' })
  }

  constructor() {
    this.server = createServer((req, res) => void this.onNodeRequest(req, res))
    this.server.requestTimeout = 10_000
    this.server.headersTimeout = 5_000
    this.server.keepAliveTimeout = 5_000
    this.server.maxHeadersCount = 50
  }

  // ---------------------------------------------------------------- registration
  addHook(_name: 'onRequest', hook: Hook): void {
    this.hooks.push(hook)
  }

  setErrorHandler(handler: ErrorHandler): void {
    this.onError = handler
  }

  /** Registers routes under a prefix: `app.register((scope) => { scope.get('/x', ...) }, { prefix: '/api/v1' })`. */
  register(fn: (scope: { get(path: string, h: Handler): void; post(path: string, h: Handler): void }) => unknown, opts: { prefix?: string } = {}): void {
    const prefix = opts.prefix ?? ''
    void fn({
      get: (path, h) => {
        this.routes.set(`GET ${prefix}${path}`, h)
        if (path === '/' && prefix) this.routes.set(`GET ${prefix}`, h) // /api/v1 and /api/v1/ both work
      },
      post: (path, h) => void this.routes.set(`POST ${prefix}${path}`, h)
    })
  }

  // ---------------------------------------------------------------- dispatch
  private parseUrl(url: string): { path: string; query: Record<string, string> } {
    const i = url.indexOf('?')
    const path = i === -1 ? url : url.slice(0, i)
    const query: Record<string, string> = {}
    if (i !== -1) {
      try {
        for (const [k, v] of new URLSearchParams(url.slice(i + 1))) if (!(k in query)) query[k] = v
      } catch {
        /* a malformed query string is just an empty query */
      }
    }
    return { path, query }
  }

  /** Runs one request through hooks, routing and error handling. `rawBody` is the already-read body text. */
  async handle(method: string, url: string, headers: IncomingHttpHeaders, rawBody: string): Promise<{ status: number; payload: unknown }> {
    const { path, query } = this.parseUrl(url)
    const req: Req = { method, url, path, query, headers, body: undefined }
    const reply = new Reply()
    try {
      for (const hook of this.hooks) {
        await hook(req, reply)
        if (reply.sent) return { status: reply.statusCode, payload: reply.payload }
      }
      const handler = this.routes.get(`${method} ${path}`)
      if (!handler) return { status: 404, payload: { error: 'Not found' } }

      if (rawBody.trim() === '') req.body = {}
      else {
        if (!/^application\/json\b/i.test(String(headers['content-type'] ?? ''))) throw new HttpError(415, 'Send JSON with Content-Type: application/json')
        try {
          req.body = JSON.parse(rawBody)
        } catch {
          throw new HttpError(400, 'Invalid JSON body')
        }
      }
      const result = await handler(req, reply)
      if (!reply.sent && result !== undefined && !(result instanceof Reply)) reply.send(result)
      if (!reply.sent) reply.code(500).send({ error: 'Internal error' })
    } catch (err) {
      const fresh = new Reply()
      this.onError(err as Error & { statusCode?: number }, req, fresh)
      return { status: fresh.statusCode, payload: fresh.sent ? fresh.payload : { error: 'Internal error' } }
    }
    return { status: reply.statusCode, payload: reply.payload }
  }

  private async onNodeRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const finish = (status: number, payload: unknown): void => {
      const body = JSON.stringify(payload ?? {})
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(body),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      })
      res.end(body)
    }
    // Read the body with a hard cap: an oversized one is refused and the connection dropped.
    const chunks: Buffer[] = []
    let size = 0
    let tooBig = false
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > BODY_LIMIT) {
        tooBig = true
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('error', () => undefined)
    await new Promise<void>((resolve) => {
      req.on('end', resolve)
      req.on('close', resolve)
    })
    if (tooBig) return void (res.headersSent || finish(413, { error: 'Payload too large' }))
    const out = await this.handle(req.method ?? 'GET', req.url ?? '/', req.headers, Buffer.concat(chunks).toString('utf8'))
    if (!res.writableEnded) finish(out.status, out.payload)
  }

  // ---------------------------------------------------------------- lifecycle
  listen(opts: { host: string; port: number }): Promise<void> {
    return new Promise((resolve, reject) => {
      const onError = (err: Error): void => reject(err)
      this.server.once('error', onError)
      this.server.listen(opts.port, opts.host, () => {
        this.server.removeListener('error', onError)
        resolve()
      })
    })
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.server.listening) return resolve()
      this.server.close(() => resolve())
      this.server.closeAllConnections()
    })
  }

  // ---------------------------------------------------------------- tests
  /** In-process request (no socket). Mirrors what a client would see. */
  async inject(opts: InjectOptions): Promise<InjectResponse> {
    const headers: IncomingHttpHeaders = { host: 'localhost:80', ...Object.fromEntries(Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])) }
    const payload = opts.payload ?? ''
    if (Buffer.byteLength(payload) > BODY_LIMIT) return this.toResponse(413, { error: 'Payload too large' })
    const out = await this.handle(opts.method.toUpperCase(), opts.url, headers, payload)
    return this.toResponse(out.status, out.payload)
  }

  private toResponse(status: number, payload: unknown): InjectResponse {
    const body = JSON.stringify(payload ?? {})
    return { statusCode: status, headers: { 'content-type': 'application/json; charset=utf-8' }, body, json: () => JSON.parse(body) }
  }
}
