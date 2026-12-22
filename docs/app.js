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

// 公開航跡（右上角打勾才疊上去）：看別人走過哪裡
const OVERLAYS = {
  'Happyman 山友航跡': ['https://tile.happyman.idv.tw/mp/wmts/happyman/gm_grid/{z}/{x}/{y}.png', 'Happyman 地圖產生器收集的航跡'],
  'OSM 公開 GPS 軌跡': ['https://gps.tile.openstreetmap.org/lines/{z}/{x}/{y}.png', '© OpenStreetMap 貢獻者公開的 GPS 軌跡'],
};
const KIND_COLOR = { '⛺': '#E0913A', '💧': '#2F6FEB', '📍': '#777' };

// points：⛺💧📍 點　lines：[[lat, lon], ...] 一條條航跡　link：要不要把點照順序連起來
function drawMap(box, points, lines = [], link = true) {
  if (!points.length && !lines.length) return show(box, h('p', { class: 'hint' }, '這篇沒寫經緯度（例如 N23.525, E120.978），畫不出地圖。'));
  const mapBox = h('div', { id: 'map' });
  show(box, mapBox,
    h('p', { class: 'hint' }, link ? '⛺ 橘＝營地　💧 藍＝水源　📍 灰＝其他。灰線照紀錄順序連起來，不是真的軌跡。右上角可換底圖、疊公開航跡。'
                                 : '橘線＝航跡　⛺ 營地　💧 水源　📍 其他航點。右上角可換底圖、疊公開航跡。'),
    points.length ? h('details', {}, h('summary', {}, `${link ? '座標' : '航點'}清單（${points.length} 個）`),
      points.map(p => h('div', { class: 'line' }, h('small', {}, `${p.kind} ${p.day || ''}${p.ele ? p.ele + 'm' : ''}　${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`), p.label))) : null);
  if (!navigator.onLine) return show(mapBox, h('p', { class: 'hint' }, '沒有網路，地圖底圖載不了；下面的清單還是可以看。'));
  loadLeaflet().then(() => {
    const map = L.map(mapBox);
    const tile = ([url, attribution]) => L.tileLayer(url, { maxZoom: 18, minNativeZoom: 7, maxNativeZoom: 18, attribution });
    const bases = Object.fromEntries(Object.entries(BASEMAPS).map(([n, v]) => [n, tile(v)]));
    const overlays = Object.fromEntries(Object.entries(OVERLAYS).map(([n, v]) => [n, tile(v)]));
    bases[Object.keys(bases)[0]].addTo(map);                  // 預設魯地圖
    L.control.layers(bases, overlays, { collapsed: true }).addTo(map);
    const all = [];
    lines.forEach(path => { L.polyline(path, { color: '#E0913A', weight: 4 }).addTo(map); all.push(...path); });
    const dots = points.map(p => [p.lat, p.lon]);
    if (link && dots.length) L.polyline(dots, { color: '#999', weight: 2 }).addTo(map);
    points.forEach(p => L.circleMarker([p.lat, p.lon], { radius: 7, color: '#fff', weight: 2, fillColor: KIND_COLOR[p.kind], fillOpacity: 1 })
      .bindPopup(`${p.kind} ${p.day || ''} ${p.label}${p.ele ? `（${p.ele}m）` : ''}`.replace(/[<>&]/g, '')).addTo(map));
    all.push(...dots);
    const fit = () => { map.invalidateSize(); map.fitBounds(all, { padding: [24, 24], maxZoom: 15 }); };
    fit(); setTimeout(fit, 400);                              // 畫面排好後再對準一次
  }).catch(() => show(mapBox, h('p', { class: 'hint' }, '地圖載不了，看下面的清單。')));
}

