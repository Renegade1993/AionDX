'use strict';
// node patches/0039-diagrams/test-page.js <folder with the app's out/, unpacked, with or without 0039> [--shots <folder>]
// The page's own diagram part and DX Docs' settings, in headless Edge, with the page's own script rule: every kind of diagram, light and dark, drawn by
// the older Mermaid and by the newer one. Compared are the texts, the sizes, and whether the drawing keeps a style sheet of its own that counts;
// --shots writes the pictures to look at.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { patchPage, LIB, mark } = require('./apply.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const QUIET = ['--disable-extensions', '--disable-sync', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
  '--disable-features=msImplicitSignin', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];   // as in tools/dx-harness/click-test.js
const root = path.resolve(process.argv[2], 'out', 'renderer'), shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2' };


const plain = fs.readFileSync(path.join(root, 'assets', 'index-S6lvnzMQ.js'), 'utf8');
if (plain.includes(mark)) throw Error('give a page without 0039');
const bundles = [plain, patchPage(plain)].map((source) => {
  const at = source.indexOf('const FTa=Jw.createRoot(');
  if (at < 0) throw Error('the page starts differently');
  return source.slice(0, at) + 'window.__dia={part:Nfa,ctx:Fb,dom:Jw,h};' + source.slice(at);
});
const LIBS = [path.join(root, LIB), path.join(__dirname, LIB)].map((f) => fs.readFileSync(f));

function startServer(source, lib, asked) {
  const answer = (route) => {
    if (route === '/api/auth/status' || route === '/auth/status') return { success: true, mode: 'password', authenticated: true, is_authenticated: true, user: { id: 'u1', username: 'tester' } };
    if (/^\/api\/settings|\/(ensure|active-lease)$/.test(route)) return { success: true, data: {} };
    if (route === '/api/conversations') return { success: true, data: { items: [], total: 0, has_more: false } };
    return { success: true, data: [] };
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, body, type) => { res.writeHead(code, { 'Content-Type': type ?? 'application/json', 'Cache-Control': 'no-store' }); res.end(body); };
    if (/^\/(api|auth)\//.test(url.pathname)) return send(200, JSON.stringify(answer(url.pathname)));
    const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
    if (url.pathname === '/sw.js' || !file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = fs.readFileSync(file);
    if (file.endsWith('index-S6lvnzMQ.js')) data = source;
    if (file.endsWith(LIB)) { if (!asked.push(1) || asked.fail) return send(404, ''); data = lib; }
    if (file.endsWith('index.html')) data = data.toString('utf8').replace(/<script src="\.\/aiondx-[^>]*><\/script>/g, '');   // the script rule stays, but for ?free
    if (file.endsWith('index.html') && /[?&]free/.test(req.url)) data = data.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
    send(200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function startEdge() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0039-page-'));
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', ...QUIET,
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--host-resolver-rules=MAP pictures.example 127.0.0.1', '--window-size=1500,1000', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 300 && !fs.existsSync(portFile); i++) await sleep(100);
  await sleep(100);
  const [port, route] = fs.readFileSync(portFile, 'utf8').split('\n').map((line) => line.trim());
  const ws = new WebSocket('ws://127.0.0.1:' + port + route);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(Error('Edge does not answer')); });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data), call = waiting.get(m.id);
    waiting.delete(m.id);
    if (call) m.error ? call.reject(Error(m.error.message)) : call.resolve(m.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return {
    async open(url, before) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      await send('Page.enable', {}, sessionId);
      await send('Page.addScriptToEvaluateOnNewDocument', { source: before }, sessionId);
      await send('Page.navigate', { url }, sessionId);
      return {
        async js(expression) {
          const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
          if (r.exceptionDetails) throw Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text);
          return r.result.value;
        },
        shot: async (name, clip) => fs.writeFileSync(path.join(shots, name), Buffer.from((await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip }, sessionId)).data, 'base64')),
      };
    },
    async close() {
      await send('Browser.close').catch(() => {});
      await Promise.race([new Promise((resolve) => proc.once('exit', resolve)), sleep(5000)]);
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { console.log('left behind: ' + profile); }
    },
  };
}

