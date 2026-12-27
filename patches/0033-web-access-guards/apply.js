#!/usr/bin/env node
/**
 * AionDX patch 0033-web-access-guards: the server for the phone and the browser (Settings > web access), in the main process.
 *
 *   node patches\0033-web-access-guards\apply.js <extracted-asar-root> [--check]
 *
 * out/main/chunks/static-server-*.js:
 *  - Which address gets a file and which gets the app's page is decided here, by looking for the file. No address patterns are used.
 *  - A pairing request has a size limit and a time limit. /login and /logout take only POST.
 *  - The core gets requests and live connections only from the server's own page, or from a program (no Origin header).
 *  - Every request that is passed on to the core has a connection of its own, and ends with the browser's, unless it's a change that has
 *    arrived completely: the core finishes that.
 *  - An answer of the core that breaks off ends the browser's too, and the pairing's own question.
 *  - The sign-in cookie is taken back only from a browser that sent one.
 *  - Switching web access off ends every open connection. Signing out ends those of the session that is signed out.
 *
 * Built on the 2.2.2 bundles. Each anchor must be there exactly once, or nothing is written and the exit code is 1.
 * Running it again changes nothing.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const MARK = '/* AIONDX-0033 */';

const HELPERS = `${MARK}
const DX_PAIR_BODY_MAX = 16 * 1024;
const DX_PAIR_BODY_MS = 10 * 1e3;
class DxBadBody extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}
/** The app's page answers every address that is no file of its own; the files are served as they are. */
async function dxServePage(req, res, staticDir) {
  if (await dxWantsPage(req.url, staticDir)) {
    req.url = "/";
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  }
  await index.serveHandler(req, res, { public: staticDir });
}
/** False also for what serveHandler answers without looking for a file: a bad address, one outside the folder, and one that ends
 * in .html or /index. */
async function dxWantsPage(address, staticDir) {
  let name;
  try {
    name = decodeURIComponent(require("node:url").parse(address).pathname);
  } catch {
    return false;
  }
  const root = path.resolve(staticDir);
  const file = path.join(root, name);
  if (file !== root && !file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) {
    return false;
  }
  if (name.endsWith(".html") || name.endsWith("/index")) {
    return false;
  }
  if (path.extname(name) === "") {
    return true;
  }
  try {
    await fs.promises.lstat(file);
    return false;
  } catch (error) {
    return error.code === "ENOENT" || error.code === "ENOTDIR";
  }
}
/** The JSON of a small request. DxBadBody as soon as it's longer than \`max\` bytes, isn't there after \`ms\`, or is no JSON. */
function dxReadSmallJson(req, max, ms) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const late = setTimeout(() => {
      req.pause();
      done(reject, new DxBadBody(408, "REQUEST_TIMEOUT"));
    }, ms);
    const done = (settle, value) => {
      clearTimeout(late);
      req.off("data", onData);
      req.off("end", onEnd);
      settle(value);
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > max) {
        req.pause();
        done(reject, new DxBadBody(413, "REQUEST_TOO_LARGE"));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      try {
        done(resolve, size === 0 ? null : JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        done(reject, new DxBadBody(400, "INVALID_REQUEST"));
      }
    };
    req.on("error", (error) => done(reject, error));
    if (Number(req.headers["content-length"]) > max) {
      done(reject, new DxBadBody(413, "REQUEST_TOO_LARGE"));
      return;
    }
    req.on("data", onData);
    req.on("end", onEnd);
  });
}
/** The open connections of phones and browsers, and the core's answers on their way to them, each with its session once that is known. */
class DxVisits {
  constructor() {
    this.open = new Map();
  }
  add(connection, sessionId) {
    this.open.set(connection, sessionId);
    connection.once("close", () => this.open.delete(connection));
  }
  endAll() {
    for (const connection of [...this.open.keys()]) {
      connection.destroy();
    }
  }
  endSession(sessionId) {
    for (const [connection, id] of [...this.open]) {
      if (id !== void 0 && id === sessionId) {
        connection.destroy();
      }
    }
  }
}
/** Whether a request is from the server's own page: its Origin names the host and port the browser asked for. One without an
 * Origin is no other page's: browsers send it with every request that changes something, and with every live connection. */
function dxOwnOrigin(headers) {
  if (headers.origin === void 0) {
    return true;
  }
  let from;
  try {
    from = new URL(headers.origin);
  } catch {
    return false;
  }
  if (from.protocol !== "http:" && from.protocol !== "https:") {
    return false;
  }
  const hosts = [headers.host ?? "", ...String(headers["x-forwarded-host"] ?? "").split(",")].map((host) => host.trim());
  return hosts.some((host) => {
    if (!/^[^\\s/\\\\@?#]+$/.test(host)) {
      return false;
    }
    try {
      return new URL(from.protocol + "//" + host).host === from.host;
    } catch {
      return false;
    }
  });
}
/** The start of a live connection without its Origin line. */
function dxWithoutOrigin(bytes) {
  const end = bytes.indexOf("\\r\\n\\r\\n");
  const lines = bytes.subarray(0, end).toString("latin1").split("\\r\\n").filter((line) => !/^origin\\s*:/i.test(line));
  return Buffer.concat([Buffer.from(lines.join("\\r\\n"), "latin1"), bytes.subarray(end)]);
}
/** Joins a live connection with the core. What the visitor sends after the head goes on once the core has answered 101. Any other answer
 * is passed on, and both sides end. */
function dxJoinLive(client, port, bytes) {
  const end = bytes.indexOf("\\r\\n\\r\\n") + 4;
  client.pause();
  const upstream = net.connect({ host: "127.0.0.1", port });
  for (const socket of [client, upstream]) {
    socket.setNoDelay(true);
    socket.setKeepAlive(true);
    socket.setTimeout(0);
  }
  const tearDown = () => {
    client.destroy();
    upstream.destroy();
  };
  for (const socket of [client, upstream]) {
    socket.on("error", tearDown);
    socket.on("close", tearDown);
  }
  let answer = Buffer.alloc(0);
  const onAnswer = (chunk) => {
    answer = Buffer.concat([answer, chunk]);
    if (answer.length < 13) {
      return;
    }
    upstream.off("data", onAnswer);
    client.write(answer);
    if (answer.toString("latin1", 0, 13) === "HTTP/1.1 101 ") {
      upstream.write(bytes.subarray(end));
      upstream.pipe(client);
      client.pipe(upstream);
      return;
    }
    upstream.pipe(client);
    upstream.setTimeout(500, () => client.end(tearDown));
  };
  upstream.on("data", onAnswer);
  upstream.write(bytes.subarray(0, end));
}
const DX_OTHER_ORIGIN = "AionDX was opened under another address than the one that reached it. If there is a proxy in between, let it pass on the Host header or send X-Forwarded-Host.";
`;