// ============================================================
//  🧭 匯入 GPX（航跡、航點、高度）：在手機裡直接讀檔，不用上網、不用上傳
// ============================================================
function kindOf(name) {
  if (/營|山屋|工寮|獵寮|C\d|迫降/i.test(name)) return '⛺';
  if (/水|溪|池|泉/.test(name)) return '💧';
  return '📍';
}
function meters(a, b) {                                     // 兩點距離（公尺），地球當成圓球
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(x));
}
function parseGpx(xml, name) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror') || !doc.getElementsByTagName('gpx').length) throw new Error('這不是 GPX 檔');
  const tags = (el, t) => [...el.getElementsByTagName(t)];
  const text = (el, t) => tags(el, t)[0]?.textContent.trim() || '';
  const pt = el => ({ lat: +el.getAttribute('lat'), lon: +el.getAttribute('lon'), ele: text(el, 'ele') === '' ? null : +text(el, 'ele'),
                     time: text(el, 'time') ? Date.parse(text(el, 'time')) || null : null });
  const ok = p => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
  // 航跡（trkseg）；沒有航跡就用路線（rte）
  let segs = tags(doc, 'trkseg').map(s => tags(s, 'trkpt').map(pt).filter(ok)).filter(s => s.length);
  if (!segs.length) segs = tags(doc, 'rte').map(r => tags(r, 'rtept').map(pt).filter(ok)).filter(s => s.length);
  const waypoints = tags(doc, 'wpt').map(w => {
    const p = pt(w), n = text(w, 'name') || '（沒名字）';
    return { lat: p.lat, lon: p.lon, ele: p.ele === null ? null : Math.round(p.ele), label: n.slice(0, 30), kind: kindOf(n), day: '' };
  }).filter(ok);
  if (!segs.length && !waypoints.length) throw new Error('檔案裡沒有航跡也沒有航點');
  // 距離、爬升（高度變化超過 5 公尺才算，GPS 高度會抖）、最高點、高度剖面
  let dist = 0, up = 0, down = 0, top = null;
  const profile = [];
  for (const seg of segs) {
    let base = null;
    seg.forEach((p, i) => {
      if (i) dist += meters(seg[i - 1], p);
      if (p.ele === null) return;
      top = top === null ? p.ele : Math.max(top, p.ele);
      if (base === null) base = p.ele;
      else if (Math.abs(p.ele - base) >= 5) { if (p.ele > base) up += p.ele - base; else down += base - p.ele; base = p.ele; }
      profile.push([dist / 1000, p.ele]);
    });
  }
  const thin = (list, most) => list.filter((_, i) => i % Math.max(1, Math.ceil(list.length / most)) === 0 || i === list.length - 1);
  return { name, km: +(dist / 1000).toFixed(1), up: Math.round(up), down: Math.round(down), top: top === null ? null : Math.round(top),
           lines: segs.map(s => thin(s, 1500).map(p => [+p.lat.toFixed(6), +p.lon.toFixed(6)])),   // 存到手機前先瘦身
           profile: thin(profile, 300).map(([k, e]) => [+k.toFixed(2), Math.round(e)]), waypoints,
           plan: timePlan(segs, waypoints) };
}