// Waits for something to be seen; the last look is returned either way.
async function until(look, good, ms = 30000) {
  const end = Date.now() + ms;
  let seen;
  do { seen = await look().catch(() => null); if (seen && good(seen)) return seen; await sleep(100); } while (Date.now() < end);
  return seen;
}

const KINDS = {
  flowchart: 'flowchart TD\n  A[Start] --> B{Is it ready?}\n  B -->|Yes| C[Send it]\n  B -->|No| D(Wait a day)\n  D --> B\n  subgraph Later\n    C --> E[(Archive)]\n  end',
  sequence: 'sequenceDiagram\n  participant A as Page\n  participant B as Core\n  A->>B: ask\n  Note over A,B: on this PC only\n  alt it works\n    B-->>A: answer\n  else it does not\n    B-->>A: why\n  end',
  class: 'classDiagram\n  Animal <|-- Duck\n  Animal : +int age\n  Animal: +isMammal()\n  class Duck{\n    +String beakColor\n    +swim()\n  }',
  state: 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Working : a message\n  Working --> Idle : finished\n  Working --> [*]',
  er: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE-ITEM : contains\n  CUSTOMER {\n    string name\n    int number\n  }',
  gantt: 'gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  section Build\n  Write :a1, 2026-01-01, 10d\n  Test :after a1, 5d',
  pie: 'pie title Work\n  "Write" : 50\n  "Test" : 30\n  "Read" : 20',
  git: 'gitGraph\n  commit id: "one"\n  branch next\n  checkout next\n  commit id: "two"\n  checkout main\n  merge next id: "three"',
  mindmap: 'mindmap\n  root((AionDX))\n    Chats\n      Diagrams\n    Docs\n      Charts',
  timeline: 'timeline\n  title Versions\n  2025 : First\n  2026 : Second : Third',
  journey: 'journey\n  title A day\n  section Morning\n    Coffee: 5: Me\n    Mail: 2: Me, You',
  quadrant: 'quadrantChart\n  title Reach\n  x-axis Low --> High\n  y-axis Few --> Many\n  A: [0.3, 0.6]\n  B: [0.7, 0.2]',
  xychart: 'xychart-beta\n  title "Sales"\n  x-axis [jan, feb, mar]\n  y-axis "Pieces" 0 --> 100\n  bar [30, 60, 90]\n  line [20, 50, 80]',
  sankey: 'sankey-beta\nA,B,10\nA,C,5\nB,D,8',
  requirement: 'requirementDiagram\n  requirement one {\n    id: 1\n    text: it works\n    risk: high\n    verifymethod: test\n  }\n  element thing {\n    type: program\n  }\n  thing - satisfies -> one',
  block: 'block-beta\n  columns 2\n  a["One"] b["Two"]\n  c["Three"]:2',
  architecture: 'architecture-beta\n  group api(cloud)[API]\n  service db(database)[Database] in api\n  service server(server)[Server] in api\n  db:L -- R:server',
  packet: 'packet-beta\n  0-15: "Source"\n  16-31: "Target"',
  kanban: 'kanban\n  Todo\n    [Write it]\n  Done\n    [Plan it]',
  c4: 'C4Context\n  title System\n  Person(a, "User", "uses it")\n  System(b, "AionDX", "answers")\n  Rel(a, b, "asks")',
  radar: 'radar-beta\n  axis a["Speed"], b["Size"], c["Price"]\n  curve x["One"]{3, 4, 2}\n  max 5',
};
// Seen in the pictures of the first run and accepted: the newer one writes the kind of thing into a C4 box, and gives the boxes of a block diagram room for their text.
const KNOWN = { text: { c4: /Person/ }, size: ['block'] };
// what would ask another computer for something: the address of each names its case. All of it is asked of a small server here, which counts.
const OUTSIDE = (O) => ({
  'a node\'s picture': 'flowchart LR\n  A@{ img: "' + O + '/node.png", label: "picture", pos: "t", w: 60, h: 60 } --> B[end]',
  'a picture in a label': 'flowchart LR\n  A["<img src=\'' + O + '/label.png\' srcset=\'' + O + '/label2.png 2x\'/> <span style=\'background:url(' + O + '/label-style.png)\'>words</span>"] --> B[end]',
  'a style sheet in a label': 'flowchart LR\n  A["<style>.node{background:url(' + O + '/label-sheet.png)}</style>words"] --> B[end]',
  'a style sheet in a label, asked to be left in': '%%{init: {"dompurifyConfig": {"ADD_TAGS": ["style"], "FORCE_BODY": true}}}%%\nflowchart LR\n  A["<style>span, p, div { background-image: url(' + O + '/kept-sheet.png) }</style>words"] --> B',
  themeCSS: '%%{init: {"themeCSS": ".node, .label, svg { background: url(' + O + '/theme.png); background-image: url(' + O + '/theme2.png) }"}}%%\nflowchart LR\n  A --> B',
  fontFamily: '%%{init: {"fontFamily": "x; background: url(' + O + '/font.png)"}}%%\nflowchart LR\n  A --> B',
  classDef: 'flowchart LR\n  A:::x --> B\n  classDef x fill:url(' + O + '/classdef.png),background:url(' + O + '/classdef2.png)',
  style: 'flowchart LR\n  A --> B\n  style A fill:url(' + O + '/style.png),background:url(' + O + '/style2.png)\n  linkStyle 0 stroke:url(' + O + '/link.png),background:url(' + O + '/link2.png)',
  'a state\'s class': 'stateDiagram-v2\n  A --> B\n  classDef x background:url(' + O + '/state.png)\n  class A x',
  'a tag in a style': 'stateDiagram-v2\n  A --> B\n  classDef x --a:u<template>z</template>rl(' + O + '/tag.png),background:var(--a)\n  class A x',
  'a title in a style': 'stateDiagram-v2\n  A --> B\n  classDef x --a:image-s<title>z</title>et("' + O + '/tag2.png" 1x),background:var(--a)\n  class A x',
  'a class\'s style': 'classDiagram\n  class A\n  class B\n  A --> B\n  style A fill:#fff,background:url(' + O + '/class.png)\n  classDef y background:url(' + O + '/class2.png)\n  cssClass "B" y',
  'a table\'s style': 'erDiagram\n  A ||--o{ B : has\n  style A background:url(' + O + '/er.png)\n  classDef y background:url(' + O + '/er2.png)\n  class B y',
  'a block\'s style': 'block-beta\n  a b\n  style a background:url(' + O + '/block.png)',
  'other fonts': '%%{init: {"sequence": {"actorFontFamily": "x;background:url(' + O + '/actorfont.png)", "messageFontFamily": "x;background:url(' + O + '/messagefont.png)", "noteFontFamily": "x;background:url(' + O + '/notefont.png)"}}}%%\nsequenceDiagram\n  A->>B: hi\n  Note over A: note',
  'an address in disguise': '%%{init: {"themeCSS": "span, div, p { background-image: u\\\\72l(' + O + '/disguise.png); } .x { background: image-set(\'' + O + '/set.png\' 1x) } @import \'' + O + '/import.css\';"}}%%\nflowchart LR\n  A --> B',
  'a picture for a person': 'sequenceDiagram\n  participant A\n  participant B\n  properties A: {"class": "internal-service-actor", "icon": "' + O + '/actor.png"}\n  A->>B: hi',
  'C4 colours': 'C4Context\n  Person(a, "User")\n  System(b, "App")\n  Rel(a, b, "asks")\n  UpdateElementStyle(a, $bgColor="url(' + O + '/c4.png)", $borderColor="url(' + O + '/c4b.png)")\n  UpdateRelStyle(a, b, $lineColor="url(' + O + '/c4c.png)")',
  'the hand-drawn look': '%%{init: {"look": "handDrawn"}}%%\nstateDiagram-v2\n  A --> B\n  classDef x fill:url(' + O + '/hand.png),background:url(' + O + '/hand2.png)\n  class A x',
  'a coloured line': '%%{init: {"themeVariables": {"lineColor": "url(x)"}, "themeCSS": ".flowchart-link { stroke: url(' + O + '/line.png); filter: url(' + O + '/line2.svg#a) }"}}%%\nflowchart LR\n  A --> B',
  'a class with members': 'classDiagram\n  class A {\n    +int a\n    +go()\n  }\n  style A fill:#fff,color:url(' + O + '/member.png),background:url(' + O + '/member2.png)',
  'a drawing in a label': 'flowchart LR\n  A["<svg width=\'9\' height=\'9\'><rect width=\'9\' height=\'9\' fill=\'url(' + O + '/rect.png)\' filter=\'url(' + O + '/rect2.svg#a)\'/></svg>"] --> B',
  'a sprite': 'C4Context\n  Person(a, "User", "uses it", $sprite="' + O + '/sprite.png")\n  System(b, "App", "answers", "' + O + '/sprite2.png")\n  Rel(a, b, "asks")',
});
// what a diagram from outside must never do: run a script or load something
const BAD = {
  'a picture with a handler': 'flowchart LR\n  A["<img src=x onerror=window.hit=1>"] --> B["<b onclick=window.hit=1>b</b>"]',
  'a script link': 'flowchart LR\n  A[go] --> B[on]\n  click A "javascript:window.hit=1"\n  click B call alert()',
  'looser settings asked for by the diagram': '%%{init: {"securityLevel": "loose", "themeCSS": "*{background:url(http://127.0.0.1:9/x)}"}}%%\nflowchart LR\n  A["<img src=x onerror=window.hit=1>"] --> B[b]',
};
const TOOLS = `(() => { document.getElementById('dia')?.remove(); const box = document.createElement('div'); box.id = 'dia'; box.style.cssText = 'position:absolute;left:0;top:0;width:1400px;z-index:99999;background:var(--bg-1,#fff);display:grid;grid-template-columns:repeat(3,1fr);gap:8px;align-items:start'; document.body.append(box);
  window.look = (cell) => { const s = cell.querySelector('svg[id^="mermaid"],svg[id^="docs"]'); if (!s) return null; const b = (s.getAttribute('viewBox') || '').split(' ').map(Number), c = s.cloneNode(true); c.querySelectorAll('style').forEach((x) => x.remove());
    const rules = [...s.querySelectorAll('style')].flatMap((x) => (x.sheet ? [...x.sheet.cssRules] : [])).filter((r) => r.selectorText && r.selectorText.includes('#' + s.id) && r.style.length).length;
    return { rules, w: Math.round(b[2]), h: Math.round(b[3]), text: (c.textContent.match(/[\\w?+()#-]+/g) || []).sort().join(' '), bad: [...s.querySelectorAll('*')].filter((x) => /^(script|iframe|object|embed)$/i.test(x.tagName) || [...x.attributes].some((a) => /^on/i.test(a.name) || /^\\s*javascript:/i.test(a.value))).length }; };
  window.chat = (o) => { const { part, ctx, dom, h } = window.__dia; for (const [k, code] of Object.entries(o)) { const c = document.createElement('div'); c.dataset.kind = k; box.append(c); dom.createRoot(c).render(h.createElement(ctx.Provider, { value: { openPreview() {} } }, h.createElement(part, { code }))); } };
  window.docs = async (o, theme = 'default') => { if (!window.mermaid) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = './${LIB}'; s.onload = ok; s.onerror = no; document.head.append(s); });
    window.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme, fontFamily: 'inherit', flowchart: { htmlLabels: false } }); let n = 0;
    for (const [k, code] of Object.entries(o)) { const c = document.createElement('div'); c.dataset.kind = k; box.append(c); try { c.innerHTML = (await window.mermaid.render('docs' + n++, code)).svg; } catch (e) { c.textContent = String(e).slice(0, 200); } } };
  window.all = () => Object.fromEntries([...box.children].map((c) => [c.dataset.kind, window.look(c)])); return 1; })()`;