const EDITS = [
  {
    name: 'helpers',
    from: 'function forwardToBackend(req, res, backendPort) {\n',
    to: HELPERS + 'function forwardToBackend(req, res, backendPort) {\n',
  },
  {
    name: 'a connection of its own for each request',
    from: '    path: req.url,\n    method: req.method,\n',
    to: '    path: req.url,\n    method: req.method,\n    agent: false,\n',
  },
  {
    name: 'and for the pairing\'s own requests',
    from: '        path: opts.path,\n        method,\n',
    to: '        path: opts.path,\n        method,\n        agent: false,\n',
  },
  {
    name: 'an answer to them that breaks off',
    from: '        const chunks = [];\n        proxyRes.on("data", (chunk) => {\n',
    to: '        const chunks = [];\n        proxyRes.on("error", reject);\n        proxyRes.on("data", (chunk) => {\n',
  },
  {
    name: 'the page\'s question whether it is signed in takes back only a cookie that came with it',
    from: '          const shouldClearCookies = !session;\n',
    to: '          const shouldClearCookies = !session && cookies[AUTH_SESSION_COOKIE] !== void 0;\n',
  },
  {
    name: 'limits of a pairing request',
    from: '        const payload = await readJsonBody(req);\n        const code = payload?.code?.trim();\n',
    to: `        let payload;
        try {
          payload = await dxReadSmallJson(req, DX_PAIR_BODY_MAX, DX_PAIR_BODY_MS);
        } catch (error) {
          if (!(error instanceof DxBadBody)) {
            throw error;
          }
          res.setHeader("connection", "close");
          res.once("finish", () => req.destroy());
          respondJson(res, error.status, { error: error.message });
          return;
        }
        const code = typeof payload?.code === "string" ? payload.code.trim() : "";
`,
  },
  {
    name: 'signing in and out is a POST',
    from: '      if (req.url.startsWith("/api/") || req.url.startsWith("/api?") || req.url === "/login" || req.url === "/logout") {\n',
    to: `      if ((req.url === "/login" || req.url === "/logout") && req.method !== "POST") {
        res.setHeader("allow", "POST");
        respondJson(res, 405, { error: "METHOD_NOT_ALLOWED" });
        return;
      }
      if (req.url.startsWith("/api/") || req.url.startsWith("/api?") || req.url === "/login" || req.url === "/logout") {
`,
  },
  {
    name: 'requests from the server\'s own page',
    from: '      if (req.url === "/auth/status" && req.method === "GET") {\n',
    to: `      if (/^\\/(?:api|auth|login|logout)(?:[/?]|$)/.test(req.url)) {
        if (!dxOwnOrigin(req.headers)) {
          respondJson(res, 403, { error: "OTHER_ORIGIN", message: DX_OTHER_ORIGIN });
          return;
        }
        delete req.headers.origin;
      }
      if (req.url === "/auth/status" && req.method === "GET") {
`,
  },
  {
    name: 'what a live connection is',
    from: 'requestHead && requestHead.method === "GET" && ',
    to: 'requestHead && requestHead.method === "GET" && /^websocket$/i.test(requestHead.headers.upgrade ?? "") && ',
  },
  {
    name: 'live connections from the server\'s own page',
    from: '      if (isWsRoute && isDesktopPairingAuth(opts.auth)) {\n',
    to: `      if (isWsRoute) {
        const head = peeked.subarray(0, peeked.indexOf("\\r\\n\\r\\n")).toString("latin1");
        if (/[\\r\\n]/.test(head.replaceAll("\\r\\n", ""))) {
          client.end("HTTP/1.1 400 Bad Request\\r\\nContent-Length: 0\\r\\nConnection: close\\r\\n\\r\\n");
          return;
        }
        if (!dxOwnOrigin(requestHead.headers)) {
          client.write(
            "HTTP/1.1 403 Forbidden\\r\\nContent-Type: text/plain; charset=utf-8\\r\\nContent-Length: 9\\r\\nConnection: close\\r\\n\\r\\nForbidden"
          );
          client.end();
          return;
        }
        peeked = dxWithoutOrigin(peeked);
      }
      if (isWsRoute && isDesktopPairingAuth(opts.auth)) {
`,
  },
  {
    name: 'a live connection starts with the core\'s 101',
    from: '      spliceToTcpEndpoint(client, target, peeked);\n',
    to: '      (isWsRoute ? dxJoinLive : spliceToTcpEndpoint)(client, target, peeked);\n',
  },
  {
    name: 'a header that comes twice',
    from: '    headers[key] = value;\n',
    to: '    headers[key] = key === "origin" && key in headers ? headers[key] + ", " + value : value;\n',
  },
  {
    name: 'the page',
    from: `      await index.serveHandler(req, res, {
        public: opts.staticDir,
        rewrites: [{ source: "**", destination: "/index.html" }],
        headers: [
          {
            source: "**/*.html",
            headers: [
              {
                key: "Cache-Control",
                value: "no-store, no-cache, must-revalidate"
              }
            ]
          }
        ]
      });
`,
    to: '      await dxServePage(req, res, opts.staticDir);\n',
  },
  {
    name: 'a request to the core ends with the browser\'s',
    from: '  req.pipe(proxy);\n',
    to: `  res.on("close", () => {
    if (req.method === "GET" || req.method === "HEAD" || !req.readableEnded) {
      proxy.destroy();
    } else if (answer) {
      answer.unpipe(res);
      answer.resume();
    }
  });
  req.pipe(proxy);
`,
  },
  {
    name: 'but a change that was sent completely is finished, and its answer is thrown away',
    from: '    res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);\n',
    to: `    answer = proxyRes;
    proxyRes.on("error", () => res.destroy());
    if (res.destroyed) {
      proxyRes.resume();
      return;
    }
    res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
`,
  },
  {
    name: 'the answer, once it is there',
    from: '  const proxy = http.request(options, (proxyRes) => {\n',
    to: '  let answer;\n  const proxy = http.request(options, (proxyRes) => {\n',
  },
  {
    name: 'the open connections',
    from: '  const http_server = http.createServer(async (req, res) => {\n',
    to: '  const dxVisits = new DxVisits();\n  const http_server = http.createServer(async (req, res) => {\n',
  },
  {
    name: 'each connection is noted',
    from: '  const tcp_server = net.createServer((client) => {\n',
    to: '  const tcp_server = net.createServer((client) => {\n    dxVisits.add(client);\n    client.on("error", () => client.destroy());\n',
  },
  {
    name: 'a live connection with its session',
    from: '          client.end();\n          return;\n        }\n      }\n',
    to: '          client.end();\n          return;\n        }\n        dxVisits.open.set(client, session.id);\n      }\n',
  },
  {
    name: 'an answer of the core with its session; a refusal takes back only a cookie that came with the request',
    from: '            [createClearedAuthSessionCookie(AUTH_SESSION_COOKIE)]\n          );\n          return;\n        }\n',
    to: '            cookies[AUTH_SESSION_COOKIE] === void 0 ? [] : [createClearedAuthSessionCookie(AUTH_SESSION_COOKIE)]\n          );\n          return;\n        }\n        dxVisits.add(res, session.id);\n',
  },
  {
    name: 'signing out in the browser',
    from: '          authSessionStore?.delete(cookies[AUTH_SESSION_COOKIE]);\n',
    to: '          authSessionStore?.delete(cookies[AUTH_SESSION_COOKIE]);\n          dxVisits.endSession(cookies[AUTH_SESSION_COOKIE]);\n',
  },
  {
    name: 'switching off',
    from: '        http_server.close(() => resolve());\n      });\n',
    to: '        http_server.close(() => resolve());\n        http_server.closeAllConnections();\n      });\n      dxVisits.endAll();\n',
  },
  {
    name: 'signing out on the desktop',
    from: '      authSessionStore?.clear();\n',
    to: '      authSessionStore?.clear();\n      dxVisits.endAll();\n',
  },
];

