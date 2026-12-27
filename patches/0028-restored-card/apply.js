#!/usr/bin/env node
/**
 * AionDX patch 0028-restored-card: a permission question that comes back (after a reload, or in a second window) shows what it is about.
 *
 *   node patches\0028-restored-card\apply.js <extracted-asar-root>
 *
 * The first card is drawn from the tool call. A card that comes back is drawn from the question in GET /api/conversations/{id}/confirmations,
 * by another component that has only `command_type` to show. core-0051 adds the question's `raw_input` for the window. Both now go through
 * `about`, so they show the same: the command, and below it every other field; or the whole input; and what an ACP agent sent as `content` and
 * `locations`. A question that brings nothing says so. It is still the same card underneath, which sets all of it as text, with hidden and
 * direction-changing characters marked as [U+202E]. The restored card's badge comes from `command_type` when the question has no `action`.
 *
 * Each question has a row of its own. Stock looks a card's row up by its message id, which all rows of a turn share, so the card took the place
 * of the tool it asks about, and a second question the place of the first. Now it's found by the id of its request. Its buttons take no click
 * of the pointer until they have stood still for a moment, so one meant for the question above can't answer the one that moved there. A
 * question answered in another window goes away here too.
 *
 * Both cards also keep the line breaks of their title and their description, which are often the command itself. Stock joins all lines into
 * one and lets them grow; now a long one scrolls in its own place, like the detail below it, and the buttons stay where they are. As long as
 * the end of any of the boxes hasn't been in view, a line at the bottom of it says how many more lines there are: the app's own scrollbars
 * can't be seen until the pointer is over them. Rules at the end of the card's own style sheet, and `moreLines` in the page.
 *
 * SAFETY. Regexes that survive the bundler renaming variables, one match each, and the names of the card's styles, or nothing is written and
 * the exit code is 1. Re-running on a patched tree changes nothing.
 */
'use strict';

const fs = require('fs');
const path = require('path');