// ⏱️ 從 GPX 估時：Tobler 登山公式（和網站一樣）
//   速度（公里/小時）＝ 6 × e^(−3.5 × |坡度 + 0.05|)：平地約 5，微下坡最快 6，越陡越慢
function toblerMin(m, rise) {
  if (m <= 0) return 0;
  const slope = Math.max(-1, Math.min(1, rise / m));
  return m / 1000 / (6 * Math.exp(-3.5 * Math.abs(slope + 0.05))) * 60;
}
function timePlan(segs, waypoints) {
  // 切成約 50 公尺一小段（GPS 高度會抖，太短坡度不準）
  const pieces = [];
  for (const seg of segs) {
    let start = seg[0], dist = 0;
    seg.slice(1).forEach((b, i) => {
      dist += meters(seg[i], b);
      if (dist >= 50 || i === seg.length - 2) {
        const rise = b.ele !== null && start.ele !== null ? b.ele - start.ele : 0;
        pieces.push({ m: dist, rise, min: toblerMin(dist, rise), lat: b.lat, lon: b.lon, t0: start.time, t1: b.time });
        start = b; dist = 0;
      }
    });
  }
  if (!pieces.length) return null;
  // 航點對到航跡上最近的一小段（300 公尺內才算在路上）；沒有航點就每 1 公里一段
  let marks = new Map();
  waypoints.forEach(w => {
    let best = 0, bestM = Infinity;
    pieces.forEach((p, i) => { const d = meters(w, p); if (d < bestM) { bestM = d; best = i; } });
    if (bestM <= 300 && !marks.has(best)) marks.set(best, `${w.kind} ${w.label.slice(0, 20)}`);
  });
  if (!marks.size) {
    const total = pieces.reduce((a, p) => a + p.m, 0) / 1000;
    let km = 0, k = 1;
    pieces.forEach((p, i) => { km += p.m / 1000; if (km >= k && total - km > 0.3) { marks.set(i, `${k} 公里`); k++; } });
  }
  const stops = [[-1, '🚩 起點'], ...[...marks].filter(([i]) => i < pieces.length - 1).sort((a, b) => a[0] - b[0]), [pieces.length - 1, '🏁 終點']];
  const splits = [];
  for (let s = 0; s < stops.length - 1; s++) {
    const [a, from] = stops[s], [b, to] = stops[s + 1];
    const part = pieces.slice(a + 1, b + 1);
    if (!part.length) continue;
    const t0 = a >= 0 ? pieces[a].t1 : pieces[0].t0, t1 = part[part.length - 1].t1;
    const sum = f => part.reduce((x, p) => x + f(p), 0);
    splits.push({ from, to, km: +(sum(p => p.m) / 1000).toFixed(2), up: Math.round(sum(p => Math.max(0, p.rise))),
                  down: Math.round(sum(p => Math.max(0, -p.rise))), min: +sum(p => p.min).toFixed(1),
                  actual: t0 && t1 ? Math.round((t1 - t0) / 60000) : null });
  }
  // 有記錄時間：真的在走的時間（停超過 10 分鐘、速度 < 0.5 km/h 的不算）→ 你的腳程係數
  const est = pieces.reduce((a, p) => a + p.min, 0);
  let moving = 0;
  pieces.forEach(p => {
    if (!p.t0 || !p.t1) return;
    const gap = (p.t1 - p.t0) / 60000;
    if (gap > 0 && (gap <= 10 || p.m / 1000 / (gap / 60) >= 0.5)) moving += Math.min(gap, 10 + p.min);
  });
  const first = pieces[0].t0, last = pieces[pieces.length - 1].t1;
  return { splits, est: Math.round(est), moving: Math.round(moving), elapsed: first && last ? Math.round((last - first) / 60000) : 0,
           factor: moving > 30 && est ? +(moving / est).toFixed(2) : null };
}
const hhmm = m => `${Math.floor(Math.round(m) / 60)}:${String(Math.round(m) % 60).padStart(2, '0')}`;
const PACES = { '快 ×0.8': 0.8, '一般 ×1': 1, '慢 ×1.25': 1.25, '重裝 ×1.5': 1.5 };