/** The pairing page shows why it was refused. */
const PAGE = [
  {
    name: 'the reason of a refused pairing',
    from: 'return M.ok&&E.status==="approved"?(await m(),{success:!0}):{success:!1,code:',
    to: 'return M.ok&&E.status==="approved"?(await m(),{success:!0}):{success:!1,message:M.status===403?E.message:void 0,code:',
  },
  {
    name: 'and the page that shows it',
    from: ':t("login.errors.invalidPairingCode");m({type:"error",text:k})',
    to: ':t("login.errors.invalidPairingCode");m({type:"error",text:g.message||k})',
  },
];

/** The page's two files with their new text; an empty list if that's done already. */
function patchPage(root) {
  const dir = path.join(root, 'out', 'renderer', 'assets');
  const files = fs.readdirSync(dir).filter((n) => /^index-.*\.js$/.test(n)).map((n) => [path.join(dir, n), fs.readFileSync(path.join(dir, n), 'utf8')]);
  const changed = [];
  for (const e of PAGE) {
    const count = (text) => files.reduce((n, [, s]) => n + s.split(text).length - 1, 0);
    if (count(e.from) === 0 && count(e.to) === 1) continue;
    if (count(e.from) !== 1) throw new Error(e.name + ': expected 1 match, found ' + count(e.from));
    const [file, s] = files.find(([, text]) => text.includes(e.from));
    changed.push([file, s.replace(e.from, () => e.to)]);
  }
  return changed;
}