// {description:r,title:s,action:i,call_id:a,command_type:l}=o,
const PARTS = /\{description:\w+,title:\w+,action:(\w+),call_id:\w+,command_type:(\w+)\}=(\w+),/g;
// testIdPrefix:"message-permission",title:d,description:r&&r!==d?r:void 0,operationKind:cn(i),detail:l,options:m
const CARD = /(testIdPrefix:"message-permission",title:\w+,description:[^,]+,operationKind:\w+\()(\w+)\),detail:(\w+),(?=options:)/g;
// title:c,description:d&&d!==c?d:void 0,operationKind:cn(o.kind),detail:y,detailLabelKey:m?void 0:"messages.requestDetails",
const LIVE = /(testIdPrefix:"message-acp-permission",title:(\w+),description:)((\w+)&&\4!==\2\?\4:void 0,operationKind:\w+\((\w+)\.kind\),)detail:\w+,detailLabelKey:\w+\?void 0:"messages\.requestDetails",/g;
// label:t(h,{...y?.params,defaultValue:h}),intent:vs(_),testId:`message-permission-option-
const OPTION = /label:(\w+\(\w+,\{\.\.\.(\w+)\?\.params,defaultValue:\w+\}\)),(?=intent:\w+\(\w+\),testId:`message-permission-option-)/g;
// the card itself: its properties, the title, the description, the detail and the label of an option
// (LABEL: one here, two in the card of a question with several answers)
const PROPS = /\(\{requestKey:\w+,testIdPrefix:\w+,title:(\w+),description:(\w+),operationKind:\w+,detail:(\w+),detailLabelKey:\w+,(?=options:\w+,onConfirm:\w+\}\)=>\{)/g;
const DETAIL = /\w+&&(\w+)\.createElement\("div",\{className:(\w+)\.detailBlock\},\1\.createElement\((\w+),\{className:\2\.detailLabel\},(\w+)\(\w+\|\|"messages\.command"\)\),\1\.createElement\("code",\{className:\2\.detail,dir:"auto"\},(\w+)\)\),/g;
const LABEL = /(\{className:\w+\.optionLabel\},)(\w+\.label)\)/g;
// function ae(e){if(e.msg_id)return e.type==="thinking"?...   the key of a row in the index of message ids
const ROW_KEY = /function \w+\((\w+)\)\{(?=if\(\1\.msg_id\)return \1\.type==="thinking")/g;
// function tn(e){const t=new Map,...   that index
const INDEX = /function (\w+)\(\w+\)\{const (?:\w+=new Map,?){5};for\(/g;
// if(e.type==="permission"&&e.content?.call_id){const a=o.permission_call_idIndex.get(...   adding a message to the rows (0027 puts a check of its own into the first line)
const ADD = /function \w+\((\w+),(\w+),(\w+)\)\{if\(!\1(?:\|\|\w+\.\w+\(\1\))?\)return \2\|\|\[\];[^]{0,4000}?(?=if\(\1\.type==="permission"&&\1\.content\?\.call_id\)\{const \w+=\3\.permission_call_idIndex\.get\()/g;
// conversationTurnClock: is the question of the list already a row, and which rows go when it has been answered
const THERE = /(function \w+\(\w+,(\w+)\)\{return \w+\.some\((\w+)=>)(?=\3\.type==="permission"&&\3\.content\?\.call_id===\2\|\|\3\.type==="ask")/g;
const GONE = /(function \w+\(\w+,(\w+)\)\{return \w+\.filter\((\w+)=>)(?=\3\.type==="ask"\?!\(\2\.id&&)/g;
// ChannelModalContent: a person who wants to use a chat channel, and the button that lets them; one place for each channel
const PERSON = /(\w+)\.createElement\("span",\{className:"mx-8px"\},"\|"\),\w+\("settings\.assistant\.expiresInMinutes",\{count:\w+\(\w+\.expiresAt\)\}\)\)(?=\),\1\.createElement\("div",\{className:"flex items-center gap-8px"\},\1\.createElement\(\w+,\{type:"primary",[^]{0,120}?"settings\.assistant\.approve")/g;
const APPROVED = 'This person can make the agent act on this PC. You won\'t be asked, unless the assistant for this channel has a permission setting of its own.';
// function ha(e,t){return Array.isArray(t.questions)&&t.questions.length>0?{...type:"ask"   a question of the list as a row
const ROW = /(function \w+\(\w+,(\w+)\)\{return Array\.isArray\(\2\.questions\)&&\2\.questions\.length>0)(?=\?)/g;
// label:f?.name||`...`,intent:bs(f?.kind||"")   an option of the first card
// index: which agent a chat has. AionUi asks the assistant as it is set today first; what the chat was started with stands in its own record
const CHAT = /(function \w+\((\w+),(\w+)\)\{)(?=const \w+=\3\?\.trim\(\);if\(\w+\)return \w+;if\(!\2\)return;const \w+=\2\.assistant\?\.backend\?\.trim\(\);)/g;
const NAME = /label:((\w+)\?\.name\|\|`[^`]*`),(?=intent:\w+\(\2\?\.kind\|\|""\))/g;
const STYLE_DONE = '/* AionDX 0028 */';
const DONE = /window\.__aionDxAbout=/, CLOCK_DONE = '/*AIONDX-0028*/';

/**
 * What a card shows below its title and its description: { detail, detailLabelKey, dxMore: [[label, text], ...] }. `shown` is the title and the
 * description on the card: the input's own description is left out below only when it stands there. Runs in the page.
 */
function about(q) {
  const input = q.input, more = [], KEY = 'messages.requestDetails';
  const text = (x) => { try { return typeof x === 'string' ? x : JSON.stringify(x, null, 2); } catch { return 'These details can\'t be shown.'; } };
  const out = { detail: undefined, dxMore: more };
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const rest = { ...input }, mcp = /^mcp__/.test(q.title || '');
    const main = mcp ? undefined : ['command', 'cmd'].find((k) => typeof input[k] === 'string' && input[k]);
    if (main) { out.detail = input[main]; delete rest[main]; }
    if (!mcp && typeof rest.description === 'string' && rest.description && q.shown.includes(rest.description)) delete rest.description;
    if (Object.keys(rest).length) { if (main) more.push([KEY, text(rest)]); else { out.detail = text(rest); out.detailLabelKey = KEY; } }
  } else if (input !== undefined && input !== null && input !== '') { out.detail = text(input); out.detailLabelKey = KEY; }
  // one box for all of it: however many parts an agent sends, the command above and the buttons below stay in view
  // the agent's own lines are set off with a bar, so that none of them can pass for one of these headings
  const sent = [], bar = (t) => t.split(/\r\n|[\n\r\u2028\u2029\u0085]/).map((l) => '  | ' + l).join('\n'), path = (x) => (typeof x === 'string' ? JSON.stringify(x).slice(1, -1).replace(/\\\\/g, '\\') : text(x));
  for (const c of Array.isArray(q.content) ? q.content : []) {
    if (c && c.type === 'diff' && typeof c.new_text === 'string') {
      sent.push('Change to ' + path(c.path) + ', before:\n' + (typeof c.old_text === 'string' ? bar(c.old_text) : '(no text before: a new file, or the agent didn\'t say)'), 'Change to ' + path(c.path) + ', after:\n' + (c.new_text ? bar(c.new_text) : '(empty)'));
    } else if (c && c.type === 'not_shown') {   // the core's word for a piece that it can't pass on
      sent.push('Not shown here: ' + (c.kind === 'terminal' ? 'what a terminal of the agent says' : c.kind === 'image' ? 'a picture' : 'something this card can\'t show') + '. The agent sent it with this question.');
    } else sent.push(c && c.type === 'content' && c.content && c.content.type === 'text' && typeof c.content.text === 'string' ? 'Text:\n' + bar(c.content.text) : 'Something else:\n' + bar(String(text(c))));
  }
  if (Array.isArray(q.locations) && q.locations.length) sent.push('Places:\n' + bar(q.locations.map((l) => (l && typeof l.path === 'string' && Object.keys(l).every((k) => k === 'path' || (k === 'line' && (l.line === null || typeof l.line === 'number'))) ? l.path + (typeof l.line === 'number' ? ', line ' + l.line : '') : text(l))).join('\n')));
  if (q.output !== undefined && q.output !== null) sent.push('Output so far:\n' + bar(String(text(q.output))));
  if (sent.length) more.push(['Sent with the question', sent.join('\n\n')]);
  if (q.title === 'ExitPlanMode') more.push(['What Allow does', 'It ends plan mode: the agent may then go ahead. This question doesn\'t say which mode follows, or whether it asks before each step.']);
  if (!out.detail && !more.length && (!input || !Object.keys(input).length)) { out.detail = q.before || 'No command, input or change came with this question.'; if (!q.before) out.detailLabelKey = KEY; }
  return out;
}