function drawPlan(box, plan, name, onTotal = () => {}) {
  if (!plan) return show(box, h('p', { class: 'hint' }, '這個檔案沒有航跡，沒辦法估時。'));
  const mine = +localStorage.getItem('my-pace') || null;
  const paces = { ...PACES, ...(mine ? { [`我的 ×${mine}`]: mine } : {}) };
  const pick = h('select', {}, Object.keys(paces).map(k => h('option', { value: k }, k)));
  pick.value = mine ? `我的 ×${mine}` : '一般 ×1';
  const rough = h('input', { type: 'checkbox' }); rough.checked = true;
  const rest = h('input', { type: 'number', min: 0, max: 30, step: 5, value: 10, class: 'num' });
  const out = h('div', {});
  const hasActual = plan.splits.some(r => r.actual !== null);
  const columns = ['段落', '距離 km', '爬升', '下降', '估時', '累計(含休息)', ...(hasActual ? ['實際(含休息)'] : [])];
  const redraw = () => {
    const factor = paces[pick.value] * (rough.checked ? 1.3 : 1), r = (+rest.value || 0) / 60;
    let total = 0;
    onTotal(plan.est * factor * (1 + r));
    const rows = plan.splits.map(s => {
      const walk = s.min * factor; total += walk * (1 + r);
      return { '段落': `${s.from} → ${s.to}`, '距離 km': s.km, '爬升': s.up, '下降': s.down, '估時': hhmm(walk),
               '累計(含休息)': hhmm(total), '實際(含休息)': s.actual === null ? '—' : hhmm(s.actual) };
    });
    show(out,
      h('p', {}, '純走路 ', h('b', {}, hhmm(plan.est * factor)), '　加休息 ', h('b', {}, hhmm(plan.est * factor * (1 + r))), `（×${factor.toFixed(2)}）`),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('tr', {}, columns.map(c => h('th', {}, c))),
        rows.map(row => h('tr', {}, columns.map(c => h('td', {}, String(row[c]))))))),
      h('button', { onclick: () => downloadCsv(columns, rows, `${name}_估時.csv`) }, '📥 下載估時表（Excel 開得了）'));
  };
  [pick, rough, rest].forEach(el => el.addEventListener('change', redraw));
  rest.addEventListener('input', redraw);
  const saveMine = plan.factor ? h('button', { class: 'primary' }, `👣 記住我的腳程 ×${plan.factor}`) : null;
  if (saveMine) saveMine.onclick = () => { localStorage.setItem('my-pace', plan.factor); note('記住了，下一條路可以選「我的腳程」'); drawPlan(box, plan, name, onTotal); };
  show(box,
    h('div', { class: 'plan-opts' },
      h('label', {}, '腳程 ', pick),
      h('label', {}, rough, ' 非傳統路線 ×1.3'),
      h('label', {}, '每小時休息 ', rest, ' 分')),
    out,
    h('p', { class: 'hint' }, 'Tobler 登山公式：照每 50 公尺的坡度算，越陡越慢。估時是純走路，累計有加休息。有航點照航點分段，沒有就每 1 公里一段。'),
    plan.factor ? h('div', { class: 'card' },
      h('p', {}, `這個 GPX 有記錄時間：實際走路 ${hhmm(plan.moving)}（含休息 ${hhmm(plan.elapsed)}），公式估 ${hhmm(plan.est)}。`),
      h('p', {}, h('b', {}, `你的腳程係數約 ×${plan.factor}`), plan.factor > 1 ? '（比公式慢）' : '（比公式快）'),
      saveMine) : null);
  redraw();
}

// 高度剖面：自己畫一張小圖（SVG），不用外掛
function profileSvg(profile) {
  if (profile.length < 2) return h('p', { class: 'hint' }, '這個檔案沒有高度資料，畫不出剖面。');
  const W = 600, H = 170, pad = 30, km = profile[profile.length - 1][0] || 1;
  const eles = profile.map(p => p[1]), lo = Math.min(...eles), hi = Math.max(...eles), span = (hi - lo) || 1;
  const xy = profile.map(([k, e]) => `${(pad + k / km * (W - pad - 8)).toFixed(1)},${(H - 20 - (e - lo) / span * (H - 40)).toFixed(1)}`).join(' ');
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, txt) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (txt) e.textContent = txt; return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'profile' });
  svg.append(el('polygon', { points: `${pad},${H - 20} ${xy} ${W - 8},${H - 20}`, fill: '#E5E6D6' }),
             el('polyline', { points: xy, fill: 'none', stroke: '#4E5D2E', 'stroke-width': 2 }),
             el('text', { x: 2, y: 22, 'font-size': 12 }, `${hi}m`), el('text', { x: 2, y: H - 22, 'font-size': 12 }, `${lo}m`),
             el('text', { x: pad, y: H - 4, 'font-size': 12 }, '0'), el('text', { x: W - 60, y: H - 4, 'font-size': 12 }, `${km.toFixed(1)} km`));
  return svg;
}

$('gpx-file').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  openTab('read');
  try {
    const data = parseGpx(await file.text(), file.name.replace(/\.gpx$/i, ''));
    drawGpx({ id: 'gpx-' + file.name + '-' + file.size, type: 'gpx', title: '🧭 ' + data.name, data, savedAt: Date.now() }, false);
  } catch (err) {
    show($('read-result'), h('div', { class: 'empty' }, '😢 ' + err.message));
  }
  e.target.value = '';
};

