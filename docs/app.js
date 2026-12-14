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
let tagPick = [];                                   // 使用者點選的路況標籤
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
    tagPick = [];
    $('water-result').replaceChildren();
    drawFound();
  } catch (err) {
    show($('search-list'), h('div', { class: 'empty' }, '😢 ' + err.message));
  }
};

function drawFound() {
  if (!found.length) {
    $('tag-filter').hidden = true;
    return show($('search-list'), h('div', { class: 'empty' }, '找不到紀錄。試試完整山名，或用上面的 Google 找。'));
  }
  // 🏷️ 路況標籤（學 WTA）：點一下只看有這種路況的紀錄
  const allTags = [...new Set(found.flatMap(r => r.tags || []))];
  $('tag-filter').hidden = !allTags.length;
  show($('tag-filter'), h('span', { class: 'hint' }, '只看有：'), allTags.map(t => h('button', {
    class: tagPick.includes(t) ? 'on' : '',
    onclick: () => { tagPick = tagPick.includes(t) ? tagPick.filter(x => x !== t) : [...tagPick, t]; drawFound(); },
  }, t)));
  const list = found.filter(r => tagPick.every(t => (r.tags || []).includes(t)));
  const waterBtn = h('button', { class: 'wide', onclick: () => makeWater(list) }, '💧 水源時間表（比較這些詳細紀錄）');
  if (!list.length) return show($('search-list'), h('div', { class: 'empty' }, '沒有符合的紀錄，少選幾個標籤試試。'));
  show($('search-list'), waterBtn, list.map(r => h('div', { class: 'card' },
    h('div', { class: 'meta' },
      h('span', { class: 'chip date' }, '🗓️ ' + (r.date || '日期不明')),
      h('span', { class: 'chip' }, r.source),
      h('span', { class: r.detail ? 'chip' : 'chip warn' }, r.detail ? '📝 詳細紀錄' : '📋 只有行程表'),
      `📍 ${r.region.join('、') || '看不出地區'}・提到 ${r.score} 次`),
    h('div', { class: 'title' }, r.title),
    (r.tags || []).length ? h('div', {}, r.tags.map(t => h('span', { class: 'tag' }, t))) : null,
    h('div', {}, (r.keywords || []).map(w => h('span', { class: 'mini' }, w))),
    r.mention ? h('div', { class: 'said' }, '💬「' + r.mention + '…」') : null,
    h('div', { class: 'acts' },
      h('button', { class: 'primary', onclick: () => readUrl(r.url, r.title) }, '整理'),
      h('a', { class: 'btn', href: r.url, target: '_blank' }, '原文'),
      h('button', { onclick: ev => { pick(r.title, r.url); ev.target.textContent = '✓ 已加'; } }, '＋估時')))));
}

// ============================================================
//  💧 水源時間表（學 PCT 水源報告：同一個水源，不同日期怎麼說）
// ============================================================
async function makeWater(list) {
  const use = list.filter(r => r.detail).slice(0, 8);
  if (!use.length) return note('這些都只有行程表，沒有詳細紀錄可以比');
  show($('water-result'), loading(`讀 ${use.length} 篇紀錄、挑出水源中…`));
  $('water-result').scrollIntoView({ behavior: 'smooth' });
  try {
    const data = await call('/water', { records: use.map(r => [`${r.date || '日期不明'} ${r.source}`, r.url]) });
    drawWater({ id: 'water-' + Date.now(), type: 'water', title: `水源時間表：${$('search-name').value.trim()}`,
                data, savedAt: Date.now() }, false, $('water-result'));
  } catch (err) {
    show($('water-result'), h('div', { class: 'empty' }, '😢 ' + err.message));
  }
}

function drawWater(item, saved, box) {
  const { columns, rows, failed = [] } = item.data;
  const saveBtn = h('button', { class: 'primary' }, saved ? '✓ 已存在手機' : '💾 存到手機');
  saveBtn.onclick = () => { store.put(item); saveBtn.textContent = '✓ 已存在手機'; };
  const cellClass = v => v.startsWith('✅') ? 'water-ok' : v.startsWith('❌') ? 'water-bad' : '';
  show(box,
    h('h2', {}, '💧 ' + item.title),
    failed.length ? h('p', { class: 'hint' }, '讀不到：' + failed.join('、')) : null,
    rows.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('tr', {}, columns.map(c => h('th', {}, c))),
      rows.map(r => h('tr', {}, columns.map(c => h('td', { class: cellClass(r[c] || '') }, r[c] || ''))))))
      : h('p', { class: 'hint' }, '這幾篇沒挑到有名字的水源。'),
    h('p', { class: 'hint' }, '✅有水　⚠️水小／混濁　❌乾涸　❔有提到但沒寫狀況。程式自動挑的，出發前請看原文確認。'),
    h('div', { class: 'row' }, saveBtn, h('button', { onclick: () => downloadCsv(columns, rows, '水源時間表.csv') }, '📥 下載')));
}