/** Text of an agent for the card: what can't be seen, or turns the text around, is marked where it stands. Runs in the page. */
function plain(x) {
  if (x === undefined || x === null || x === '') return x;
  const s = typeof x === 'string' ? x : JSON.stringify(x);
  return s.replace(/[\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/gu, (ch, at) => {
    const before = s.slice(Math.max(0, at - 2), at);   // a joiner or a selector inside an emoji is part of what shows
    if (ch === '\u200d' && /(\p{Extended_Pictographic}|\p{Emoji_Modifier}|\ufe0f)$/u.test(before) && /^\p{Extended_Pictographic}/u.test(s.slice(at + 1, at + 3))) return ch;
    if (ch === '\ufe0f' && /(\p{Extended_Pictographic}|[0-9#*])$/u.test(before)) return ch;
    return '[U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + ']';
  });
}

/** What "always" covers, when the core says so (Aion CLI). Runs in the page. */
function always(label, option) {
  const covers = option && option.params && option.params.covers;
  if (!option || option.value !== 'proceed_always' || covers === undefined || covers === null) return label;
  const what = new Map([['commands', 'all commands'], ['edits_in_folder', 'edits in this chat\'s folder'], ['mcp_tools', 'all MCP tools'],
    ['reading', 'reading and skills that run no commands'], ['leaving_plan_mode', 'leaving plan mode'], ['this_file', 'changes to this file'], ['project_notes', 'the agent\'s notes for this project'], ['this_skill', 'this skill as shown here']]).get(covers);
  return what ? 'Always allow ' + what + ', until this agent restarts' : 'Always allow (this agent decides what it covers)';
}

/** Claude takes "Allow Always" for this one call and asks again the next time, so its button says so. Not on the card for leaving plan
 *  mode: Claude picks the mode that follows, and it may be one that doesn't ask. `message` is the card's. Runs in the page. */
function again(label, value, message) {
  const c = message.content || {};
  if ([c.title, c.tool_call?.title].includes('ExitPlanMode')) return label;
  return (window.__aionDxAgents || {})[message.conversation_id] === 'claude' && /^allow_always(@|$)/.test(value) && /^(allow always|always allow)$/i.test(String(label).trim()) ? 'Allow (this agent will ask again)' : label;
}

/** An option's name is the agent's to choose, its kind says what it does. Unless the name says the same in words this knows, the kind is told. Runs in the page. */
function does(label, kind) {
  const no = /\b(no|not|reject|deny|refuse|decline|cancel|never|stop|block|abort|dismiss)\b/i.test(label), yes = /\b(yes|allow|approve|accept)\b/i.test(label);
  const always = kind === 'allow_always' && !/\b(always|session|again|all|every|remember|forever)\b/i.test(label);
  if (/^allow/.test(kind) && (!yes || no)) return label + (kind === 'allow_always' ? ' (this allows it, always)' : ' (this allows it)');
  if (always) return label + ' (always)';
  if (/^reject/.test(kind) && (!no || yes)) return label + ' (this refuses it)';
  return label;
}

/** Puts a question among the rows: it has its own, found by the id of its request. Runs in the page. */
function addQuestion(rows, e) {
  const key = (m) => (m.type === 'acp_permission' ? m.content?.tool_call?.tool_call_id : m.type === 'ask' ? m.content?.request_id : m.type === 'permission' ? m.content?.call_id : undefined);
  const id = key(e), at = id ? rows.findIndex((m) => key(m) === id) : -1;
  if (at < 0) return rows.concat(e);
  // sent again: the same place. The same id in another turn is another question (an agent may count from 0 again): the old card goes.
  if (rows[at].type === e.type && rows[at].msg_id === e.msg_id) return rows.map((m, i) => (i === at ? { ...m, ...e, content: e.content } : m));
  return rows.filter((m) => key(m) !== id).concat(e);
}

function patchCard(text) {
  if (DONE.test(text)) {
    // written over an older 0028, only half of it would be new
    if (!text.includes('__aionDxAgain')) throw new Error('this window has an older version of this patch: start from the stock window');
    return text;
  }
  const found = Object.entries({ PARTS, CARD, LIVE, NAME, OPTION, PROPS, DETAIL, LABEL, ROW_KEY, INDEX, ADD }).map(([name, re]) => [name, [...text.matchAll(re)]]);
  const wrong = found.filter(([name, all]) => all.length !== (name === 'LABEL' ? 3 : 1)).map(([name, all]) => name + ' ' + all.length);
  const m = Object.fromEntries(found.map(([name, all]) => [name, all[0]]));
  if (wrong.length || m.CARD[2] !== m.PARTS[1] || m.CARD[3] !== m.PARTS[2] || m.DETAIL[5] !== m.PROPS[3]) throw new Error('the permission card: unexpected matches: ' + (wrong.join(', ') || 'other names'));
  const question = m.PARTS[3], index = m.INDEX[1];
  // the message whose card this is: the one the component around it was given
  const chat = (at) => { const all = [...text.slice(0, at).matchAll(/\(\{message:(\w+)\}\)=>/g)]; if (!all.length) throw new Error('the permission card: no message around an option'); return all.at(-1)[1]; };
  // imports come first in a module, but a statement after them may stand anywhere: at the end it runs before anything is drawn
  return text
    .replace(CARD, (all, head, action, was) => head + action + '||' + was + '),...window.__aionDxAbout({input:' + question + '.raw_input,title:' + question + '.title,shown:[' + question + '.title,' + question + '.description],content:' + question + '.content,locations:'
      + question + '.locations,before:!' + action + '&&/^(read|edit|execute)$/.test(' + was + ')?void 0:' + was + '}),')
    .replace(LIVE, (all, head, title, rest, description, call) => head + 'typeof ' + description + '=="string"&&' + rest + '...window.__aionDxAbout({input:' + call + '.raw_input,title:' + call + '.title,shown:[' + title + ',' + description + '],content:' + call + '.content,locations:' + call + '.locations,output:' + call + '.raw_output}),')
    .replace(OPTION, (all, label, option) => 'label:window.__aionDxAlways(window.__aionDxDoes(window.__aionDxAgain(' + label + ',String(' + option + '?.value),' + chat(m.OPTION.index) + '),' + option + '?.params?.kind),' + option + '),')
    .replace(NAME, (all, label, option) => 'label:window.__aionDxDoes(window.__aionDxAgain(' + label + ',String(' + option + '?.option_id),' + chat(m.NAME.index) + '),' + option + '?.kind),')
    .replace(DETAIL, (all, react, css, label, t) => all + '(dxMore||[]).map(([dxL,dxT],dxI)=>' + react + '.createElement("div",{key:dxI,className:' + css + '.detailBlock},' + react + '.createElement(' + label + ',{className:' + css + '.detailLabel},dxL.startsWith("messages.")?'
      + t + '(dxL):window.__aionDxPlain(dxL)),' + react + '.createElement("code",{className:' + css + '.detail,dir:"auto"},window.__aionDxPlain(dxT)))),')
    .replace(PROPS, (all) => all + 'dxMore,')
    .replace(/(,dxMore,options:\w+,onConfirm:\w+\}\)=>\{)/, (all) => all + [m.PROPS[1], m.PROPS[2], m.PROPS[3]].map((v) => v + '=window.__aionDxPlain(' + v + ');').join(''))
    .replace(LABEL, (all, head, label) => head + 'window.__aionDxPlain(' + label + '))')
    .replace(ADD, (all, e, rows, at) => all + 'if(' + e + '.type==="acp_permission"||' + e + '.type==="ask"){const dxR=window.__aionDxAdd(' + rows + ',' + e + ');Object.assign(' + at + ',' + index + '(dxR));return dxR}')
    .replace(ROW_KEY, (all, e) => all + 'if(' + e + '.type==="acp_permission"||' + e + '.type==="ask"||' + e + '.type==="permission")return;')
    + '\n;window.__aionDxAbout=' + about.toString() + ';\nwindow.__aionDxPlain=' + plain.toString() + ';\nwindow.__aionDxAlways=' + always.toString() + ';\nwindow.__aionDxDoes=' + does.toString() + ';\nwindow.__aionDxAgain=' + again.toString() + ';\nwindow.__aionDxAdd=' + addQuestion.toString()
    + ';\n(' + moreLines.toString() + ')(' + JSON.stringify(boxNames(text)) + ');\n(' + standStill.toString() + ')();\n';
}

/** Notes which agent a chat was started with, from its own record, before its cards are drawn. One whose record names none isn't noted. */
function patchChat(text) {
  if (text.includes('__aionDxAgents')) return text;
  const chats = [...text.matchAll(CHAT)];
  if (chats.length !== 1) throw new Error('the chat of an agent: ' + chats.length + ' matches');
  return text.replace(CHAT, (all, head, chat) => head + '{const a=String(' + chat + '?.assistant?.backend||' + chat + '?.type==="acp"&&' + chat + '.extra?.backend||"").trim();if(a&&' + chat + '.id)(window.__aionDxAgents=window.__aionDxAgents||{})[' + chat + '.id]=a}');
}

/** An answered question goes away in every window, and one that is on screen isn't added again from the list of open ones. */
function patchClock(text) {
  if (text.includes(CLOCK_DONE)) return text;
  const there = [...text.matchAll(THERE)], gone = [...text.matchAll(GONE)], row = [...text.matchAll(ROW)];
  if (there.length !== 1 || gone.length !== 1 || row.length !== 1) throw new Error('the list of open questions: ' + [there.length, gone.length, row.length] + ' matches');
  // an agent's real question for the user has no input beside it; a request with `questions` somewhere in its input is a request
  return CLOCK_DONE + text.replace(ROW, (all, head, q) => head + '&&!' + q + '.raw_input')
    .replace(THERE, (all, head, id, m) => head + m + '.type==="acp_permission"&&' + m + '.content?.tool_call?.tool_call_id===' + id + '||')
    .replace(GONE, (all, head, a, m) => head + m + '.type==="acp_permission"?!(' + a + '.id&&' + m + '.content?.tool_call?.tool_call_id===' + a + '.id||' + a + '.call_id&&' + m + '.content?.tool_call?.tool_call_id===' + a + '.call_id):');
}

/** The card's class names. They carry a hash of the file they were built from, the same in the script and in the style sheet. */
function boxNames(text) {
  const all = (re) => [...new Set([...text.matchAll(re)].map((m) => m[1]))];
  const hashes = all(/[."]_optionsFieldset_(\w+?)_\d+["{]/g);
  const names = hashes.length === 1 && ['title', 'description', 'detail', 'optionLabel'].map((what) => all(new RegExp('[."](_' + what + '_' + hashes[0] + '_\\d+)(?=["{])', 'g')));
  if (!names || names.some((n) => n.length !== 1)) throw new Error('the permission card\'s styles: ' + JSON.stringify(names || hashes));
  return names.map((n) => n[0]);
}

/**
 * Says at the bottom of a box how much of its text is below, until its end has been in view. The boxes of a card share the height the chat
 * has, so that the beginning of each and the buttons are in view together. Where that can't be, a line at the buttons says so. Runs in the page.
 */
function moreLines(names) {
  const boxes = names.map((n) => document.getElementsByClassName(n)), known = new WeakMap(), NOTE = 'data-aiondx-more', UP = 'data-aiondx-up', ROW = 'data-aiondx-row';
  const STRIP = 17, LINE = 22, UNDER = 48, LEAST = 64, hash = names[0].split('_')[2];   // pixels: the note, the line at the buttons, the free place under a card, the smallest box
  let asked = false;
  const below = (e) => e.scrollHeight - e.scrollTop - e.clientHeight;
  /**
   * In a low chat the answers stand side by side, if all of them fit into one row uncut; the order stays. Low is a chat in which the card with its
   * answers one below the other doesn't fit, whichever way they stand right now, so this doesn't go to and fro.
   */
  const row = ({ card, list, field, parts }) => {
    const group = field.querySelector('[role="group"]'), answers = group ? [...group.children] : [];
    if (answers.length < 2) return;
    let k = known.get(group);
    const text = answers.map((b) => b.textContent).join('\n'), wide = group.clientWidth;
    if (!k || k.text !== text || k.wide !== wide) {
      group.removeAttribute(ROW);
      k = { text, wide, high: group.offsetHeight, fits: false };
      if (!answers.some((b) => b.className.includes('loading'))) {
        group.setAttribute(ROW, '');
        k.fits = group.scrollWidth <= group.clientWidth && answers.every((b) => { const l = b.lastElementChild; return b.scrollWidth <= b.clientWidth && (!l || (l.scrollWidth <= l.clientWidth && l.scrollHeight <= l.clientHeight + 1)); });
        known.set(group, k);
      }
    }
    const most = Math.max(LEAST, Math.min(innerHeight * 0.3, 320)), rest = parts.slice(1);
    const other = card.offsetHeight - (field.hasAttribute(UP) ? LINE : 0) - group.offsetHeight + k.high - rest.reduce((n, e) => n + e.offsetHeight, 0);
    const needs = rest.reduce((n, e) => n + Math.max(LEAST, Math.min(e.scrollHeight - (e.hasAttribute(NOTE) ? STRIP : 0), most)), 0);
    group.toggleAttribute(ROW, k.fits && other + needs + UNDER > list.clientHeight);
  };
  /** Each box gets what it needs or an equal part of what is there, the short ones first. */
  const share = ({ card, list, field, parts }) => {
    const most = Math.max(LEAST, Math.min(innerHeight * 0.3, 320)), rest = parts.slice(1);
    let room = list.clientHeight - UNDER - card.offsetHeight + (field.hasAttribute(UP) ? LINE : 0) + rest.reduce((n, e) => n + e.offsetHeight, 0), left = rest.length, spare = 16;   // the card's own edge may go before a last line does
    for (const [e, needs] of rest.map((e) => [e, e.scrollHeight - (e.hasAttribute(NOTE) ? STRIP : 0)]).sort((a, b) => a[1] - b[1])) {
      const own = e.classList.contains(names[2]) ? STRIP : 0;   // a detail's note has a place of its own
      const gets = Math.max(LEAST, Math.min(Math.floor(room / left--), most + own)), whole = needs <= Math.min(gets + spare, most);
      if (whole) spare -= Math.max(0, needs - gets);
      room -= whole ? needs : gets;
      const high = (whole ? Math.max(needs, LEAST) : gets - own) + 'px';
      if (e.style.getPropertyValue('--aiondx-high') !== high) e.style.setProperty('--aiondx-high', high);
    }
  };
  const all = () => {
    if (boxes.every((l) => !l.length)) return;
    const cards = [];
    for (const field of document.querySelectorAll('[class*="_optionsFieldset_' + hash + '_"]')) {
      const card = field.closest('[class*="_card_' + hash + '_"]'), list = card && card.closest('[data-testid="message-list-scroller"]');
      if (!list || !card.clientHeight) continue;
      if (!known.has(list)) { known.set(list, {}); sizes.observe(list); }
      cards.push({ card, list, field, end: below(list) <= 2, parts: [...card.querySelectorAll(names.slice(0, 3).map((n) => '.' + n).join())] });
    }
    // a chat that shows its end goes on showing it when something grows here
    const stay = () => { for (const { list, end } of cards) if (end && below(list) > 2) list.scrollTop = list.scrollHeight; };
    cards.forEach(row);
    cards.forEach(share);
    for (const l of boxes) for (const e of l) look(e);
    stay();
    for (const { list, field, parts } of cards) {   // at the end of the chat all of it stands lower once the line is gone
      const top = list.getBoundingClientRect().top - (field.hasAttribute(UP) && below(list) <= 2 ? LINE : 0);
      field.toggleAttribute(UP, parts.some((e) => e.getBoundingClientRect().top < top - 1));
    }
    stay();
  };
  const look = (e) => {
    if (!e.clientHeight) return;   // not laid out
    let k = known.get(e);
    if (!k) sizes.observe(e);
    // other text, or other lines of it: nobody has seen its end yet
    if (!k || k.text !== e.textContent || k.wide !== e.offsetWidth) known.set(e, k = { text: e.textContent, wide: e.offsetWidth, read: false });
    if (below(e) <= 2) k.read = true;
    if (k.read) { e.removeAttribute(NOTE); return; }
    if (!e.hasAttribute(NOTE)) e.setAttribute(NOTE, 'more');   // the note covers a line of its own, which counts as well
    const n = Math.max(1, Math.round(below(e) / (parseFloat(getComputedStyle(e).lineHeight) || 16)));
    const says = n + (n === 1 ? ' more line' : ' more lines') + ', scroll to read';
    if (e.getAttribute(NOTE) !== says) e.setAttribute(NOTE, says);
  };
  const soon = () => { if (!asked) { asked = true; requestAnimationFrame(() => { asked = false; all(); }); } };
  const sizes = new ResizeObserver(soon);
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  // a box, or the chat itself
  document.addEventListener('scroll', (ev) => { if (!known.has(ev.target)) return; if (known.get(ev.target).text === undefined) soon(); else look(ev.target); }, { capture: true, passive: true });
  addEventListener('resize', soon);
  soon();
}

/** Chats from Telegram and the like run without asking, so approving a person is the only question there is. It says so beside the button. */
function patchChannels(text) {
  if (text.includes(CLOCK_DONE)) return text;
  const people = [...text.matchAll(PERSON)], buttons = text.split('"settings.assistant.approve"').length - 1;
  if (!people.length || people.length !== buttons) throw new Error('the page for chat channels: ' + people.length + ' people for ' + buttons + ' buttons');
  return CLOCK_DONE + text.replace(PERSON, (all, react) => all + ',' + react + '.createElement("div",{className:"text-12px text-t-primary mt-4px","data-testid":"aiondx-channel-approve-note"},' + JSON.stringify(APPROVED) + ')');
}

/**
 * A click of the pointer counts for the button it was meant for: one that has stood still for a moment, or one the pointer was moved onto
 * itself. A button that has just come, or slid under a resting pointer because something above it grew, takes none. Runs in the page.
 */
function standStill() {
  const BUTTONS = '[data-testid^="message-acp-permission-option-"],[data-testid^="message-permission-option-"],[data-testid="message-question-submit"],[data-testid="message-question-decline"]', STILL = 600;
  const at = new WeakMap();
  let aimed = null, last = '', x, y, under = null, any = false;
  const look = (b) => {
    const r = b.getBoundingClientRect(), now = performance.now();
    let k = at.get(b);
    if (!k) at.set(b, k = { came: now, since: now });
    // its size counts too: one that grows where it stands can come to lie under a pointer that rested on another
    else if ([k.x - r.left, k.y - r.top, k.w - r.width, k.h - r.height].some((d) => Math.abs(d) > 2)) k.since = now;
    if (k.since === now) { k.x = r.left; k.y = r.top; k.w = r.width; k.h = r.height; k.px = x; k.py = y; }   // else the old place stays, so that a slow slide adds up; px, py: where the pointer was
    return k;
  };
  // when the page brings another button under the resting pointer, that one waits, also if the hand trembles on it
  const came = () => {
    const b = any && x !== undefined ? document.elementFromPoint(x, y)?.closest(BUTTONS) ?? null : null;
    if (b === under) return;
    under = b; aimed = null;
    if (b) Object.assign(look(b), { since: performance.now(), px: x, py: y });
  };
  const waits = (b) => { const k = look(b), now = performance.now(); return now - k.since < STILL && (now - k.came < STILL || aimed !== b); };
  setInterval(() => { const all = document.querySelectorAll(BUTTONS); any = all.length > 0; came(); for (const b of all) b.toggleAttribute('data-aiondx-soon', waits(b)); }, 100);
  // the browser also reports a move when only the page has moved
  document.addEventListener('pointermove', (ev) => {
    if (!ev.isTrusted) return;
    const here = ev.screenX + ',' + ev.screenY, moved = here !== last, b = ev.target instanceof Element ? ev.target.closest(BUTTONS) : null;
    if (moved) {
      last = here; came();
      // a few pixels right after a button moved are no way onto it
      if (b !== under) { under = b; const k = b && look(b); aimed = k && performance.now() - k.since < STILL && Math.hypot(ev.clientX - k.px, ev.clientY - k.py) < 8 ? null : b; }
    }
    x = ev.clientX; y = ev.clientY;
    if (!moved) came();
  }, { capture: true, passive: true });
  document.addEventListener('click', (ev) => {
    const b = ev.isTrusted && ev.detail > 0 && ev.target instanceof Element && ev.target.closest(BUTTONS);   // detail 0 is the keyboard, which picks its button by focus
    if (b) came();
    if (b && waits(b)) { ev.preventDefault(); ev.stopImmediatePropagation(); }
  }, true);
}

/** Title and description keep their lines and scroll when they are long. The names carry a hash of the file they were built from. */
function patchStyle(css) {
  if (css.includes(STYLE_DONE)) return css;
  const [title, description, detail, option] = boxNames(css).map((n) => '.' + n), all = [title, description, detail, option];
  return css + '\n' + STYLE_DONE + title + ',' + description + '{white-space:pre-wrap;overflow:auto}' + title + '{max-height:102px}' + description + '{max-height:var(--aiondx-high,min(30vh,320px))}' + option + '{max-height:58px;overflow:auto}'
    // a detail gets as high as a description, so a small change can be seen whole; its note about what is below has 17 pixels of its own and covers no line
    + detail + '{max-height:var(--aiondx-high,min(30vh,320px))}' + detail + '[data-aiondx-more]{max-height:calc(var(--aiondx-high,min(30vh,320px)) + 17px)}'
    + '[data-aiondx-up]::before{content:"The beginning of this question is further up. Scroll up to read it.";display:block;height:22px;overflow:hidden;font:600 12px/16px var(--font-sans,system-ui,sans-serif);color:var(--color-text-1)}'
    // answers side by side: each as wide as its words at least, on one line
    + '[data-aiondx-row]{flex-direction:row!important}[data-aiondx-row]>.arco-btn.arco-btn.arco-btn{width:auto;flex:1 1 auto;min-width:max-content;border-top:0}[data-aiondx-row]>.arco-btn.arco-btn.arco-btn+.arco-btn{border-top:0;border-inline-start:1px solid var(--color-border-2)}'
    + '[data-aiondx-row]>.arco-btn ' + option + '{white-space:nowrap;text-align:center}'
    // three times the name: stronger than the app's own rule for a hovered box in the dark theme
    + all.map((n) => n + n + n + '::-webkit-scrollbar-thumb').join() + '{background:rgba(127,127,127,.6)}'
    + all.map((n) => n + '[data-aiondx-more]::after').join() + '{content:attr(data-aiondx-more);display:block;position:sticky;bottom:0;padding-top:1px;font:600 11px/16px var(--font-sans,system-ui,sans-serif);'
    + 'white-space:nowrap;color:var(--color-text-1);background:linear-gradient(var(--color-fill-3),var(--color-fill-3)),var(--color-bg-2);user-select:none}[data-aiondx-soon]{opacity:.55;cursor:default}\n';
}

function main(argv) {
  const root = argv[0];
  if (!root || argv.length > 1) { console.error((root ? '0028: nothing was changed, this is unknown: ' + argv.slice(1).join(' ') + '\n' : '') + 'usage: node apply.js <extracted-asar-root>'); return 2; }
  const dir = path.join(root, 'out', 'renderer', 'assets');
  try {
    const files = fs.readdirSync(dir).filter((n) => n.endsWith('.js')).map((n) => path.join(dir, n));
    const hits = files.filter((f) => /testIdPrefix:"message-permission"/.test(fs.readFileSync(f, 'utf8')));
    if (hits.length !== 1) throw new Error('expected the permission card in 1 file, found ' + hits.length);
    const sheets = fs.readdirSync(dir).filter((n) => n.endsWith('.css')).map((n) => path.join(dir, n)).filter((f) => /\._optionsFieldset_/.test(fs.readFileSync(f, 'utf8')));
    if (sheets.length !== 1) throw new Error('expected the card\'s styles in 1 file, found ' + sheets.length);
    const clocks = files.filter((f) => /^conversationTurnClock-/.test(path.basename(f)));
    if (clocks.length !== 1) throw new Error('expected the list of open questions in 1 file, found ' + clocks.length);
    const pages = files.filter((f) => /^ChannelModalContent-/.test(path.basename(f)));
    if (pages.length !== 1) throw new Error('expected the page for chat channels in 1 file, found ' + pages.length);
    const chats = files.filter((f) => /^index-/.test(path.basename(f)) && /\.assistant\?\.backend\?\.trim\(\)/.test(fs.readFileSync(f, 'utf8')));
    if (chats.length !== 1) throw new Error('expected the name of a chat\'s agent in 1 file, found ' + chats.length);
    const chat = fs.readFileSync(chats[0], 'utf8'), named = patchChat(chat);
    const page = fs.readFileSync(pages[0], 'utf8'), noted = patchChannels(page);
    const before = fs.readFileSync(hits[0], 'utf8'), after = patchCard(before);
    const clock = fs.readFileSync(clocks[0], 'utf8'), counted = patchClock(clock);
    const css = fs.readFileSync(sheets[0], 'utf8'), styled = patchStyle(css);
    if (after === before && styled === css && counted === clock && noted === page && named === chat) { console.log('0028: already done'); return 0; }
    fs.writeFileSync(hits[0], after);
    fs.writeFileSync(sheets[0], styled);
    fs.writeFileSync(clocks[0], counted);
    fs.writeFileSync(pages[0], noted);
    fs.writeFileSync(chats[0], named);
    console.log('0028: a restored permission card shows what it is about, in ' + path.basename(hits[0]));
    return 0;
  } catch (e) {
    console.error('0028: ' + e.message);
    return 1;
  }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { patchCard, patchStyle, patchClock, patchChannels, patchChat, about, plain, always, does, again, addQuestion };