function patch(source) {
  if (source.includes(MARK)) return source;
  const crlf = source.includes('\r\n');
  let s = crlf ? source.replace(/\r\n/g, '\n') : source;
  for (const e of EDITS) {
    const n = s.split(e.from).length - 1;
    if (n !== 1) throw new Error(e.name + ': expected 1 match, found ' + n);
    s = s.replace(e.from, () => e.to);
  }
  return crlf ? s.replace(/\n/g, '\r\n') : s;
}

function find(root) {
  const dir = path.join(root, 'out', 'main', 'chunks');
  const names = fs.readdirSync(dir).filter((n) => /^static-server-.*\.js$/.test(n));
  if (names.length !== 1) throw new Error('expected 1 static-server file, found ' + names.length);
  return path.join(dir, names[0]);
}

function main(argv) {
  const root = argv.find((a) => !a.startsWith('--'));
  if (!root) { console.error('usage: node apply.js <extracted-asar-root> [--check]'); return 2; }
  try {
    const file = find(root);
    const before = fs.readFileSync(file, 'utf8');
    const after = patch(before);
    const changed = patchPage(root);
    if (after !== before) changed.push([file, after]);
    if (!argv.includes('--check')) for (const [name, text] of changed) fs.writeFileSync(name, text);
    console.log('0033: ' + (changed.length === 0 ? 'already done' : argv.includes('--check') ? 'fits' : 'patched'));
    return 0;
  } catch (e) {
    console.error('0033: NOT APPLIED, nothing written: ' + e.message);
    return 1;
  }
}

module.exports = { patch, patchPage, find };
if (require.main === module) process.exit(main(process.argv.slice(2)));
