// ============================================================
//  非傳統路線紀錄小幫手：手機 App（JavaScript 前端）
//  畫面在這裡；找紀錄、整理紀錄交給後端 Python（API）。
//  按「存到手機」的東西放在 localStorage，山上沒網路也看得到。
// ============================================================

// 後端在哪裡：在自己電腦測試時用本機，放上網後用 Render
const API = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? 'http://127.0.0.1:8000'
  : 'https://trip-report-api-sg.onrender.com';
const ICONS = { 營地: '⛺', 水源: '💧', 路況: '🥾', 植被: '🌲', 地形落差: '⛰️' };
const $ = id => document.getElementById(id);

// ---------- 小工具：做 HTML 元素（用 textContent 放文字，紀錄裡有怪符號也不會壞掉） ----------
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(kid));
  }
  return el;
}
const show = (box, ...kids) => box.replaceChildren(...kids.flat());
const loading = msg => h('div', { class: 'loading' }, '⏳ ' + msg);

// ---------- 跟後端要資料 ----------
async function call(path, body) {
  if (!navigator.onLine) throw new Error('現在沒有網路。已存的紀錄可以到「💾 已存」看。');
  // 免費主機沒人用會睡著，第一次叫醒要 30～60 秒，先提醒使用者
  const slow = setTimeout(() => note('後端睡著了，正在叫醒它（第一次約 30～60 秒）…'), 4000);
  try {
    const res = await fetch(API + path, body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {});
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || '後端出錯了');
    return data;
  } catch (e) {
    throw new Error(e.message === 'Failed to fetch' ? '連不到後端，等一下再試試。' : e.message);
  } finally {
    clearTimeout(slow);
    note('');
  }
}
function note(msg) { $('notice').textContent = msg; $('notice').hidden = !msg; }

// ---------- 分頁 ----------
function openTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.hidden = t.id !== 'tab-' + name);
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  if (name === 'saved') drawSaved();
  if (name === 'est') drawPicked();
  window.scrollTo(0, 0);
}
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => openTab(b.dataset.tab));

// ---------- 網路狀態 ----------
function drawNet() {
  $('net').textContent = navigator.onLine ? '● 有網路' : '● 離線';
  $('net').classList.toggle('off', !navigator.onLine);
}
addEventListener('online', drawNet);
addEventListener('offline', drawNet);
drawNet();

// ---------- 存到手機（localStorage） ----------
const store = {
  all: () => JSON.parse(localStorage.getItem('saved') || '[]'),
  put(item) {
    const list = store.all().filter(x => x.id !== item.id);
    list.unshift(item);
    localStorage.setItem('saved', JSON.stringify(list));
  },
  remove(id) { localStorage.setItem('saved', JSON.stringify(store.all().filter(x => x.id !== id))); },
};

// ============================================================
//  🔎 搜尋
// ============================================================
let found = [];
$('search-form').onsubmit = async e => {
  e.preventDefault();
  const name = $('search-name').value.trim();
  if (!name) return;
  const q = encodeURIComponent(name);
  // 程式不能自動搜的地方（健行筆記、臉書），開 Google 讓使用者自己找
  show($('search-links'),
    h('a', { href: `https://www.google.com/search?q=${encodeURIComponent(name + ' 紀錄 (site:hiking.biji.co OR site:ptt.cc)')}`, target: '_blank' }, '🌐 Google 搜健行筆記'),
    h('a', { href: `https://www.google.com/search?q=${encodeURIComponent(name + ' 紀錄 site:facebook.com')}`, target: '_blank' }, '📘 Google 搜臉書'));
  $('search-links').hidden = false;
  show($('search-list'), loading('到 PTT、清大、登山補給站找「' + name + '」…'));
  try {
    found = await call('/search?name=' + q);
    drawFound();
  } catch (err) {
    show($('search-list'), h('div', { class: 'empty' }, '😢 ' + err.message));
  }
};