(async () => {
  const outsideAsked = [[], []];
  const outside = await Promise.all(outsideAsked.map((list) => new Promise((ok) => { const s = http.createServer((q, a) => { list.push(q.url); a.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); a.end('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'); }).listen(0, '127.0.0.1', () => ok(s)); })));
  let failed = 0, ran = 0;
  const check = (name, ok, seen) => { ran++; if (!ok) failed++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  ' + JSON.stringify(seen))); };
  const asked = [[], []], servers = [await startServer(bundles[0], LIBS[0], asked[0]), await startServer(bundles[1], LIBS[1], asked[1])], edge = await startEdge(), kinds = Object.keys(KINDS);
  if (shots) fs.mkdirSync(shots, { recursive: true });
  try {
    const seen = await Promise.all(servers.map(async (server, i) => {
      const page = await edge.open('http://127.0.0.1:' + server.address().port + '/', "localStorage.setItem('onboarding.openingGuideSeen_v1','true');window.stopped=[];document.addEventListener('securitypolicyviolation',(e)=>window.stopped.push(e.blockedURI+' '+e.violatedDirective))");
      await until(() => page.js('!!window.__dia && !!document.body'), Boolean); await sleep(1500);
      const out = {}, picture = async (n) => { if (shots) await page.shot(n + '-' + (i ? 'new' : 'old') + '.png', { x: 0, y: 0, width: 1400, height: await page.js("Math.ceil(document.getElementById('dia').getBoundingClientRect().height)"), scale: 1 }); };
      const chat = async (set) => { await page.js(TOOLS); await page.js('window.chat(' + JSON.stringify(set) + ')'); return until(() => page.js('window.all()'), (a) => Object.values(a).every(Boolean), 20000); };
      if (i) { asked[1].fail = true; await page.js(TOOLS); await page.js('window.chat(' + JSON.stringify({ first: KINDS.pie }) + ')'); await sleep(1500); out.missing = [await page.js("document.getElementById('dia').innerText"), await page.js("!!document.querySelector('#dia svg[id^=mermaid]')")]; asked[1].fail = false; asked[1].length = 0; }
      for (const look of ['light', 'dark']) { await page.js('document.documentElement.setAttribute("data-theme", "' + look + '")'); out[look] = await chat(KINDS); await picture('chat-' + look); }
      out.asked = asked[i].length;
      await page.js('document.documentElement.setAttribute("data-theme", "light")');
      for (const [where, theme] of [['docs', 'default'], ['docs-dark', 'dark']]) { await page.js(TOOLS); await page.js('window.docs(' + JSON.stringify(KINDS) + ', "' + theme + '")'); out[where] = await page.js('window.all()'); await picture(where); }
      out.after = await chat(KINDS);   // DX Docs' settings don't reach the chats
      out.bad = await chat(BAD); await sleep(500); out.hit = await page.js('window.hit === undefined ? 0 : 1'); out.stopped = await page.js('window.stopped');
      await page.js(TOOLS); await page.js('window.docs(' + JSON.stringify(BAD) + ')'); out.badDocs = await page.js('window.all()'); await sleep(500); out.hitDocs = await page.js('window.hit === undefined ? 0 : 1');
      // without the page's rule, so that only what the diagrams' own code does counts
      const O = 'http://pictures.example:' + outside[i].address().port, kindsOut = OUTSIDE(O);
      for (const [where, draw, theme] of [['chat', 'chat', 'light'], ['chat-dark', 'chat', 'dark'], ['docs', 'docs', 'default'], ['docs-dark', 'docs', 'dark']]) {   // a page of its own for each: the next one would get a picture from the page's memory
        const free = await edge.open('http://127.0.0.1:' + server.address().port + '/?free', "localStorage.setItem('onboarding.openingGuideSeen_v1','true')");
        await until(() => free.js('!!window.__dia && !!document.body'), Boolean); await sleep(1500); if (draw === 'chat') await free.js('document.documentElement.setAttribute("data-theme", "' + theme + '")'); await free.js(TOOLS); await free.js('window.' + draw + '(' + JSON.stringify(kindsOut) + (draw === 'docs' ? ', "' + theme + '"' : '') + ')'); await sleep(3000); out['outside' + where] = outsideAsked[i].splice(0); out['drawn' + where] = await free.js('window.all()'); out.has0032 = await free.js('!!globalThis.__dxOutside');
      }
      return out;
    }));
    const [was, now] = seen;
    for (const where of ['light', 'dark', 'docs', 'docs-dark']) {
      const before = kinds.filter((k) => was[where] && was[where][k]), lost = before.filter((k) => !now[where][k]), other = before.filter((k) => now[where][k] && now[where][k].text !== was[where][k].text && !(KNOWN.text[k] && KNOWN.text[k].test(now[where][k].text)));
      const size = before.filter((k) => !KNOWN.size.includes(k) && now[where][k] && ['w', 'h'].some((d) => Math.abs(now[where][k][d] - was[where][k][d]) > Math.max(12, was[where][k][d] * 0.1)));
      console.log('      ' + where + ': the older one draws ' + before.length + ' of ' + kinds.length + ', the newer one ' + kinds.filter((k) => now[where][k]).length);
      check(where + ': every kind is drawn', kinds.every((k) => now[where][k]), kinds.filter((k) => !now[where][k]));
      check(where + ': none is lost, and the texts are the same, C4 apart', before.length > 0 && !lost.length && !other.length, [lost, other.map((k) => [k, was[where][k].text, now[where][k].text])]);
      const bare = before.filter((k) => was[where][k].rules && now[where][k] && !(now[where][k].rules >= was[where][k].rules / 2));
      check(where + ': each drawing keeps its own style sheet', before.some((k) => was[where][k].rules > 9) && !bare.length, bare.map((k) => [k, was[where][k].rules, now[where][k].rules]));
      check(where + ': the sizes are the same within a tenth, block diagrams apart', !size.length, size.map((k) => [k, was[where][k], now[where][k]].map((x) => (x && x.w ? x.w + 'x' + x.h : x))));
    }
    check('the chats look the same after DX Docs has drawn', kinds.every((k) => JSON.stringify(now.after[k]) === JSON.stringify(now.light[k])), kinds.filter((k) => JSON.stringify(now.after[k]) !== JSON.stringify(now.light[k])));
    check('the older page never asks for the file, the newer one loads it once', was.asked === 0 && now.asked === 1, [was.asked, now.asked]);
    check('without the file the text shows, and the next diagram tries again', now.missing[0].includes('Write') && !now.missing[1] && !!now.light.pie, now.missing);
    check('nothing in a diagram runs, in a chat and in DX Docs', !now.hit && !now.hitDocs && [now.bad, now.badDocs].every((o) => Object.values(o).every((x) => !x || !x.bad)), [now.hit, now.hitDocs, now.bad, now.badDocs]);
    check('the script rule stops nothing of it', !now.stopped.some((s) => /script/.test(s)), now.stopped);
    for (const where of ['chat', 'chat-dark', 'docs', 'docs-dark']) {
      const list = (s) => [...new Set(s['outside' + where])].join(' ') || 'nothing';
      console.log('      ' + where + ': the older one asks another computer for ' + list(was) + '; the newer one for ' + list(now) + '; not drawn: ' + [was, now].map((s) => Object.keys(s['drawn' + where]).filter((k) => !s['drawn' + where][k]).join(', ') || 'none').join(' / '));
      check(where + ': a diagram asks no other computer for anything', now['outside' + where].length === 0, list(now));
    }
    if (!now.has0032) console.log('      this page has no 0032: as in the window that draws a doc for an agent');
  } finally { await edge.close(); outside.forEach((s) => s.close()); servers.forEach((s) => s.close()); }
  console.log((ran - failed) + '/' + ran + ' passed');
  process.exitCode = failed ? 1 : 0;
})();