// 分頁（地圖｜剖面｜估時｜航點）：一次只看一種，不用一直往下滑（設計/改版設計書.md 問題 3）
// 每個分頁第一次打開時才畫（地圖在看不到的地方畫，大小會算錯）
function tabbed(panes) {
  const bar = h('div', { class: 'seg-tabs', role: 'tablist' });
  const body = h('div', {});
  const drawn = new Set();
  const open = i => {
    [...bar.children].forEach((b, j) => { b.classList.toggle('on', i === j); b.setAttribute('aria-selected', i === j); });
    const [, make] = panes[i];
    if (!drawn.has(i)) { drawn.add(i); panes[i].box = h('div', { role: 'tabpanel' }); body.append(panes[i].box); make(panes[i].box); }
    panes.forEach((p, j) => { if (p.box) p.box.hidden = i !== j; });
  };
  panes.forEach(([label], i) => bar.append(h('button', { role: 'tab', onclick: () => open(i) }, label)));
  return { el: h('div', {}, bar, body), open };
}

function drawGpx(item, saved) {
  const d = item.data;
  const saveBtn = h('button', { class: 'primary wide' }, saved ? '✓ 已存在手機' : '存到手機（離線可看）');
  saveBtn.onclick = () => {
    try { store.put(item); saveBtn.textContent = '✓ 已存在手機'; }
    catch { note('手機空間不夠存這條航跡'); }
  };
  const estB = h('b', {}, '—');
  const tabs = tabbed([
    ['地圖', box => { drawMap(box, d.waypoints, d.lines, false); box.querySelector('details')?.remove(); }],   // 航點清單在「航點」分頁，這裡不重複
    ['高度剖面', box => show(box, profileSvg(d.profile))],
    ['估時', box => d.plan !== undefined ? drawPlan(box, d.plan, d.name, m => { estB.textContent = hhmm(m); })
                                        : show(box, h('p', { class: 'hint' }, '這是舊版存的，重新匯入 GPX 就有估時。'))],
    [`航點（${d.waypoints.length}）`, box => show(box, d.waypoints.length
      ? d.waypoints.map(w => h('div', { class: 'line' }, h('small', {}, `${w.kind} ${w.ele ? w.ele + 'm　' : ''}${w.lat.toFixed(5)}, ${w.lon.toFixed(5)}`), w.label))
      : h('p', { class: 'hint' }, '這個檔案沒有航點。有些 App 匯出時要另外勾「包含航點」。'))],
  ]);
  show($('read-result'),
    h('h2', { class: 'gpx-title' }, item.title.replace(/^🧭\s*/, '')),
    h('div', { class: 'counts four' },
      h('div', {}, h('b', {}, d.km), h('span', {}, '公里')),
      h('div', {}, h('b', {}, d.up), h('span', {}, '爬升 m')),
      h('div', {}, h('b', {}, d.top ?? '—'), h('span', {}, '最高 m')),
      h('div', {}, estB, h('span', {}, '估時'))),
    tabs.el,
    saveBtn);
  // 摘要的估時要先算一次（估時分頁還沒打開也要有數字）：用預設腳程
  if (d.plan) {
    const mine = +localStorage.getItem('my-pace') || 1;
    estB.textContent = hhmm(d.plan.est * mine * 1.3 * (1 + 10 / 60));
  }
  tabs.open(0);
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
    h('div', { class: 'meta' }, { est: '⏱️ 估時表', water: '💧 水源時間表', gpx: '🧭 GPX 航跡' }[item.type] || '📝 紀錄',
      '・存於 ' + new Date(item.savedAt).toLocaleDateString('zh-TW')),
    h('div', { class: 'title' }, item.title),
    h('div', { class: 'acts' },
      h('button', { class: 'primary', onclick: () => openSaved(item) }, '打開'),
      h('button', { onclick: () => { if (confirm('從這支手機刪掉「' + item.title + '」？')) { store.remove(item.id); drawSaved(); } } }, '刪除')))));
}
function openSaved(item) {
  if (item.type === 'gpx') {
    openTab('read');
    drawGpx(item, true);
  } else if (item.type === 'water') {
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