function drawFound() {
  if (!found.length) {
    return show($('search-list'), h('div', { class: 'empty' }, '找不到紀錄。試試完整山名，或用上面的 Google 找。'));
  }
  show($('search-list'), found.map(r => h('div', { class: 'card' },
    h('div', { class: 'meta' },
      h('span', { class: 'chip date' }, '🗓️ ' + (r.date || '日期不明')),
      h('span', { class: 'chip' }, r.source),
      h('span', { class: r.detail ? 'chip' : 'chip warn' }, r.detail ? '📝 詳細紀錄' : '📋 只有行程表'),
      `📍 ${r.region.join('、') || '看不出地區'}・提到 ${r.score} 次`),
    h('div', { class: 'title' }, r.title),
    h('div', {}, (r.keywords || []).map(w => h('span', { class: 'mini' }, w))),
    r.mention ? h('div', { class: 'said' }, '💬「' + r.mention + '…」') : null,
    h('div', { class: 'acts' },
      h('button', { class: 'primary', onclick: () => readUrl(r.url, r.title) }, '整理'),
      h('a', { class: 'btn', href: r.url, target: '_blank' }, '原文'),
      h('button', { onclick: ev => { pick(r.title, r.url); ev.target.textContent = '✓ 已加'; } }, '＋估時')))));
}

// ============================================================
//  📝 整理
// ============================================================
$('read-go').onclick = () => {
  const text = $('read-text').value.trim();
  const url = $('read-url').value.trim();
  if (text) readNow({ text }, '貼上的紀錄', '');
  else if (url) readUrl(url, url);
  else note('請貼網址或文字');
};
function readUrl(url, title) { readNow({ url }, title, url); }

async function readNow(body, title, url) {
  openTab('read');
  show($('read-result'), loading('讀紀錄、畫重點中…'));
  try {
    const data = await call('/analyze', body);
    const item = { id: url || 'text-' + Date.now(), type: 'read', title, url, data, savedAt: Date.now() };
    drawRead(item, false);
  } catch (err) {
    show($('read-result'), h('div', { class: 'empty' }, '😢 ' + err.message));
  }
}

function drawRead(item, saved) {
  const d = item.data;
  const saveBtn = h('button', { class: 'primary wide' }, saved ? '✓ 已存在手機' : '💾 存到手機（離線可看）');
  saveBtn.onclick = () => { store.put(item); saveBtn.textContent = '✓ 已存在手機'; };
  show($('read-result'),
    h('div', { class: 'card' },
      h('div', { class: 'meta' }, h('span', { class: 'chip date' }, '🗓️ ' + (d.date || '日期不明')), `共 ${d.total} 行`),
      h('div', { class: 'title' }, item.title),
      item.url ? h('a', { href: item.url, target: '_blank' }, '↗️ 看原文') : null),
    h('div', { class: 'counts' }, Object.entries(d.categories).map(([name, rows]) =>
      h('div', {}, h('b', {}, rows.length), h('span', {}, ICONS[name] + name)))),
    saveBtn,
    h('h2', {}, '📅 每日提醒'),
    d.alerts.length ? d.alerts.map(a => h('div', { class: 'day' },
      h('h3', {}, a.day),
      a.flags.map(f => h('span', { class: f.startsWith('✅') ? 'flag' : 'flag bad' }, f)),
      h('div', {}, a.words.map(w => h('span', { class: 'mini' }, w))),
      a.water.length ? h('div', { class: 'line' }, h('small', {}, '💧 水源'), a.water[0]) : null,
      a.camp_mid.length ? h('div', { class: 'line' }, h('small', {}, '⛺ 中途營地'), a.camp_mid[0]) : null))
      : h('p', { class: 'hint' }, '這篇沒有分天（D1、D2），所以沒有每日提醒。'),
    h('h2', {}, '🔍 五類重點'),
    Object.entries(d.categories).map(([name, rows]) => h('details', {},
      h('summary', {}, `${ICONS[name]} ${name}（${rows.length}）`),
      rows.length ? rows.map(r => h('div', { class: 'line' }, h('small', {}, r.seg), r.line))
        : h('p', { class: 'hint' }, '紀錄裡沒寫到')))
  );
}

