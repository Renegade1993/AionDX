#!/usr/bin/env node
/**
 * AionDX patch 0033-web-access-guards: the server for the phone and the browser (Settings > web access), in the main process.
 *
 *   node patches\0033-web-access-guards\apply.js <extracted-asar-root> [--check]
 *
 * out/main/chunks/static-server-*.js:
 *  - Which address gets a file and which gets the app's page is decided here, by looking for the file. No address patterns are used.
 *  - A pairing request has a size limit and a time limit. /login and /logout take only POST.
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
    if (after !== before && !argv.includes('--check')) fs.writeFileSync(file, after);
    console.log('0033: ' + (after === before ? 'already done' : argv.includes('--check') ? 'fits' : 'patched'));
    return 0;
  } catch (e) {
    console.error('0033: NOT APPLIED, nothing written: ' + e.message);
    return 1;
  }
}

module.exports = { patch, find };
if (require.main === module) process.exit(main(process.argv.slice(2)));
