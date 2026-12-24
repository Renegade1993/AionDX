'use strict';

// Inserted into the MessageList module by apply.js. Only the message and pagination
// contexts change. The composer, pending command queue and mounted lane stay in place.
function laneRecovery(React, realtime, chats, list, older, decode, merge, key) {
  const held = new WeakSet();
  const whole = new Map();
  const moved = new Map();
  const waiting = new WeakMap();
  let tail = Promise.resolve();
  function enqueue(job, retry = true) {
    const attempt = tail.then(job);
    // Release the chain before appending the retry behind the other lanes.
    tail = attempt.catch(() => {});
    return attempt.catch(() => {
      if (retry) return enqueue(job, false);
      console.warn('[AionDX] Could not refresh one chat after reconnect');
    });
  }

  async function read(request) {
    // The stock list API has no AbortSignal. Only the winning result may change a lane.
    let timeout;
    try {
      return await Promise.race([
        request,
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(Error('Chat history timed out')), 15000);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }

  // The newest 200 rows, and up to four pages before them until they join the rows the window has.
  async function history(id, joins) {
    const query = { limit: 200, contentMode: 'compact' };
    const page = await read(list(id, query));
    for (let more = 4; more && page?.has_more_before && page.items.length && !joins(page.items); more--) {
      const before = await read(older(id, { ...query, before: page.oldest_cursor }));
      page.items = before.items.concat(page.items);
      page.oldest_cursor = before.oldest_cursor;
      page.has_more_before = before.has_more_before;
    }
    return page;
  }

  // Live pieces reach a list in steps. With 0027-fast-streams they wait for their batch, a second or more for a chat
  // out of sight, and then always in the list's own queue, which a timer empties. The saved copy can contain them
  // already. Put in after it they would show twice, so they go in first and the longer copy of the text wins.
  function handOver(setRows) {
    globalThis.__aiondxFlushStream?.();
    for (const empty of waiting.get(setRows) ?? []) empty();
  }

  // Called by each queue of a list, with the function that empties it.
  function queue(setRows, empty) {
    const all = waiting.get(setRows) ?? new Set();
    waiting.set(setRows, all.add(empty));
    return () => { all.delete(empty); };
  }

  // Counts the reloads that moved a chat's oldest cursor. An older page asked for before one is out of date.
  const moves = id => moved.get(id) ?? 0;

  // The core saves a text as finished once, when it is complete. The next text gets a new id.
  const finished = row => (row.type === 'text' || row.type === 'thinking') &&
    (row.status === 'finish' || row.status === 'error');

  // A busy or hidden window can still hold pieces of a text whose saved copy it has already loaded.
  function late(message) {
    return !!whole.get(message.conversation_id)?.has(key(message)) && !message.content?.replace;
  }

  // A live tool step carries its turn's id, a saved one its call's. A saved group can hold the calls of
  // several live rows. Tips share nothing but their words.
  function names(row) {
    const { type, content } = row;
    const calls = type === 'tool_group' ? (content ?? []).map(step => step.call_id)
      : [content?.call_id ?? content?.update?.tool_call_id];
    if (calls[0]) return calls.map(call => type + ':' + call);
    return [type === 'tips' ? 'tips:' + content?.content : key(row)];
  }

  const lasting = row => row.type !== 'tips'; // the same tip can come many times

  // Without a hole, the oldest row read was in the window before the reconnect, or the read goes back beyond
  // the window's oldest row. Rows that came in later prove nothing.
  function joins(saved, mine) {
    if (!mine?.length) return true;
    const start = saved.find(lasting);
    if (!start) return false;
    const known = new Set(mine.flatMap(names));
    const oldest = names(mine[0]);
    return names(start).some(name => known.has(name)) || saved.some(row => names(row).some(name => oldest.includes(name)));
  }

  function reconcile(id, saved, current, keys) {
    // Older loaded pages stay at the beginning. Only the overlapping rest is replaced.
    const ids = new Set(saved.map(row => row.id));
    const known = new Set(saved.filter(lasting).flatMap(names));
    const mine = current.filter(row => row.conversation_id === id);
    let first = mine.findIndex(row => ids.has(row.id) || names(row).some(name => known.has(name)) ||
      row.created_at >= saved[0].created_at);
    if (first < 0) first = mine.length;
    // Live tips can be a little older than the saved ones that start the page.
    const have = new Set(mine.filter(lasting).flatMap(names));
    const shared = saved.findIndex(row => names(row).some(name => have.has(name)));
    const edge = new Set(saved.slice(0, Math.max(shared, 0)).filter(row => !lasting(row)).flatMap(names));
    while (first && edge.has(names(mine[first - 1])[0])) first--;
    const rest = new Set(mine.slice(first));
    const copies = new Map();
    for (const row of rest) for (const name of names(row)) copies.set(name, [...copies.get(name) ?? [], row]);
    const shown = new Set(mine.map(row => row.id));
    for (const row of saved) {
      const found = [...new Set(names(row).flatMap(name => copies.get(name) ?? []))].filter(copy => rest.has(copy));
      if (found.length && !shown.has(row.id)) keys.set(row.id, keys.get(found[0].id) ?? found[0].id);
      if (row.type === 'text' && !finished(row)) {
        // Stock merge keeps the longer copy of a running text. A message in the middle splits the live one.
        if (found.length > 1) {
          for (const copy of found) rest.delete(copy);
          rest.add({ ...found[0], content: { ...found[0].content, content: found.map(copy => copy.content.content).join('') } });
        }
        continue;
      }
      // A finished text can have a gap here, or be longer than what the core kept of it.
      for (const copy of row.type === 'tips' ? found.slice(0, 1) : found) {
        rest.delete(copy);
        // Keep the steps of a live group that the saved copy does not have yet. Stock drops a row with a saved id or msg_id.
        const steps = row.type === 'tool_group' ? copy.content.filter(step => !known.has('tool_group:' + step.call_id)) : [];
        if (steps.length) rest.add({ ...copy, id: copy.id + '+', msg_id: copy.id + '+', content: steps });
      }
    }
    // Rows that are never saved go back between the others, so a running text stays last and keeps growing.
    const rows = [...mine.slice(0, first), ...merge(id, saved, [...rest])]
      .sort((a, b) => (a.created_at ?? Infinity) - (b.created_at ?? Infinity) || 0);
    const kept = new Set(rows.map(row => row.id));
    for (const old of keys.keys()) if (!kept.has(old)) keys.delete(old);
    return rows;
  }

  // Markdown keeps its text in a shadow root, a group of tool steps has one line for each.
  // A line that occurs once in its row can be found again.
  function lines(row) {
    const found = new Map();
    const note = line => found.set(line.textContent, found.has(line.textContent) ? null : line);
    row.querySelectorAll('.tool-group-summary__body > *').forEach(note);
    for (const host of row.querySelectorAll('.markdown-shadow')) {
      host.shadowRoot?.querySelectorAll('.markdown-shadow-body :is(p, li, tr, pre, h1, h2, h3, h4, h5, h6)').forEach(note);
    }
    return found;
  }

  // The reader has left the end of the list by scrolling up, until they are back there.
  function note(lane, box) {
    const top = box.scrollTop;
    const gap = box.scrollHeight - box.clientHeight - top;
    if (top < lane.top - 1 && gap > 4) lane.up = true;
    else if (gap <= 40) lane.up = false;
    lane.top = top;
  }

  // What is in view before a reload: the end of the list, or each row and line with its distance from the top edge.
  function look(lane, box) {
    note(lane, box);
    const place = { top: box.scrollTop, rows: [] };
    if (!lane.up && lane.end - box.scrollTop <= box.clientHeight) return place;
    const edge = box.getBoundingClientRect();
    const at = node => {
      const { top, bottom } = node.getBoundingClientRect();
      return bottom > edge.top && top < edge.bottom ? top - edge.top : null;
    };
    for (const row of box.querySelectorAll('[id^="message-"]')) {
      const offset = at(row);
      if (offset === null) { if (place.rows.length) break; continue; }
      const texts = [];
      for (const [text, line] of lines(row)) if (line && at(line) !== null) texts.push([text, at(line)]);
      place.rows.push({ row, offset, texts });
    }
    return place;
  }

  // After the reload: the first of those lines that is still there.
  function find(place) {
    for (const { row, offset, texts } of place.rows) {
      if (!row.isConnected) continue;
      const now = lines(row);
      const text = texts.find(([value]) => now.get(value));
      return text ? { line: now.get(text[0]), offset: text[1] } : { line: row, offset };
    }
  }

  // Put that line, or the end of the list, back where it was.
  function settle(place, box) {
    const move = place.line ? place.line.getBoundingClientRect().top - box.getBoundingClientRect().top - place.offset
      : box.scrollHeight - box.clientHeight - box.scrollTop;
    if (Math.abs(move) >= 1) box.scrollTop += move;
    place.top = box.scrollTop;
  }

  function useRecovery(id, rows, setRows, setPage, scroller) {
    const [lane] = React.useState(() => ({ keys: new Map(), place: null, loaded: false, top: 0, end: 0, up: false }));
    const box = scroller.current;
    React.useLayoutEffect(() => {
      lane.rows = rows;
      if (!lane.loaded) return;
      lane.loaded = false;
      const { place } = lane;
      if (place.rows.length) {
        held.add(rows);
        Object.assign(place, find(place));
        if (!place.line) {
          box.scrollTop = place.top;
          lane.place = null;
          return;
        }
        // The reader may have scrolled a little further since the look.
        place.offset -= box.scrollTop - place.top;
      }
      settle(place, box);
    }, [id, rows, scroller]);

    React.useEffect(() => {
      if (!box) return;
      const scrolled = () => note(lane, box);
      // New rows fill in after their first commit, and pictures can take much longer. Hold a line until the
      // reader scrolls, clicks or presses a key in the list, and the end of the list for two seconds.
      const release = () => { if (!lane.loaded) lane.place = null; };
      const resized = () => {
        const { place } = lane;
        const end = box.scrollHeight - box.clientHeight;
        if (place && !lane.loaded) {
          place.until ??= place.line ? Infinity : performance.now() + 2000;
          const moved = box.scrollTop - Math.min(place.top, end);
          const stayed = place.line ? Math.abs(moved) <= 1 && place.line.isConnected : moved >= -1;
          if (stayed && performance.now() < place.until) settle(place, box);
          else lane.place = null;
        }
        lane.end = end;
      };
      // AionUi's own ResizeObserver answers a frame late, and that frame would show the list in the wrong place.
      const Sizes = window.__AionSafeResizeObserver__ ? Object.getPrototypeOf(ResizeObserver) : ResizeObserver;
      const sizes = new Sizes(resized);
      sizes.observe(box);
      if (box.firstElementChild) sizes.observe(box.firstElementChild);
      box.addEventListener('scroll', scrolled, { passive: true });
      box.addEventListener('pointerdown', release);
      box.addEventListener('keydown', release);
      return () => {
        lane.place = null;
        lane.loaded = false;
        sizes.disconnect();
        box.removeEventListener('scroll', scrolled);
        box.removeEventListener('pointerdown', release);
        box.removeEventListener('keydown', release);
      };
    }, [box]);

    React.useEffect(() => {
      if (!id) return;
      let generation = 0;
      let owed = false;
      let before = null;
      const load = ended => {
        const run = ++generation;
        return enqueue(async () => {
          if (generation !== run) return;
          const page = await history(id, items => joins(items.map(decode), before));
          if (generation !== run) return;
          if (!Array.isArray(page?.items)) throw Error('No chat history response');
          if (ended) owed = false;
          before = null;
          if (!page.items.length) return;
          handOver(setRows);
          const saved = page.items.map(decode);
          whole.set(id, new Set(saved.filter(finished).map(key)));
          // A list that is not on screen has no place to keep.
          const box = scroller.current;
          lane.loaded = !!box?.clientHeight;
          lane.place = lane.loaded ? look(lane, box) : null;
          const oldest = lane.rows.find(row => row.conversation_id === id)?.id;
          // Scrolling up continues from the oldest row, which this read may have moved further back.
          const reached = saved.some(row => row.id === oldest);
          if (reached) moved.set(id, moves(id) + 1);
          setRows(current => reconcile(id, saved, current, lane.keys));
          setPage(previous => {
            const further = !previous.oldestCursor || reached;
            return {
              ...previous,
              oldestCursor: further ? page.oldest_cursor : previous.oldestCursor,
              newestCursor: page.newest_cursor ?? previous.newestCursor,
              hasMoreBefore: further ? page.has_more_before : previous.hasMoreBefore,
              hasMoreAfter: page.has_more_after,
            };
          });
        });
      };
      // The core saves a running answer every 20 pieces, so this read can miss the newest ones.
      // Read once more when the turn has ended.
      const stops = [
        realtime.reconnected.on(() => {
          owed = true;
          if (!before) {
            before = lane.rows.filter(row => row.conversation_id === id && lasting(row));
            // The user can have sent these during the disconnect.
            while (before.length > 1 && before.at(-1).position === 'right') before.pop();
          }
          return load(false);
        }),
        chats.turnCompleted.on(event => { if (owed && event.session_id === id) return load(true); }),
      ];
      return () => {
        generation++;
        lane.place = null;
        lane.loaded = false;
        lane.keys.clear();
        moved.delete(id);
        whole.delete(id);
        for (const stop of stops) stop();
      };
    }, [id, setRows, setPage, scroller]);

    // A saved row takes the place of the live row it replaces, and a group of steps that now starts earlier
    // its own old place. React then updates them instead of drawing them again.
    const used = new Set();
    return (ids, name, row) => {
      let key = ids.map(id => lane.keys.get(id)).find(old => old !== undefined && !used.has(old)) ?? name;
      while (used.has(key)) key += '+';
      used.add(key);
      for (const id of ids) lane.keys.set(id, key);
      return React.createElement(React.Fragment, { key }, React.cloneElement(row, { key: 'row' }));
    };
  }
  return { held, late, moves, queue, useRecovery };
}

module.exports = { laneRecovery };