// ============================================================
//  ⏱️ 估時
// ============================================================
let picked = JSON.parse(localStorage.getItem('picked') || '[]');     // [[名稱, 網址], ...]
function pick(title, url) {
  if (!picked.some(p => p[1] === url)) picked.push([title.slice(0, 16), url]);
  localStorage.setItem('picked', JSON.stringify(picked));
}
function drawPicked() {
  show($('est-picked'), picked.length ? picked.map(([t, u]) => h('div', { class: 'item' }, t,
    h('button', { onclick: () => { picked = picked.filter(p => p[1] !== u); localStorage.setItem('picked', JSON.stringify(picked)); drawPicked(); } }, '移除')))
    : h('p', { class: 'hint' }, '還沒有。到「🔎 搜尋」按「＋估時」。'));
}

$('est-go').onclick = async () => {
  const marks = $('est-marks').value.split('\n').map(s => s.trim()).filter(Boolean);
  const extra = $('est-urls').value.split('\n').map(s => s.trim()).filter(s => s.startsWith('http'));
  const records = [...picked, ...extra.map(u => [u.slice(-16), u])];
  if (marks.length < 2 || !records.length) return note('至少要 2 個地標、1 篇紀錄');
  show($('est-result'), loading(`讀 ${records.length} 篇紀錄、對地標中…`));
  try {
    const data = await call('/estimate', { marks, records });
    drawEstimate({ id: 'est-' + Date.now(), type: 'est', title: `估時表：${marks[0]} → ${marks[marks.length - 1]}`,
                   data, savedAt: Date.now() }, false, $('est-result'));
  } catch (err) {
    show($('est-result'), h('div', { class: 'empty' }, '😢 ' + err.message));
  }
};

function drawEstimate(item, saved, box) {
  const { columns, rows, hit, failed = [] } = item.data;
  const saveBtn = h('button', { class: 'primary' }, saved ? '✓ 已存在手機' : '💾 存到手機');
  saveBtn.onclick = () => { store.put(item); saveBtn.textContent = '✓ 已存在手機'; };
  show(box,
    h('div', {}, Object.entries(hit).map(([n, k]) => h('span', { class: 'mini' }, `${n}：對到 ${k} 個`))),
    failed.length ? h('p', { class: 'hint' }, '讀不到：' + failed.join('、')) : null,
    h('div', { class: 'table-wrap' }, h('table', {},
      h('tr', {}, columns.map(c => h('th', {}, c))),
      rows.map(r => h('tr', { class: r[columns[0]].includes('↓') ? 'seg' : '' }, columns.map(c => h('td', {}, r[c] || '')))))),
    h('p', { class: 'hint' }, '地標列是「到達 / 出發」；↓ 是從出發走到下一個地標的時間（不含休息）。'),
    h('div', { class: 'row' }, saveBtn, h('button', { onclick: () => downloadCsv(columns, rows) }, '📥 下載（Excel 開得了）')));
}

// 存成 CSV：Excel 打得開；前面加 ﻿，Excel 才認得中文
function downloadCsv(columns, rows) {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '﻿' + [columns, ...rows.map(r => columns.map(c => r[c]))].map(r => r.map(cell).join(',')).join('\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: '記錄估時表.csv' });
  a.click();
}

// ============================================================
//  💾 已存
// ============================================================
function drawSaved() {
  const list = store.all();
  if (!list.length) return show($('saved-list'), h('div', { class: 'empty' }, '還沒有存任何東西。整理完按「💾 存到手機」。'));
  show($('saved-list'), list.map(item => h('div', { class: 'card' },
    h('div', { class: 'meta' }, item.type === 'est' ? '⏱️ 估時表' : '📝 紀錄',
      '・存於 ' + new Date(item.savedAt).toLocaleDateString('zh-TW')),
    h('div', { class: 'title' }, item.title),
    h('div', { class: 'acts' },
      h('button', { class: 'primary', onclick: () => openSaved(item) }, '打開'),
      h('button', { onclick: () => { if (confirm('從這支手機刪掉「' + item.title + '」？')) { store.remove(item.id); drawSaved(); } } }, '刪除')))));
}
function openSaved(item) {
  if (item.type === 'est') {
    openTab('est');
    drawEstimate(item, true, $('est-result'));
  } else {
    openTab('read');
    drawRead(item, true);
  }
}

// ---------- 註冊離線管家（Service Worker） ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
