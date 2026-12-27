/* AIONDX-0032: what comes from the internet waits for a click. apply.js puts this file at the head of the page's big bundle; everybody else
 * uses it by globalThis.__dxOutside. In the desktop app the main process loads a picture (window.aiondxOutside, aiondx-window-guard.js) and
 * cancels everything else; in a browser or on a phone the click gives the picture its address. */
;(() => {
  const TEXTS = {
    'en-US': { from: 'Picture from {h}', one: 'Load picture', many: 'Load {n} pictures', wait: 'Loading…', bad: 'This picture can\'t be shown here.', open: 'Open in browser', page: 'This page loads content from {h}. AionDX doesn\'t load it here.', more: '{h} and {n} more' },
    'zh-CN': { from: '来自 {h} 的图片', one: '加载图片', many: '加载 {n} 张图片', wait: '正在加载…', bad: '无法在此显示这张图片。', open: '在浏览器中打开', page: '此页面会从 {h} 加载内容。AionDX 不会在此加载。', more: '{h} 等另外 {n} 个网站' },
    'zh-TW': { from: '來自 {h} 的圖片', one: '載入圖片', many: '載入 {n} 張圖片', wait: '正在載入…', bad: '無法在此顯示這張圖片。', open: '在瀏覽器中開啟', page: '此頁面會從 {h} 載入內容。AionDX 不會在此載入。', more: '{h} 等另外 {n} 個網站' },
    'ja-JP': { from: '{h} の画像', one: '画像を読み込む', many: '{n} 件の画像を読み込む', wait: '読み込み中…', bad: 'この画像はここでは表示できません。', open: 'ブラウザーで開く', page: 'このページは {h} からコンテンツを読み込みます。AionDX はここでは読み込みません。', more: '{h} ほか {n} 件' },
    'ko-KR': { from: '{h}의 이미지', one: '이미지 불러오기', many: '이미지 {n}개 불러오기', wait: '불러오는 중…', bad: '이 이미지는 여기에 표시할 수 없습니다.', open: '브라우저에서 열기', page: '이 페이지는 {h}에서 콘텐츠를 불러옵니다. AionDX는 여기서 불러오지 않습니다.', more: '{h} 외 {n}개' },
    'tr-TR': { from: '{h} sitesinden resim', one: 'Resmi yükle', many: '{n} resmi yükle', wait: 'Yükleniyor…', bad: 'Bu resim burada gösterilemiyor.', open: 'Tarayıcıda aç', page: 'Bu sayfa şuradan içerik yüklüyor: {h}. AionDX bunu burada yüklemez.', more: '{h} ve {n} site daha' },
    'ru-RU': { from: 'Изображение с {h}', one: 'Загрузить изображение', many: 'Загрузить изображения ({n})', wait: 'Загрузка…', bad: 'Это изображение нельзя показать здесь.', open: 'Открыть в браузере', page: 'Эта страница загружает содержимое с {h}. AionDX не загружает его здесь.', more: '{h} и ещё {n}' },
    'uk-UA': { from: 'Зображення з {h}', one: 'Завантажити зображення', many: 'Завантажити зображення ({n})', wait: 'Завантаження…', bad: 'Це зображення не можна показати тут.', open: 'Відкрити у браузері', page: 'Ця сторінка завантажує вміст із {h}. AionDX не завантажує його тут.', more: '{h} і ще {n}' },
    'pt-BR': { from: 'Imagem de {h}', one: 'Carregar imagem', many: 'Carregar {n} imagens', wait: 'Carregando…', bad: 'Esta imagem não pode ser exibida aqui.', open: 'Abrir no navegador', page: 'Esta página carrega conteúdo de {h}. O AionDX não o carrega aqui.', more: '{h} e mais {n}' },
    'de-DE': { from: 'Bild von {h}', one: 'Bild laden', many: '{n} Bilder laden', wait: 'Wird geladen…', bad: 'Dieses Bild kann hier nicht angezeigt werden.', open: 'Im Browser öffnen', page: 'Diese Seite lädt Inhalte von {h}. AionDX lädt sie hier nicht.', more: '{h} und {n} weiteren' },
    'es-ES': { from: 'Imagen de {h}', one: 'Cargar imagen', many: 'Cargar {n} imágenes', wait: 'Cargando…', bad: 'Esta imagen no se puede mostrar aquí.', open: 'Abrir en el navegador', page: 'Esta página carga contenido de {h}. AionDX no lo carga aquí.', more: '{h} y {n} más' },
    'fr-FR': { from: 'Image de {h}', one: 'Charger l’image', many: 'Charger {n} images', wait: 'Chargement…', bad: 'Cette image ne peut pas être affichée ici.', open: 'Ouvrir dans le navigateur', page: 'Cette page charge du contenu depuis {h}. AionDX ne le charge pas ici.', more: '{h} et {n} autres' },
    'fa-IR': { from: 'تصویر از {h}', one: 'بارگیری تصویر', many: 'بارگیری {n} تصویر', wait: 'در حال بارگیری…', bad: 'این تصویر را نمی‌توان اینجا نشان داد.', open: 'باز کردن در مرورگر', page: 'این صفحه محتوایی را از {h} بارگیری می‌کند. AionDX آن را اینجا بارگیری نمی‌کند.', more: '{h} و {n} مورد دیگر' },
  };
  const t = (key, values) => {
    const lang = document.documentElement.lang || '';
    const table = TEXTS[lang] || TEXTS[Object.keys(TEXTS).find((k) => k.slice(0, 2) === lang.slice(0, 2))] || TEXTS['en-US'];
    return table[key].replace(/\{(\w)\}/g, (m, k) => (values && values[k] !== undefined ? values[k] : m));
  };
  const bridge = () => globalThis.aiondxOutside;

  /** The exact address when something comes from the internet, '' when it's on this PC, in the text itself or from the core. */
  function web(src) {
    if (typeof src !== 'string' || !src || /^\s*(?:data|blob):/i.test(src)) return '';
    let u; try { u = new URL(src, location.href); } catch { return ''; }
    if (!/^https?:$/.test(u.protocol)) return '';
    if (/^https?:$/.test(location.protocol) ? u.origin === location.origin : u.hostname === '127.0.0.1' && u.port === String(globalThis.__backendPort || '')) return '';
    return u.href;
  }
  /** For a picture's address in somebody's text: what to give the picture component, '' for a file on this PC. An address that begins with two
   *  slashes is a web address without its first word; the core would take it for a path. \\server\share stays one: a project may lie there. */
  function text(src) {
    if (typeof src !== 'string') return '';
    if (!/^\s*\/\//.test(src)) return web(src) ? src : '';
    try { return new URL('https:' + src.trim().replace(/\\/g, '/')).href; } catch { return 'about:blank'; }
  }
  const hostOf = (href) => { try { return new URL(href).host; } catch { return ''; } };

  // ---- the pictures: wait, load, ok (with what to show) or bad. An entry is replaced when it changes, never written to.
  const pics = new Map(), subs = new Set(), WAIT = { s: 'wait' };
  let asking = null, due = false;
  const emit = () => { if (due) return; due = true; queueMicrotask(() => { due = false; for (const f of [...subs]) f(); }); };
  const on = (f) => { subs.add(f); return () => { subs.delete(f); }; };
  const set = (href, entry) => { pics.set(href, entry); emit(); };
  /** What is known of a picture. The first time, the main process is asked whether it has it already; that asks nobody else. */
  function known(href) {
    let e = pics.get(href);
    if (!e) {
      pics.set(href, e = WAIT);
      if (bridge()) {
        if (!asking) {
          asking = [];
          queueMicrotask(() => {
            const all = asking; asking = null;
            for (let i = 0; i < all.length; i += 300) {
              const urls = all.slice(i, i + 300);
              bridge().have(urls).then((r) => { for (const u of urls) if (r && r[u] && r[u].ok && pics.get(u) === WAIT) set(u, { s: 'ok', src: r[u].data }); }).catch(() => {});
            }
          });
        }
        asking.push(href);
      }
    }
    return e;
  }
  function load(hrefs) {
    const urls = [...new Set(hrefs)].filter((u) => !/^(?:load|ok)$/.test(known(u).s));
    if (!urls.length) return;
    if (!bridge()) { for (const u of urls) set(u, { s: 'ok', src: u }); return; }
    for (const u of urls) set(u, { s: 'load' });
    // each by itself, so a site that doesn't answer holds up only its own; six at a time, and no more than about 200 MB for one click
    const todo = urls.slice(); let size = 0;
    const next = async () => {
      for (let u = todo.shift(); u !== undefined; u = todo.shift()) {
        const r = size > 280e6 ? null : await bridge().load([u]).catch(() => null), e = r && r[u];
        if (e && e.ok) size += e.data.length;
        set(u, e && e.ok ? { s: 'ok', src: e.data } : { s: 'bad' });
      }
    };
    for (let i = 0; i < 6; i++) next();
  }

  // ---- the boxes on the page, and which of them belong together: a message's, else those of one piece of text, else those of one file
  const boxes = new Map();
  function unit(el) {
    let n = el, host = null;
    for (;;) {
      const at = n.closest('[id^="message-"],[data-outside-unit]');
      if (at) return at;
      const root = n.getRootNode();
      if (!root.host) break;
      n = host = root.host;
    }
    return host || el.closest('[class~="overflow-hidden"][class~="h-full"]') || el;
  }
  /** Whether an address says itself that it is on this PC or its network. Such a picture is loaded by its own button only. */
  function near(href) {
    let host; try { host = new URL(href).hostname.replace(/\.$/, ''); } catch { return true; }
    return host[0] === '[' || !host.includes('.') || /\.(?:localhost|local|lan|internal|home\.arpa)$/.test(host) || (/^[\d.]+$/.test(host) && /^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host));
  }
  /** What a press on one box loads, of all in the same message or doc. */
  const group = (own, all) => (near(own) ? [own] : [own, ...all.filter((h) => !near(h))]);
  const together = (el) => { const u = unit(el); return group(boxes.get(el), [...boxes].filter(([b]) => unit(b) === u).map(([, href]) => href)); };
  const waiting = (el) => new Set(together(el).filter((h) => /^(?:wait|bad)$/.test(known(h).s))).size;
  const openOutside = (href) => { window.open(href, '_blank', 'noopener,noreferrer'); };

  const BOX = { display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px', maxWidth: '100%', boxSizing: 'border-box', margin: '2px 0', padding: '6px 10px', border: '1px dashed var(--color-border-3, rgba(128,128,128,.6))', borderRadius: '8px', background: 'var(--color-fill-1, rgba(128,128,128,.08))', color: 'var(--color-text-2, inherit)', fontSize: '12px', lineHeight: '18px', verticalAlign: 'middle', textAlign: 'start' };
  const NAME = { overflowWrap: 'anywhere', minWidth: 0 };
  const BUTTON = { font: 'inherit', fontWeight: 600, padding: '2px 10px', border: '1px solid var(--color-border-3, rgba(128,128,128,.6))', borderRadius: '6px', background: 'var(--color-bg-2, transparent)', color: 'var(--color-text-1, inherit)', cursor: 'pointer', flexShrink: 0 };
  // a box can stand in a link: a press on it is for the box
  const press = (does) => (ev) => { ev.preventDefault(); ev.stopPropagation(); if ((ev.nativeEvent || ev).isTrusted) does(ev); };

  /** The picture component, for each React the page uses. */
  const made = new Map();
  function Pic(R) {
    if (made.has(R)) return made.get(R);
    const h = R.createElement;
    const Box = ({ href, alt, entry }) => {
      const at = R.useRef(null), [n, count] = R.useState(1);
      R.useEffect(() => {
        const el = at.current; if (!el) return undefined;
        boxes.set(el, href); emit();
        const look = () => count(waiting(el) || 1), off = on(look); look();
        return () => { off(); boxes.delete(el); emit(); };
      }, [href]);
      const host = hostOf(href), kind = entry.s;
      return h('span', { ref: at, style: BOX, 'data-testid': 'aiondx-outside-picture', 'data-state': kind, 'data-host': host },
        h('span', { style: NAME }, t('from', { h: host }) + (alt ? ': ' + alt : '') + (kind === 'bad' ? '. ' + t('bad') : '')),
        kind === 'bad' ? h('button', { type: 'button', style: BUTTON, 'data-testid': 'aiondx-outside-open', onClick: press(() => openOutside(href)) }, t('open')) : null,
        h('button', { type: 'button', style: BUTTON, disabled: kind === 'load', 'data-testid': 'aiondx-outside-load', onClick: press(() => load(together(at.current))) }, kind === 'load' ? t('wait') : n > 1 ? t('many', { n }) : t('one')));
    };
    const One = (props) => {
      const { src, srcSet, sizes, node, ...rest } = props, href = web(src);
      const entry = R.useSyncExternalStore(on, () => (href ? known(href) : null));
      if (href && entry.s !== 'ok') return h(Box, { href, alt: rest.alt, entry });
      return h('img', { ...rest, src: href ? entry.src : src, ...(href && !bridge() ? { referrerPolicy: 'no-referrer', crossOrigin: undefined } : {}) });
    };
    made.set(R, One);
    return One;
  }
  /** Another component that shows one picture by its address: a box until it may, then the component with what to show. */
  function Gate(R, Inner, name) {
    return (props) => {
      const href = web(props[name]), entry = R.useSyncExternalStore(on, () => (href ? known(href) : null));
      return href && entry.s !== 'ok' ? R.createElement(Pic(R), { src: props[name], alt: '' }) : R.createElement(Inner, href ? { ...props, [name]: entry.src } : props);
    };
  }

  // ---- a diagram can't hold a button: the picture itself once it's loaded, else a stand-in that names the site
  const xml = (s) => s.replace(/[&<>"]/g, (c) => '&#' + c.charCodeAt(0) + ';');
  function stand(src) {
    const href = web(text(src) || src);
    if (!href) return src;
    const e = known(href);
    if (e.s === 'ok' && bridge()) return e.src;
    return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80"><rect x="1" y="1" width="238" height="78" rx="8" fill="#f3f4f6" stroke="#9ca3af" stroke-dasharray="4 3"/><text x="120" y="44" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#374151">' + xml(hostOf(href).slice(0, 34)) + '</text></svg>');
  }

  /** What a style may not hold. A link into the drawing itself (url(#...)) loads nothing: Mermaid's own style sheet has some. */
  const FROM_OUTSIDE = /url\((?!\s*["']?#)|image-set|@import|\\/i;

  /** An element of a diagram's label: its picture is a stand-in too, and nothing else in it brings an address of its own. */
  function tame(el) {
    const picture = /^(?:img|image)$/i.test(el.tagName);
    for (const name of ['src', 'href', 'xlink:href', 'poster', 'background']) {
      const was = el.getAttribute(name);
      if (was === null || (/href/.test(name) && !picture) || !web(text(was) || was)) continue;
      if (picture) el.setAttribute(name, stand(was)); else el.removeAttribute(name);
    }
    el.removeAttribute('srcset');
    if (FROM_OUTSIDE.test(el.getAttribute('style') || '')) el.removeAttribute('style');
    // a tag in a style sheet is taken out later, so its text would no longer be the one that is looked at here
    if (/^style$/i.test(el.tagName) && (el.firstElementChild || FROM_OUTSIDE.test(el.textContent))) el.textContent = '';
  }

  /** A diagram's text, or an error if a style in it or a person's picture names an address: Mermaid puts its drawing into the page before it cleans it, so
   *  such a diagram shows as text. Every reading counts: as written, without what Mermaid takes out first (its front matter, settings and comments), and with Mermaid's,
   *  JSON's, YAML's and CSS's escapes undone, where \n is a line break for some and an n for others. A person's details stand elsewhere in the page: never
   *  drawn. bare: for DX Docs, where Mermaid doesn't hand its labels to tame. */
  const AT = '[\\x00-\\x20"\']*(?:h\\s*t\\s*t\\s*p\\s*s?\\s*:|f\\s*t\\s*p\\s*:|f\\s*i\\s*l\\s*e\\s*:|[\\\\/]\\s*[\\\\/])';
  const LOADS = RegExp('(?<![\\w-])(?:url|src)\\(' + AT + '|image-set\\(|@import|<\\s*feimage|["\']icon["\']\\s*:' + AT, 'i'), LABEL = RegExp('\\b(?:src|poster|background)\\s*=' + AT + '|\\bsrcset\\s*=|<\\s*image\\b', 'i');
  const SETTING = /%{2}{\s*(?:(\w+)\s*:|(\w+))\s*(?:(\w+)|((?:(?!}%{2}).|\n)*))?\s*(?:}%{2})?/gi, COMMENT = /^\s*%%(?!{)[^\n]+\n?/gm, FRONT = /^-{3}\s*\n(.*?)\n-{3}\s*\n+/s, IN_SETTING = /%%(?=}%%).*\n/g;
  const ESCAPE = /\\(?:u([\da-fA-F]{4})|U([\da-fA-F]{8})|x([\da-fA-F]{2})|([\da-fA-F]{1,6})\s?|\n[ \t]*|([^]))/g, NAMED = /^\\[nrtbfvae0NLP_]/;
  const char = (code) => (code > 0 && code < 1114112 ? String.fromCodePoint(code) : '');
  const undo = (s, named) => s.replace(ESCAPE, (m, u, U, x, css, c) => (named && NAMED.test(m) ? m.slice(2) : u || U || x || css ? char(parseInt(u || U || x || css, 16)) : c || ''));
  function drawing(src, bare) {
    const box = document.createElement('textarea'), no = () => { throw Error('it would load something from the internet.'); };
    const s = String(src).replace(/\r\n?/g, '\n'), bodies = [s, s.trimStart().replace(FRONT, '')].flatMap((b) => [b, b.replace(COMMENT, ''), b.replace(SETTING, '').replace(COMMENT, '')]), readings = new Set([...bodies, s.replace(IN_SETTING, '')]);
    if (bodies.some((b) => /sequenceDiagram/i.test(b) && /(?:^|[\n;}]|sequenceDiagram|\bend)\s*details\b[^\n:]*:/i.test(b))) no();
    for (const r of readings) {   // the set grows while it's read
      if (readings.size > 64 || LOADS.test(r) || (bare && /<\s*[a-z]/i.test(r) && LABEL.test(r))) no();
      box.innerHTML = r.replace(/#(\w+);/g, (m, n) => (/^\d+$/.test(n) ? '&#' : '&') + n + ';');
      readings.add(undo(box.value)).add(undo(box.value, true));
    }
    return src;
  }

  // ---- the line above a preview: which sites it asked for in vain
  const views = new Map();
  let listening = false;
  function listen() {
    if (listening || !bridge()) return;
    listening = true;
    bridge().onEvent((e) => { if (e && e.id) { views.set(e.id, e.hosts || []); emit(); setTimeout(emit, 200); setTimeout(emit, 1000); } });
    bridge().missed().then((all) => { for (const id of Object.keys(all || {})) if (!views.has(+id)) views.set(+id, all[id]); emit(); }).catch(() => {});
  }
  const siteList = (hosts) => (hosts.length > 3 ? t('more', { h: hosts.slice(0, 3).join(', '), n: hosts.length - 3 }) : hosts.join(', '));
  const bars = new Map();
  function Bar(R) {
    if (bars.has(R)) return bars.get(R);
    const h = R.createElement;
    const One = ({ tab, open }) => {
      const at = R.useRef(null), [seen, see] = R.useState({ tab: null, hosts: [] });
      R.useEffect(() => {
        listen();
        let gone = null;
        const look = () => {
          const el = at.current; if (!el) return;
          const hosts = [];
          for (const v of el.parentElement.querySelectorAll('webview')) { let id = 0; try { id = v.getWebContentsId(); } catch { /* not there yet */ } for (const x of views.get(id) || []) if (!hosts.includes(x)) hosts.push(x); }
          const put = () => see((was) => (was.tab === tab && was.hosts.join() === hosts.join() ? was : { tab, hosts }));
          clearTimeout(gone);
          // a page that is written anew with each word keeps its line meanwhile
          if (hosts.length) put(); else gone = setTimeout(put, 1500);
        };
        const off = on(look); look();
        return () => { off(); clearTimeout(gone); };
      }, [tab]);
      const hosts = seen.tab === tab ? seen.hosts : [];
      return h('div', { ref: at, role: 'status', 'data-testid': 'aiondx-outside-bar', 'data-hosts': hosts.join(' '), style: hosts.length ? { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px', flexShrink: 0, padding: '6px 12px', borderBottom: '1px solid var(--color-border-2, rgba(128,128,128,.3))', background: 'var(--color-fill-1, rgba(128,128,128,.08))', color: 'var(--color-text-1, inherit)', fontSize: '12px', lineHeight: '18px' } : { display: 'none' } },
        hosts.length ? h('span', { style: { ...NAME, flex: '1 1 200px' } }, t('page', { h: siteList(hosts) })) : null,
        hosts.length && open ? h('button', { type: 'button', style: BUTTON, 'data-testid': 'aiondx-outside-open-page', onClick: press(() => open()) }, t('open')) : null);
    };
    bars.set(R, One);
    return One;
  }

  globalThis.__dxOutside = { web, text, known, load, group, on, stand, tame, drawing, t, hostOf, openOutside, Pic, Gate, Bar };
})();
