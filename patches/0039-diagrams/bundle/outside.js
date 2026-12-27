// Put in front of each file of the bundle that build.js changes. A diagram's styles and pictures are set while it is drawn, before it is cleaned, so what
// would ask another computer for something has to stop here.
/** A picture's address: patch 0032's stand-in until the person says yes. Where 0032's part isn't there (the window that draws a doc for an agent), an empty box. */
const aiondxPicture = (v) => (v == null || v === '' ? v : globalThis.__dxOutside ? globalThis.__dxOutside.stand(String(v)) : /^\s*(?:data:|#)/i.test(v) ? v : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='60' height='40'/%3E");
/** A style or a style sheet without addresses; what is in the diagram itself (#...) or in the text (data:) stays. */
const aiondxQuiet = (v) => {
  if (typeof v !== 'string' || !/url|image|src|import|\\/i.test(v)) return v;
  const plain = v.replace(/\\(?:([0-9a-f]{1,6})\s?|\r?\n|([^]))/gi, (m, hex, c) => (hex ? String.fromCodePoint(Math.min(parseInt(hex, 16) || 65533, 1114111)) : c || ''));
  const cut = plain.replace(/(?:url|src)\((?!\s*["']?(?:#|data:))/gi, 'none(').replace(/image-set|@import/gi, 'none');
  return cut === plain ? v : cut;
};
const AIONDX_CSS = /^(?:style|fill|stroke|filter|clip-path|mask|cursor|marker(?:-start|-mid|-end)?)$/i;
const aiondxAttr = (el, name, v) => (AIONDX_CSS.test(name) ? aiondxQuiet(v) : name === 'href' || name === 'xlink:href' ? (/^(?:image|img|feImage)$/i.test(el.tagName) ? aiondxPicture(v) : v) : v);
const aiondxSet = (el, name, v) => el.setAttribute(name, aiondxAttr(el, name, v));
/** An element of a label: 0032's rule, or without it no address at all. */
const aiondxTame = (el) => {
  if (globalThis.__dxOutside) return globalThis.__dxOutside.tame(el);
  if (/^style$/i.test(el.tagName)) el.textContent = aiondxQuiet(el.textContent);   // a diagram can ask for the tag to be left in
  for (const n of ['src', 'srcset', 'poster', 'background']) if (el.hasAttribute(n) && !/^\s*data:[^,]*,[^,]*$/i.test(el.getAttribute(n))) el.removeAttribute(n);
  for (const { name, value } of [...el.attributes]) if (aiondxAttr(el, name, value) !== value) el.setAttribute(name, aiondxAttr(el, name, value));
};