// ============================================================
//  🗺️ 地圖（學 Komoot：把紀錄裡寫的座標畫出來）
//  地圖套件 Leaflet 要用到時才下載；沒網路就只顯示座標清單
//  底圖可切換：魯地圖、Happyman 紙本風格、OpenTopoMap、臺灣通用電子地圖、OpenStreetMap
// ============================================================
// 底圖：名稱 → [圖磚網址, 出處]（每一家都要註明出處）
const BASEMAPS = {
  '魯地圖（登山用）': ['https://tiles.rudymap.tw/latest/{z}/{x}/{y}.png',
                   '魯地圖 Rudy (MOI.OSM Taiwan TOPO) rudymap.tw | © OpenStreetMap 貢獻者 | 等高線：內政部、JAXA AW3D30'],
  'Happyman 紙本風格': ['https://tile.happyman.idv.tw/mp/wmts/rudy_twmap/gm_grid/{z}/{x}/{y}.png',
                   '魯地圖 MOI.OSM Taiwan TOPO © OpenStreetMap 貢獻者，Happyman 地圖產生器繪製'],
  'OpenTopoMap（等高線）': ['https://tile.opentopomap.org/{z}/{x}/{y}.png',
                   '© OpenStreetMap 貢獻者, SRTM｜© OpenTopoMap (CC-BY-SA)'],
  '臺灣通用電子地圖': ['https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}',
                   '內政部國土測繪中心'],
  'OpenStreetMap（街道）': ['https://tile.openstreetmap.org/{z}/{x}/{y}.png', '© OpenStreetMap 貢獻者'],
};

function loadLeaflet() {
  if (window.L) return Promise.resolve();
  return new Promise((ok, fail) => {
    document.head.append(h('link', { rel: 'stylesheet', href: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css' }));
    const s = h('script', { src: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js' });
    s.onload = ok; s.onerror = fail;
    document.head.append(s);
  });
}

function drawMap(box, points) {
  if (!points.length) return show(box, h('p', { class: 'hint' }, '這篇沒寫經緯度（例如 N23.525, E120.978），畫不出地圖。'));
  const mapBox = h('div', { id: 'map' });
  show(box, mapBox,
    h('p', { class: 'hint' }, '⛺ 橘＝營地　💧 藍＝水源　📍 灰＝其他。灰線照紀錄順序連起來，不是真的軌跡。'),
    h('details', {}, h('summary', {}, `座標清單（${points.length} 個）`),
      points.map(p => h('div', { class: 'line' }, h('small', {}, `${p.kind} ${p.day}　${p.lat}, ${p.lon}`), p.label))));
  if (!navigator.onLine) return show(mapBox, h('p', { class: 'hint' }, '沒有網路，地圖底圖載不了；下面的座標清單還是可以看。'));
  loadLeaflet().then(() => {
    const map = L.map(mapBox);
    // 底圖可以切換（右上角）：預設魯地圖，登山最好用
    const bases = Object.fromEntries(Object.entries(BASEMAPS).map(([name, [url, attribution]]) =>
      [name, L.tileLayer(url, { maxZoom: 18, minNativeZoom: 7, maxNativeZoom: 18, attribution })]));
    bases[Object.keys(bases)[0]].addTo(map);
    L.control.layers(bases, null, { collapsed: true }).addTo(map);
    const color = { '⛺': '#E0913A', '💧': '#2F6FEB', '📍': '#777' };
    const line = points.map(p => [p.lat, p.lon]);
    L.polyline(line, { color: '#999', weight: 2 }).addTo(map);
    points.forEach(p => L.circleMarker([p.lat, p.lon], { radius: 7, color: '#fff', weight: 2, fillColor: color[p.kind], fillOpacity: 1 })
      .bindPopup(`${p.kind} ${p.day} ${p.label}`.replace(/[<>&]/g, '')).addTo(map));
    map.fitBounds(line, { padding: [24, 24], maxZoom: 15 });
  }).catch(() => show(mapBox, h('p', { class: 'hint' }, '地圖載不了，看下面的座標清單。')));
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
  const mapArea = h('div', {});
  show($('read-result'),
    h('div', { class: 'card' },
      h('div', { class: 'meta' }, h('span', { class: 'chip date' }, '🗓️ ' + (d.date || '日期不明')), `共 ${d.total} 行`),
      h('div', { class: 'title' }, item.title),
      item.url ? h('a', { href: item.url, target: '_blank' }, '↗️ 看原文') : null),
    h('div', { class: 'counts' }, Object.entries(d.categories).map(([name, rows]) =>
      h('div', {}, h('b', {}, rows.length), h('span', {}, ICONS[name] + name)))),
    (d.tags || []).length ? h('div', {}, d.tags.map(t => h('span', { class: 'tag' }, t))) : null,
    saveBtn,
    h('h2', {}, '🗺️ 座標地圖'),
    mapArea,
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
  drawMap(mapArea, d.points || []);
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
function downloadCsv(columns, rows, filename = '記錄估時表.csv') {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '﻿' + [columns, ...rows.map(r => columns.map(c => r[c]))].map(r => r.map(cell).join(',')).join('\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: filename });
  a.click();
}

// ============================================================
//  💾 已存
// ============================================================
function drawSaved() {
  const list = store.all();
  if (!list.length) return show($('saved-list'), h('div', { class: 'empty' }, '還沒有存任何東西。整理完按「💾 存到手機」。'));
  show($('saved-list'), list.map(item => h('div', { class: 'card' },
    h('div', { class: 'meta' }, { est: '⏱️ 估時表', water: '💧 水源時間表' }[item.type] || '📝 紀錄',
      '・存於 ' + new Date(item.savedAt).toLocaleDateString('zh-TW')),
    h('div', { class: 'title' }, item.title),
    h('div', { class: 'acts' },
      h('button', { class: 'primary', onclick: () => openSaved(item) }, '打開'),
      h('button', { onclick: () => { if (confirm('從這支手機刪掉「' + item.title + '」？')) { store.remove(item.id); drawSaved(); } } }, '刪除')))));
}
function openSaved(item) {
  if (item.type === 'water') {
    openTab('search');
    drawWater(item, true, $('water-result'));
    $('water-result').scrollIntoView();
  } else if (item.type === 'est') {
    openTab('est');
    drawEstimate(item, true, $('est-result'));
  } else {
    openTab('read');
    drawRead(item, true);
  }
}

// ---------- 註冊離線管家（Service Worker） ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
