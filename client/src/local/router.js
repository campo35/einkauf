// Kleiner Router mit Express-kompatibler Schnittstelle (get/post/patch/delete, :parameter, Middleware-Kette,
// req.get/res.json/res.status). So lassen sich die Server-Routen unverändert im Browser registrieren.
function compile(path) {
  const keys = [];
  const src = path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\/\*$/, '(?:/.*)?').replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; });
  return { re: new RegExp(`^${src}/?$`), keys };
}

function makeRes() {
  const res = {
    statusCode: 200, headers: {}, body: undefined, finished: false,
    status(c) { res.statusCode = c; return res; },
    setHeader(k, v) { res.headers[k] = String(v); return res; },
    set(k, v) { return res.setHeader(k, v); },
    json(o) { res.body = o === undefined ? null : o; res.finished = true; return res; },
    send(x) { res.body = x; res.finished = true; return res; },
    end() { res.finished = true; return res; },
  };
  return res;
}

export function createRouter() {
  const routes = [];
  const add = (method) => (path, ...handlers) => { routes.push({ method, ...compile(path), handlers }); };
  const router = { get: add('GET'), post: add('POST'), patch: add('PATCH'), delete: add('DELETE'), put: add('PUT'), all: add('*') };

  /** Führt die passende Route aus und liefert { status, headers, body } */
  router.handle = async ({ method, path, query = {}, headers = new Headers(), body }) => {
    const res = makeRes();
    for (const r of routes) {
      if (r.method !== '*' && r.method !== method) continue;
      const m = path.match(r.re);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      const req = { method, path, url: path, params, query, body, headers, get: (name) => headers.get(name) ?? undefined, ip: 'local' };
      for (const h of r.handlers) {
        let nextCalled = false, nextErr = null;
        const ret = h(req, res, (e) => { nextCalled = true; nextErr = e || null; });
        if (ret && typeof ret.then === 'function') await ret;
        if (nextErr) throw nextErr;
        if (!nextCalled) break;
      }
      if (!res.finished) throw new Error(`Route ${method} ${path} hat nicht geantwortet.`);
      return { status: res.statusCode, headers: res.headers, body: res.body };
    }
    return { status: 404, body: { error: 'Unbekannte Schnittstelle.' } };
  };
  return router;
}
