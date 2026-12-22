'use strict';
const $ = (id) => document.getElementById(id);
async function draw() {
  const s = await chrome.storage.local.get(['token', 'name', 'paused', 'status', 'recent']);
  $('paired').hidden = !s.token;
  $('pairing').hidden = !!s.token;
  if (!s.token) { if (s.status) $('err').textContent = s.status; return; }
  $('status').textContent = (s.name || 'This browser') + ': ' + (s.paused ? 'paused' : s.status || 'waiting');
  $('pause').textContent = s.paused ? 'Resume' : 'Pause';
  $('recent').textContent = '';
  for (const r of s.recent || []) {
    const li = document.createElement('li');
    li.textContent = new Date(r.at).toLocaleTimeString() + '  ' + r.text;
    li.title = li.textContent;
    $('recent').appendChild(li);
  }
}
$('pair').addEventListener('click', () => {
  $('err').textContent = '';
  chrome.runtime.sendMessage({ op: 'pair', code: $('code').value, name: $('name').value, port: Number($('port').value) || 47815 }, (r) => {
    if (!r || !r.ok) $('err').textContent = (r && r.error) || 'No answer.';
    else draw();
  });
});
$('pause').addEventListener('click', async () => {
  const { paused } = await chrome.storage.local.get('paused');
  await chrome.storage.local.set({ paused: !paused });
  if (paused) chrome.runtime.sendMessage({ op: 'wake' });
  draw();
});
$('forget').addEventListener('click', async () => { await chrome.storage.local.remove(['token', 'status']); draw(); });
chrome.storage.onChanged.addListener(draw);
draw();
