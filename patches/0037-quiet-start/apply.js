// A quiet start and a quiet provider form. Pinned to the 2.2.2 bundle; every place is checked before a file is written.
//   node patches/0037-quiet-start/apply.js <folder with the app's out/, unpacked> [--check]
// Main process: analytics.json and startup-log-report-state.json are not written, no log line speaks of a report, and the crash reporter's
//   address is an empty text.
// Page: the forms for a model provider contact its address after a button or when a field is left, not while something is typed.
// Goes after 0010, which takes the crash reporter's address out.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const mark = '/*AIONDX-0037*/';
const MAIN = 'out/main/index.js', PAGE = 'out/renderer/assets/ModeSettings-BO-v_Zs0.js';

const MAIN_EDITS = [
  // the values stay for this run only: the page asks for them, and gets them as before
  ['const readData = () => {\n  try {\n    const parsed = JSON.parse(fs$2.readFileSync(getFilePath(), "utf8"));\n    return parsed && typeof parsed === "object" ? parsed : {};\n  } catch {\n    return {};\n  }\n};\n',
    mark + 'let dxThisRun = {};\nconst readData = () => dxThisRun;\n'],
  ['  const merged = { ...readData(), ...patch };\n  try {\n    fs$2.writeFileSync(getFilePath(), JSON.stringify(merged), { mode: 384 });\n  } catch {\n  }\n  return merged;\n',
    '  return dxThisRun = { ...dxThisRun, ...patch };\n'],
  // the report that was only counted, never sent: its one call
  ['\n  scheduleStartupLogReport(mainWindow);\n', '\n'],
  ['    dsn: void 0, /* AIONDX-0010', '    dsn: "", /* AIONDX-0010'],
];

// dxS keeps the address and the key as they were when a field was left or a button was pressed. dxA: they are still what the form shows.
const PAGE_EDITS = [
  // the form for a new provider
  ['m=me(S,x,C,!0,void 0),', mark + '[dxL,dxS]=b.useState(null),dxA=!!dxL&&dxL.p===M&&dxL.u===(I||"")&&dxL.k===(C||""),m=me(S,x,dxA?C:"",!0,void 0),'
    + 'dxGo=()=>{const N={p:c.getFieldValue("platform"),u:c.getFieldValue("base_url")||"",k:c.getFieldValue("api_key")||""};dxA&&dxL.p===N.p&&dxL.u===N.u&&dxL.k===N.k?m.mutate():dxS(N)},'],
  ['z=rt(R&&L?x:"",R&&L?C:"",{', 'z=rt(R&&L&&dxA?x:"",R&&L&&dxA?C:"",{'],
  ['z.reset(),l({base_url:x,api_key:C}),', 'z.reset(),l({base_url:x,api_key:C}),dxGo(),'],
  ['z.reset(),l(null),E("openai")', 'z.reset(),l(null),dxS(null),E("openai")'],
  // the core found the right address: the list is loaded from there, as before
  ['(c.setFieldValue("base_url",m.data.fix_base_url),', '(c.setFieldValue("base_url",m.data.fix_base_url),dxGo(),'],
  ['e.createElement(k,{form:c,layout:"vertical",', 'e.createElement(k,{form:c,onValuesChange:p=>{("platform"in p||"base_url"in p||"api_key"in p)&&dxS(null)},layout:"vertical",'],
  ['onClick:()=>{c.setFieldValue("base_url",_.base_url??""),m.mutate()}', 'onClick:()=>{c.setFieldValue("base_url",_.base_url??""),dxGo()}'],
  ['_?.base_url||"",onBlur:()=>{m.mutate()}})', '_?.base_url||"",onBlur:()=>{dxGo()}})'],
  ['e.createElement(H,{onBlur:()=>{m.mutate()}})', 'e.createElement(H,{onBlur:()=>{dxGo()}})'],
  ['{o.warning(a("settings.pleaseEnterApiKey"));return}m.mutate()}', '{o.warning(a("settings.pleaseEnterApiKey"));return}dxGo()}'],
  // opening the list of models loads it, if no field was left since the platform was chosen
  ['e.createElement(v,{mode:"multiple",loading:!s&&m.isLoading,', 'e.createElement(v,{mode:"multiple",onFocus:()=>{h||s||dxA||dxGo()},loading:!s&&m.isLoading,'],
  // the form for a provider that is there: the saved values first, then those of the last field that was left
  ['h=me(o?.platform||"gemini",_?"":C,_?"":y,!0,void 0),', '[dxL,dxS]=b.useState(null),dxV=dxL&&dxL.o===o?dxL:{u:o?.base_url,k:o?.api_key},h=me(o?.platform||"gemini",_?"":dxV.u,_?"":dxV.k,!0,void 0),'
    + 'dxGo=()=>{const g=i.getFieldValue("base_url"),O=i.getFieldValue("api_key");dxV.u===g&&dxV.k===O?h.mutate():dxS({o,u:g,k:O})},'],
  // closed and opened again: the saved values once more, in the fields and for the list
  ['return b.useEffect(()=>{o&&i.setFieldsValue({...o,', 'return b.useEffect(()=>{t.visible&&dxS(null)},[t.visible]),b.useEffect(()=>{o&&t.visible&&i.setFieldsValue({...o,'],
  ['bedrockProfile:o.bedrock_config?.profile||""})},[o,i])', 'bedrockProfile:o.bedrock_config?.profile||""})},[o,i,t.visible])'],
  ['e.createElement(H,{onBlur:F})', 'e.createElement(H,{onBlur:()=>{dxGo(),F()}})'],
  ['e.createElement(H.TextArea,{rows:4,', 'e.createElement(H.TextArea,{onBlur:()=>{_||l||dxGo()},rows:4,'],
  ['{a.error(E.message||"Failed to fetch models")}return}h.mutate()}}', '{a.error(E.message||"Failed to fetch models")}return}dxGo()}}'],
];

// The main script has both kinds of line ends (the patches before this one write their own), so each place is looked for with either.
function patch(source, edits, what) {
  for (const [from, to] of edits) {
    const win = (s) => s.replace(/\n/g, '\r\n'), forms = from.includes('\n') ? [[from, to], [win(from), win(to)]] : [[from, to]];
    const here = forms.filter(([f]) => source.includes(f));
    if (here.length !== 1 || source.indexOf(here[0][0]) !== source.lastIndexOf(here[0][0])) throw Error('0037 expected one copy in ' + what + ' of ' + from.slice(0, 90));
    source = source.replace(here[0][0], () => here[0][1]);
  }
  return source;
}
const patchMain = (source) => patch(source, MAIN_EDITS, MAIN), patchPage = (source) => patch(source, PAGE_EDITS, PAGE);

function apply(root, check) {
  const work = [[MAIN, patchMain], [PAGE, patchPage]].map(([file, make]) => {
    const name = path.join(root, file), source = fs.readFileSync(name, 'utf8');
    return [name, source.includes(mark) ? null : make(source)];
  });
  if (!check) for (const [name, data] of work) if (data !== null) fs.writeFileSync(name, data);
  console.log('0037 quiet start: ' + (work.every((w) => w[1] === null) ? 'already there' : check ? 'ready' : 'patched'));
}
if (require.main === module) apply(process.argv[2], process.argv.includes('--check'));
module.exports = { patchMain, patchPage, MAIN, PAGE, MAIN_EDITS, PAGE_EDITS, mark };
