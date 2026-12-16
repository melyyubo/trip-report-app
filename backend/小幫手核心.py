# ============================================================
#  後台：非傳統路線紀錄小幫手的「大腦」
#  做的事跟 step6.py 一樣，只是包成 3 個函式（function），
#  讓網頁（網站.py）可以直接拿來用。
# ============================================================

from concurrent.futures import ThreadPoolExecutor

import functools                   # lru_cache：抓過的清單記起來
import html
import math
import re
import ssl

import certifi                     # 可信任的憑證清單（裝 streamlit 時就會一起裝）

import gpxpy                       # 讀 GPX 軌跡檔（GitHub：tkrajina/gpxpy）
from gpxpy.geo import haversine_distance   # 兩個經緯度之間相距幾公尺
import jieba.analyse               # 中文斷詞、挑關鍵詞（GitHub：fxsjy/jieba）
from rapidfuzz import fuzz         # 比對兩段字有多像（GitHub：rapidfuzz/RapidFuzz）
import urllib.parse
import urllib.request
import truststore
from pathlib import Path

# 五個收納袋：看到這些字，就放進這個袋子
keywords = {
    # 營地：只抓真的有「紮營、迫降、帳篷數」的句子；
    #      「C2出發」「預定C2」這種只是提到營地名字，不算
    '營地': ['營', '迫降', '山屋', '1t', '2t', '3t', '4t', '5t', '6t'],
    # 水源：不再用單一個「溪」字（溪床、望溪不一定有水），改抓「真的有水」的說法
    '水源': ['水源', '取水', '裝水', '打水', '溪水', '溪澗', '有水', '水大', '水量',
             '水潭', '水塘', '看天池', '藏水', '水池', '活水'],
    '路況': ['崩', '碎石坡', '倒木', '路徑', '路跡', '無路', '路條', '布條', '繩', '扁', '獸徑', '滑'],
    '植被': ['植被', '箭竹', '芒草', '草原', '樹林', '森林', '雜林', '杜鵑', '咬人貓', '松針', '闊葉'],
    '地形落差': ['岩壁', '石壁', '垂直', '斷稜', '斷頭稜', '瘦稜', '岩塔', '裂縫', '巨石',
                 '上切', '下切', '繞', '遶', '陡', '落差'],
}

# 這些詞看起來像關鍵字，其實不是（例如「森林三角點」是三角點的種類，不是植物）
# 比對前先把它們拿掉
NOT_KEYWORD = ['森林三角點']

# 每日提醒用的字：紀錄裡寫到這些，就代表要注意
ALERT_WORDS = {
    # 要揹水：明白寫出水不夠、要自己帶
    '揹水': ['揹水', '背水', '帶水', '負水', '扛水', '乾營', '無水', '沒水', '缺水', '水不夠', '省水'],
    # 不能迫降：明白寫出中途沒地方紮營
    '不能迫降': ['無法迫降', '不能迫降', '無處迫降', '沒地方迫降', '沒地方紮營', '無法紮營',
                 '無營地', '沒有營地', '無平坦', '沒有平坦'],
}

# 備用檔案：放在「網站」資料夾裡的 data/，放上網時會一起上傳
BACKUP = Path(__file__).resolve().parent / 'data' / '紀錄_大觀王武林田鐵道.txt'


def get_ptt_text(url):
    """上網抓一篇 PTT 文章的內文；抓不到就讓它出錯（raise）"""
    page = open_page(url)
    start = page.find('id="main-content"')
    end = page.find('※ 發信站')
    if start == -1 or end == -1:
        raise ValueError('找不到文章內容')
    text = page[start:end]
    text = re.sub(r'<[^>]+>', '', text)      # 拿掉網頁標籤，例如 <span>
    text = html.unescape(text)               # 把 &amp; 變回 &、&#34; 變回 "
    return text.replace('id="main-content"', '').lstrip('>')


def get_biji_text(url):
    """抓「健行筆記」的一篇紀錄（使用者貼的那一篇，不用程式去搜尋）"""
    page = open_page(url)
    start = page.find('biji-news-format')        # 內文從這裡開始
    end = page.find('留言', start)                 # 到留言區之前
    if start == -1:
        raise ValueError('找不到文章內容')
    text = page[start:end if end != -1 else None]
    text = re.sub(r'<br\s*/?>|</p>|</div>|</li>|</h\d>', '\n', text)   # 換行的標籤變成真的換行
    text = re.sub(r'<[^>]+>', '', text)
    text = html.unescape(text)
    return text.split('>', 1)[-1]


# 用 certifi 的「可信任憑證清單」檢查網站的安全連線（https）；
# 有些電腦的 Python 沒有內建這份清單，連中央山社的網站會失敗
SSL_OK = ssl.create_default_context(cafile=certifi.where())
SYSTEM_SSL = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)


def open_page(url):
    """打開一個網頁，回傳網頁原始碼（文字）"""
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    try:
        response = urllib.request.urlopen(req, timeout=10, context=SSL_OK)
    except urllib.error.URLError as error:
        if not isinstance(error.reason, ssl.SSLCertVerificationError):
            raise
        response = urllib.request.urlopen(req, timeout=10, context=SYSTEM_SSL)
    with response:
        return response.read().decode('utf-8')


def html_to_text(part):
    """把一段網頁原始碼變成一行一行的文字"""
    part = re.sub(r'<br\s*/?>|</p>|</div>|</li>|</h\d>', '\n', part)   # 換行的標籤變成真的換行
    part = re.sub(r'<[^>]+>', '', part)                             # 拿掉其他標籤
    return html.unescape(part)


def get_nthu_text(url):
    """抓「清大山社」網站的一篇文章（記錄）"""
    page = open_page(url)
    start = page.find('data-testid="article-body"')       # 內文從這裡開始
    end = page.find('</article>', start)
    if start == -1:
        raise ValueError('找不到文章內容')
    posted = re.search(r'<time>([^<]+)</time>', page)         # 發文日期，放在最後一行備用
    return html_to_text(page[start:end]).split('>', 1)[-1] + (f'\n（發文 {posted.group(1)}）' if posted else '')


def get_ncu_text(url):
    """抓「中央山社」網站的一篇紀錄"""
    page = open_page(url)
    start = page.find('single-post-content')               # 內文從這裡開始
    end = page.find('footer-content', start)               # 到頁尾之前
    if start == -1:
        raise ValueError('找不到文章內容')
    return html_to_text(page[start:end]).split('>', 1)[-1]


# ---------- 登山補給站（keepon.com.tw）----------
# 網站第一次會用「轉址＋cookie」確認瀏覽器，所以要用會記 cookie 的開法
# robots.txt 沒有禁止程式讀取
KEEPON = 'https://www.keepon.com.tw'
KEEPON_BOARDS = {'1': '行程紀錄', '2': '路況回報'}             # 只搜這兩區（不要二手拍賣、新聞轉貼）
KEEPON_SKIP = ['新聞', '墜谷', '失聯', '搜救', '事故']        # 這些多半是新聞轉貼，不是紀錄


def keepon_opener():
    """登山補給站第一次會先轉址、發 cookie 確認是瀏覽器。
    所以先開一次首頁拿到 cookie，之後用同一個「開網頁的人」(opener) 就會帶著 cookie"""
    import http.cookiejar
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
        urllib.request.HTTPSHandler(context=SSL_OK))
    opener.addheaders = [('User-Agent', 'Mozilla/5.0')]
    opener.open(KEEPON + '/', timeout=15).read()
    return opener


def keepon_open(url, form=None, opener=None):
    """打開登山補給站的網頁；form 有給就用「送出表單」的方式（搜尋要用）"""
    opener = opener or keepon_opener()
    data = urllib.parse.urlencode(form).encode() if form else None
    with opener.open(url, data=data, timeout=15) as response:
        return response.read().decode('utf-8', errors='ignore')


def get_keepon_text(url):
    """抓「登山補給站」的一篇文章"""
    page = keepon_open(url)
    start = page.find('class="thread-content"')          # 內文從這裡開始
    if start == -1:
        raise ValueError('找不到文章內容')
    end = page.find('<hr', start)                         # 內文後面接一條分隔線
    posted = re.search(r'fa-clock-o"[^>]*title="(\d{4}/\d{1,2}/\d{1,2})', page)   # 發文日期
    text = html_to_text(page[start:end]).split('>', 1)[-1]
    return text + (f'\n（發文 {posted.group(1)}）' if posted else '')


def search_keepon(word):
    """用登山補給站的搜尋（搜標題），只看行程紀錄、路況回報兩區，回傳 [(標題, 網址), ...]"""
    found = []
    opener = keepon_opener()
    for board in KEEPON_BOARDS:
        page = keepon_open(KEEPON + '/Search.html', {'title': word, 'scid': board}, opener)
        part = page[page.find('id="scid"'):]                  # 跳過上面的選單，只看搜尋結果
        for link, title in re.findall(r'<a[^>]+href="(/thread-[0-9a-f-]+\.html)"[^>]*>(.*?)</a>', part, re.S):
            title = html.unescape(re.sub(r'<[^>]+>|\s+', ' ', title)).strip()
            if title and not any(bad in title for bad in KEEPON_SKIP):
                found.append((title, KEEPON + link))
    return found


@functools.lru_cache(maxsize=128)          # 讀過的文章記起來：做水源表、估時表不用再抓一次
def get_text(url):
    """看網址是哪個網站，用對應的方法抓"""
    if 'keepon.com.tw' in url:
        return get_keepon_text(url)
    if 'hiking.biji.co' in url:
        return get_biji_text(url)
    if 'nthumountain.com' in url:
        return get_nthu_text(url)
    if 'ncumt.student.ncu.edu.tw' in url:
        return get_ncu_text(url)
    return get_ptt_text(url)


def google_url(name):
    """做一個 Google 搜尋的網址，讓使用者自己在瀏覽器裡看結果（程式不去爬）"""
    q = f'{name} 紀錄 (site:hiking.biji.co OR site:ptt.cc)'
    return 'https://www.google.com/search?q=' + urllib.parse.quote(q)


def google_fb_url(name):
    """用 Google 找臉書上的公開紀錄（臉書不准程式自動抓，所以讓使用者自己點進去複製）"""
    q = f'{name} 紀錄 site:facebook.com'
    return 'https://www.google.com/search?q=' + urllib.parse.quote(q)


def fetch_article(url):
    """上網抓 PTT 或健行筆記的文章；抓不到就改讀備用檔案（撤退路線）。
    回傳 (文章文字, 是否從網路抓到)"""
    try:
        return get_text(url), True
    except Exception:
        return read_backup(), False


def read_backup():
    with open(BACKUP, 'r', encoding='utf-8') as f:
        return f.read()


# 「第幾天」的標題長這樣：D2：…、114/10/10 D2：…、6/27 D1：…、D1（02/26）…
DAY_HEADER = re.compile(
    r'^\s*(?:(?:\d{2,4}/)?(\d{1,2}/\d{1,2})\s*)?[Dd](?:[Aa][Yy])?\s?(\d{1,2})'  # D1、Day1、Day 1、DAY3 都算
    r'(?:\s*[（(](\d{1,2}/\d{1,2})[)）])?(?=[\s：:、，,（(]|$)')
# 有時間的紀錄長這樣：0830 h1770大水塘，北轉腰繞…
TIME_LINE = re.compile(r'^\s*([0-2]\d)[:：]?([0-5]\d)(?!\d)\s*(.+)')
NOT_PLACE = ('出發', '大休', '午休', '休息', '起床', '吃', '煮', '討論', '集合', '開始', '繼續',
             '往', '沿', '經', '走', '回', '去', '拉繩', '涉溪', '通過', '全員', '分公裝', '睡',
             '因為', '然後', '大家', '我們', '【', '離開', '下切', '上切', '休息', '-',
             '一車', '十人', '停靠', '轉錯', '又有', '遇', '一部分', '再度', '因', '找到', '輕裝')


def place_of(rest):
    """從「h1770大水塘，北轉腰繞」這種句子，挑出地點「h1770大水塘」；挑不到就回傳 ''"""
    name = re.split(r'[，,。．\s：:（(；;、]', rest.strip(), maxsplit=1)[0]
    for word in ('到達', '抵達', '到', '於', '在'):
        if name.startswith(word):
            name = name[len(word):]
    for word in ('出發', '後', '前', '開始', '發現', '往', '紮營', '小休', '大休', '午休', '休息'):
        if word in name:
            name = name[:name.index(word)]
    if len(name) < 2 or name.startswith(NOT_PLACE) or '→' in name or len(name) > 12:
        return ''
    return name


def tag_lines(text):
    """一行一行讀，記住「現在第幾天」和「剛經過哪個地點」。
    回傳 [{'day','date','time','place','line'}, ...]"""
    day, date = None, ''
    rows = []
    for line in text.splitlines():
        line = line.strip()
        m = DAY_HEADER.match(line)
        if m:
            day = int(m.group(2))
            date = m.group(1) or m.group(3) or ''
        t = TIME_LINE.match(line)
        time, place = (t.group(1) + t.group(2), place_of(t.group(3))) if t and not m and '→' not in line else ('', '')
        rows.append({'day': day, 'date': date, 'time': time, 'place': place, 'line': line})
    if all(r['day'] is None for r in rows):   # 整篇都沒寫 D1、D2（例如一日行程），就當作 D1
        for r in rows:
            r['day'] = 1
    # 同一天可能出現兩次（前面行程表寫「2/26 Day1」、內文只寫「Day 1」），日期統一，才不會變兩張卡
    dates = {}
    for r in rows:
        if r['date'] and r['day'] not in dates:
            dates[r['day']] = r['date']
    for r in rows:
        r['date'] = dates.get(r['day'], '')
    return rows


def add_segments(rows):
    """幫每一行找出「前一個地點 → 下一個地點」，就是它所在的路段"""
    prev = None
    for r in rows:
        if r['day'] is not None and DAY_HEADER.match(r['line']):
            prev = None                     # 新的一天，從頭算
        if r['place']:
            prev = (r['time'], r['place'], r['day'])
        r['from'] = prev
    nxt = None
    for r in reversed(rows):
        if r['day'] is not None and DAY_HEADER.match(r['line']):
            r['to'] = None; nxt = None; continue
        r['to'] = nxt
        if r['place']:
            nxt = (r['time'], r['place'], r['day'])
    return rows


def day_label(day, date=''):
    if day is None:
        return '行程概要'
    return f'D{day}' + (f'（{date}）' if date else '')


def segment_label(r):
    """例如：D2｜0830 h1770大水塘 → 1200 山頭H2010"""
    head = day_label(r['day'], r['date'])
    if DAY_HEADER.match(r['line']) or r['day'] is None:
        return head if r['day'] is None else head + '｜行程概要'
    a, b = r.get('from'), r.get('to')
    if a and b:
        return f'{head}｜{a[0]} {a[1]} → {b[0]} {b[1]}'
    if a:
        return f'{head}｜{a[0]} {a[1]} 之後'
    if b:
        return f'{head}｜{b[0]} {b[1]} 之前'
    return head + '｜整天'                 # 這天沒寫時間地點，就整天放一起


def is_plan(r):
    """是不是「事前行程表」那種行：例如「D2：C1→王武塔山→…」"""
    if r['seg'].endswith('行程概要'):       # 標題行、或當天找不到任何路標
        return True
    return not r['time'] and '→' in r['line']   # 沒有時間、只有一串箭頭


def classify(text):
    """拿螢光筆讀紀錄：回傳 {'營地': [{'seg','line',…}, ...], '水源': [...], ...}"""
    rows = add_segments(tag_lines(text))
    for i, r in enumerate(rows):
        r['seg'] = segment_label(r)
        r['_i'] = i                         # 原本在第幾行，排順序用
    result = {name: [] for name in keywords}
    for name in keywords:                    # 一個袋子一個袋子
        for r in rows:                       # 一行一行讀（同時知道在哪一段路上）
            if is_plan(r):                   # 行程表那幾行不算，只留爬山當天寫的
                continue
            small = r['line'].lower()
            for fake in NOT_KEYWORD:         # 先拿掉「看起來像、其實不是」的詞
                small = small.replace(fake, '')
            for word in keywords[name]:      # 一個關鍵字一個關鍵字比
                if word in small:
                    result[name].append(r)
                    break
    return result


def route_points(text):
    """整條路線上抓到的地點，畫路段時間軸用：[(day, time, place), ...]"""
    return [(r['day'], r['time'], r['place']) for r in tag_lines(text) if r['place']]


def merge(result):
    """把五個袋子倒在一起：同一句只留一次，後面記下它屬於哪幾類。
    回傳照原文順序排好的 [{'seg', 'line', 'tags': ['水源', '地形落差']}, ...]"""
    rows = {}
    for name, items in result.items():
        for r in items:
            if r['_i'] not in rows:
                rows[r['_i']] = {'seg': r['seg'], 'line': r['line'], 'tags': []}
            rows[r['_i']]['tags'].append(name)
    return [rows[i] for i in sorted(rows)]


def make_report(result, alerts=None):
    """把重點抄成一張紙：先放每日提醒，再照路段排，每句只寫一次，後面標上類別"""
    report = '非傳統路線紀錄小幫手｜簡化紀錄\n'
    for name, items in result.items():
        report += f'{name} {len(items)}　'
    report += '\n'
    if alerts:
        report += '\n【每日提醒】（只根據紀錄有沒有寫到，出發前請再確認）\n'
        for a in alerts:
            report += f"  {a['day']}：" + '　'.join(alert_flags(a)) + '\n'
    last = None
    for r in merge(result):
        if r['seg'] != last:
            report += '\n▸ ' + r['seg'] + '\n'
            last = r['seg']
        report += '  ' + r['line'] + '　' + ''.join('〔' + t + '〕' for t in r['tags']) + '\n'
    return report


def find_words(lines, words):
    """從一堆句子裡，挑出含有這些字的句子"""
    found = []
    for line in lines:
        for word in words:
            if word in line:
                found.append(line)
                break
    return found


def daily_alerts(text, result):
    """每天一張提醒卡：哪天紀錄沒寫到水源、哪天要揹水、哪天一定要走到營地。
    回傳 [{'day', 'words', 'lines', 'water', 'carry', 'camp_mid', 'no_bivouac', 'last'}, ...]"""
    rows = add_segments(tag_lines(text))
    days = {}                                  # {'D2（10/10）': [這天寫的每一句]}
    for r in rows:
        r['seg'] = segment_label(r)
        if r['day'] is None or is_plan(r):     # 行程表、前言不算
            continue
        key = (r['day'], day_label(r['day'], r['date']))
        days.setdefault(key, []).append(r['line'])

    alerts = []
    order = sorted(days.items())                     # 照 D0、D1、D2… 排好
    for i, ((num, day), lines) in enumerate(order):
        water = [r['line'] for r in result['水源'] if r['seg'].startswith(day + '｜')]
        camp = [r for r in result['營地'] if r['seg'].startswith(day + '｜')]
        # 中途可以紮營的句子：不在「最後一個地點之後」那段（那段通常就是當晚營地）
        camp_mid = [r['line'] for r in camp if not r['seg'].endswith('之後')]
        alerts.append({
            'day': day,
            'words': day_keywords(lines),                      # 這天最常提到的詞
            'lines': len(lines),
            'water': water,                                    # 這天寫到水源的句子
            'carry': find_words(lines, ALERT_WORDS['揹水']),    # 明白寫要揹水的句子
            'camp_mid': camp_mid,                              # 中途能紮營的句子
            'no_bivouac': find_words(lines, ALERT_WORDS['不能迫降']),
            'last': i == len(order) - 1,                       # 最後一天是下山，不用紮營
        })
    return alerts


def alert_flags(a):
    """把一天的提醒變成幾行短短的結論"""
    flags = []
    if not a['water']:
        flags.append('🚱 紀錄裡沒寫到水源')
    if a['carry'] or not a['water']:
        flags.append('🎒 要揹水')
    if a['no_bivouac'] or (not a['camp_mid'] and not a['last']):
        flags.append('⛺ 一定要走到營地（中途沒提到能迫降的地方）')
    return flags or ['✅ 有寫到水源，中途也有地方可以紮營']


# 挑關鍵詞時不要的字：每天都會寫、看了也沒幫助
BORING = ['一個', '大山', '登山', '筆者', '上次', '山頂', '路線', '出發', '繼續', '開始', '沿途', '狀況', '抵達', '到達', '休息', '大家', '我們', '左右', '一下', '回來', '心得', '爽爽', '往東', '往西', '往南', '往北']


def day_keywords(lines, n=5):
    """用 jieba 把一天的紀錄斷詞，挑出這天最重要的幾個詞（例如：鐵道、布條、電塔）"""
    words = jieba.analyse.extract_tags(' '.join(lines), topK=20)
    good = []
    for w in words:
        if w in BORING or len(w) < 2:                     # 去掉無聊的詞
            continue
        if not any('一' <= ch <= '龥' for ch in w):         # 沒有中文字的不要（0610、9k、--）
            continue
        good.append(w)
    return good[:n]


def fuzzy_has(search, line):
    """搜尋：一模一樣有找到，或「很像」也算（打成「大水堂」也找得到「大水塘」）"""
    if search in line:
        return True
    if len(search) < 3:              # 太短的字很容易「看起來像」，只算一模一樣
        return False
    return fuzz.partial_ratio(search, line) >= 66


def waypoint_kind(name):
    """航點名字 → ⛺ 營地、💧 水源、📍 其他"""
    if re.search(r'營|山屋|工寮|獵寮|C\d|迫降', name, re.I):
        return '⛺'
    if re.search(r'水|溪|池|泉', name):
        return '💧'
    return '📍'


def gpx_waypoints(gpx):
    """GPX 裡的航點（wpt）：[{'lat', 'lon', 'label', 'kind', 'ele'}, ...]"""
    return [{'lat': w.latitude, 'lon': w.longitude, 'label': (w.name or '（沒名字）').strip()[:30],
             'kind': waypoint_kind(w.name or ''), 'ele': round(w.elevation) if w.elevation is not None else None,
             'day': ''}
            for w in gpx.waypoints if -90 <= w.latitude <= 90 and -180 <= w.longitude <= 180]


def elevation_profile(segments, most=400):
    """高度剖面：[{'km': 走了幾公里, 'ele': 高度}, ...]，最多 most 個點"""
    rows, km, last = [], 0.0, None
    for segment in segments:
        for p in segment:
            if last is not None:
                km += haversine_distance(last.latitude, last.longitude, p.latitude, p.longitude) / 1000
            last = p
            if p.elevation is not None:
                rows.append({'km': round(km, 2), 'ele': round(p.elevation)})
    step = max(1, len(rows) // most)
    return rows[::step] + rows[-1:] if rows else []


# ⏱️ 從 GPX 估時：Tobler 登山公式
#   速度（公里/小時）＝ 6 × e^(−3.5 × |坡度 + 0.05|)
#   平地約 5 km/h；微微下坡（坡度 −5%）最快 6 km/h；越陡越慢，太陡的下坡也會慢
def tobler_minutes(meters, rise):
    """走 meters 公尺、高度變化 rise 公尺，要幾分鐘（純走路，不含休息）"""
    if meters <= 0:
        return 0.0
    slope = max(-1.0, min(1.0, rise / meters))      # 坡度上限 100%，避免 GPS 高度亂跳算出怪數字
    speed = 6 * math.exp(-3.5 * abs(slope + 0.05))
    return meters / 1000 / speed * 60


def track_pieces(segments, step=50):
    """把航跡切成約 50 公尺一小段（GPS 高度會抖，太短的小段坡度不準）
    回傳 [{'km': 走到這裡共幾公里, 'm', 'rise', 'min': Tobler 分鐘, 'time'}]"""
    pieces, km = [], 0.0
    for segment in segments:
        start = segment[0]
        dist = 0.0
        for a, b in zip(segment, segment[1:]):
            dist += haversine_distance(a.latitude, a.longitude, b.latitude, b.longitude)
            if dist >= step or b is segment[-1]:
                rise = (b.elevation - start.elevation) if None not in (b.elevation, start.elevation) else 0
                km += dist / 1000
                pieces.append({'km': km, 'm': dist, 'rise': rise, 'min': tobler_minutes(dist, rise),
                               'lat': b.latitude, 'lon': b.longitude, 'time': b.time, 'start_time': start.time})
                start, dist = b, 0.0
    return pieces


def moving_minutes(pieces):
    """真的在走路的時間：每小段速度至少 0.5 km/h、而且中間沒停超過 10 分鐘，才算在走"""
    total = 0.0
    for p in pieces:
        if p['time'] and p['start_time']:
            gap = (p['time'] - p['start_time']).total_seconds() / 60
            if 0 < gap <= 10 or (gap > 0 and p['m'] / 1000 / (gap / 60) >= 0.5):
                total += min(gap, 10 + p['min'])
    return total


def time_plan(gpx, segments):
    """分段估時：有航點就「航點到航點」，沒有就每 1 公里一段
    回傳 {'splits': [...], 'est': 全程 Tobler 分鐘, 'moving': 實際走路分鐘, 'elapsed': 實際總共分鐘, 'factor': 你的腳程係數}"""
    pieces = track_pieces(segments)
    if not pieces:
        return None
    # 航點對到航跡上最近的一小段（300 公尺內才算在路上）
    marks = []
    for w in gpx.waypoints:
        best = min(range(len(pieces)), key=lambda i: haversine_distance(
            w.latitude, w.longitude, pieces[i]['lat'], pieces[i]['lon']))
        if haversine_distance(w.latitude, w.longitude, pieces[best]['lat'], pieces[best]['lon']) <= 300:
            marks.append((best, waypoint_kind(w.name or '') + ' ' + (w.name or '航點').strip()[:20]))
    marks = sorted(dict(marks[::-1]).items())                         # 同一個位置只留一個
    if len(marks) < 1:
        total_km = pieces[-1]['km']
        marks, k = [], 1
        for i, p in enumerate(pieces):
            if p['km'] >= k and total_km - p['km'] > 0.3:            # 最後不到 300 公尺就不另外切
                marks.append((i, f'{k} 公里'))
                k += 1
    stops = [(-1, '🚩 起點')] + [m for m in marks if m[0] < len(pieces) - 1] + [(len(pieces) - 1, '🏁 終點')]
    first_time = pieces[0]['start_time']
    splits = []
    for (a, name_a), (b, name_b) in zip(stops, stops[1:]):
        part = pieces[a + 1:b + 1]
        if not part:
            continue
        t0 = pieces[a]['time'] if a >= 0 else first_time
        t1 = part[-1]['time']
        splits.append({
            'from': name_a, 'to': name_b,
            'km': round(sum(p['m'] for p in part) / 1000, 2),
            'up': round(sum(p['rise'] for p in part if p['rise'] > 0)),
            'down': round(-sum(p['rise'] for p in part if p['rise'] < 0)),
            'min': round(sum(p['min'] for p in part), 1),
            'actual': round((t1 - t0).total_seconds() / 60) if t0 and t1 else None,
        })
    est = sum(p['min'] for p in pieces)
    moving = moving_minutes(pieces)
    elapsed = (pieces[-1]['time'] - first_time).total_seconds() / 60 if first_time and pieces[-1]['time'] else 0
    return {'splits': splits, 'est': round(est), 'moving': round(moving), 'elapsed': round(elapsed),
            'factor': round(moving / est, 2) if moving > 30 and est else None}


def gpx_summary(file, name='軌跡'):
    """讀 GPX 軌跡檔，算出總距離、總爬升、最高點，和畫地圖用的點"""
    gpx = gpxpy.parse(file)
    up, down = gpx.get_uphill_downhill()
    segments = [seg.points for track in gpx.tracks for seg in track.segments if seg.points]
    points = [p for segment in segments for p in segment]
    if not points:
        raise ValueError('檔案裡沒有軌跡點')
    if any(not (-90 <= p.latitude <= 90 and -180 <= p.longitude <= 180) for p in points):
        raise ValueError('檔案包含無效的經緯度')
    heights = [p.elevation for p in points if p.elevation is not None]
    return {
        'name': name,
        'km': round(gpx.length_3d() / 1000, 1),          # 公尺 → 公里
        'up': round(up),
        'down': round(down),
        'top': round(max(heights)) if heights else None,
        'waypoints': gpx_waypoints(gpx),
        'profile': elevation_profile(segments),
        'plan': time_plan(gpx, segments),
        'segments': [[{'lat': p.latitude, 'lon': p.longitude} for p in segment]
                     for segment in segments],
    }


def track_samples(segments):
    """每段獨立取樣。每個取樣點代表一小段距離，避免記錄密度影響重疊比例。"""
    for segment in segments:
        for start, end in zip(segment, segment[1:]):
            length = haversine_distance(start['lat'], start['lon'], end['lat'], end['lon'])
            if not length:
                continue
            steps = math.ceil(length / 20)
            longitude_change = (end['lon'] - start['lon'] + 180) % 360 - 180
            for step in range(steps):
                fraction = (step + 0.5) / steps
                yield {
                    'lat': start['lat'] + (end['lat'] - start['lat']) * fraction,
                    'lon': (start['lon'] + longitude_change * fraction + 180) % 360 - 180,
                }, length / steps


def overlap(a, b, meters=100):
    """估算 A 有多少路程靠近 B，並回傳 A 上符合的取樣點。"""
    def position(point):
        lat, lon = map(math.radians, (point['lat'], point['lon']))
        return (6371000 * math.cos(lat) * math.cos(lon),
                6371000 * math.cos(lat) * math.sin(lon), 6371000 * math.sin(lat))

    def cell(position):
        return tuple(math.floor(axis / meters) for axis in position)

    grid = {}
    for point, _ in b:
        xyz = position(point)
        grid.setdefault(cell(xyz), []).append(xyz)

    same = []
    total = matched = 0
    for point, length in a:
        total += length
        xyz = position(point)
        x, y, z = cell(xyz)
        neighbors = (candidate
                     for i in range(x - 1, x + 2)
                     for j in range(y - 1, y + 2)
                     for k in range(z - 1, z + 2)
                     for candidate in grid.get((i, j, k), ()))
        if any(math.dist(xyz, candidate) <= meters for candidate in neighbors):
            same.append(point)
            matched += length
    return (round(100 * matched / total) if total else None), same


# ---------- 輸入山名，自動搜尋 PTT ----------
# 別名字典：簡稱 → 要搜的完整山名、用來分辨是哪裡的地區線索
# 只有走過的人知道「清水金子」是指哪裡，所以這本字典要靠山友慢慢補
ALIAS = {
    '清水金子': {'找': ['清水山', '金子山', '郡大'], '地區': ['郡大', '南投', '信義']},
    '右岸清水': {'找': ['右岸山', '清水大山'], '地區': ['花蓮', '太魯閣', '秀林']},
}
# 這些地名出現在內文裡，就標出文章大概在哪一區
REGIONS = ['南投', '郡大', '信義', '花蓮', '太魯閣', '秀林', '台中', '宜蘭', '南湖',
           '新竹', '尖石', '桃園', '復興', '嘉義', '阿里山', '高雄', '台東', '屏東']
SEARCH_URL = 'https://www.ptt.cc/bbs/sttmountain/search?q='
NOT_REPORT = ['[出隊]', '[社務]', '[問題]', '[轉載]', 'Re:', '[公告]']   # 不是紀錄的文章


def search_titles(word, pages=4, popularity=None):
    """沿著 PTT 搜尋頁的「上頁」找較舊的文章，依頁數上限讀取，並略過重複文章。"""
    url = SEARCH_URL + urllib.parse.quote(word)
    seen_pages = set()
    articles = {}
    batches = []
    for _ in range(pages):
        if url in seen_pages:
            break
        seen_pages.add(url)
        try:
            page_html = open_page(url)
        except (OSError, UnicodeError):
            break
        batch = []
        for entry in re.split(r'<div class="r-ent">', page_html):
            article = re.search(r'<a href="(/bbs/sttmountain/M\.[^"]+)">([^<]+)</a>', entry)
            if not article:
                continue
            link, title = article.groups()
            article_url = 'https://www.ptt.cc' + link
            if article_url not in articles:
                articles[article_url] = html.unescape(title)
                batch.append(article_url)
                if popularity is not None:
                    badge = re.search(r'<div class="nrec">(.*?)</div>', entry, re.S)
                    if badge:
                        label = re.sub(r'<[^>]*>', '', badge[1]).strip()
                        if label == '爆':
                            popularity[article_url] = 100
                        elif label.startswith('X'):
                            popularity[article_url] = -10 * int(label[1:] or '1') if label[1:].isdigit() else -1
                        else:
                            popularity[article_url] = int(label) if label.lstrip('-').isdigit() else 0
        batches.append(batch)
        next_page = re.search(r'<a\b[^>]*href="([^"]+)"[^>]*>\s*(?:&lsaquo;\s*)?上頁\s*</a>', page_html)
        if not next_page:
            break
        url = urllib.parse.urljoin(url, html.unescape(next_page[1]))
        parsed = urllib.parse.urlsplit(url)
        if (parsed.scheme, parsed.netloc, parsed.path) != ('https', 'www.ptt.cc', '/bbs/sttmountain/search'):
            break
    # 同等標題相關度時輪流取各頁，避免較舊的頁面全被候選上限擋掉。
    return [(articles[batch[i]], batch[i])
            for i in range(max(map(len, batches), default=0))
            for batch in batches if i < len(batch)]


# ---------- 其他大學山社的網站 ----------
# 這兩個網站的 robots.txt 都允許一般程式讀取（只禁止拿去訓練 AI 的爬蟲）
NTHU_SEARCH = 'https://www.nthumountain.com/search?q='       # 清大山社：網站有搜尋功能
NTHU_SKIP = ['行後', '審隊', '會議', '檢討', '計畫']            # 這些不是走完的紀錄
NCU_LIST = 'https://ncumt.student.ncu.edu.tw/record?page='    # 中央山社：沒有搜尋，只能一頁一頁看清單


def search_nthu(word):
    """用清大山社網站的搜尋，回傳文章 [(標題, 網址), ...]"""
    page = open_page(NTHU_SEARCH + urllib.parse.quote(word))
    part = page[page.find('<h2>文章</h2>'):]                  # 只看「文章」那一區
    found = re.findall(r'<a href="(/article/\d+)">([^<]+)</a>', part)
    return [(html.unescape(t), 'https://www.nthumountain.com' + link)
            for link, t in found if not any(bad in t for bad in NTHU_SKIP)]


class PartialRecords(Exception):
    def __init__(self, records):
        self.records = records


@functools.lru_cache(maxsize=1)
def ncu_records():
    """把中央山社的紀錄清單全部抓下來（一頁 5 篇，翻到沒有新的就停）
    回傳 [(標題, 摘要, 網址), ...]"""
    records, seen = [], set()
    for n in range(1, 21):
        try:
            page = open_page(NCU_LIST + str(n))
        except (OSError, UnicodeError):
            if records:
                raise PartialRecords(records)
            raise
        found = re.findall(r'<h2><a href="(https://ncumt\.student\.ncu\.edu\.tw/record/show/\d+)">([^<]+)</a></h2>'
                           r'(.*?)詳細內容', page, flags=re.S)
        new = [f for f in found if f[0] not in seen]
        if not new:
            break
        for url, title, rest in new:
            seen.add(url)
            records.append((html.unescape(title).strip(), html_to_text(rest), url))
    return records


def search_ncu(words):
    """中央山社沒有搜尋功能，就自己在「標題＋摘要」裡找有沒有這些詞"""
    try:
        records = ncu_records()
    except PartialRecords as partial:
        records = partial.records
    return [(title, url) for title, summary, url in records
            if any(w in title + summary for w in words)]


MONTHS = {m: i for i, m in enumerate(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug',
                                     'Sep', 'Oct', 'Nov', 'Dec'], start=1)}


def find_date(text):
    """找出紀錄是哪個年月：先找內文最前面寫的日期（例如 2024/1/15、2025.12），
    找不到再用 PTT 的發文時間（例如 Thu Mar 24 08:59:45 2011）。回傳 '2024/01' 或 ''"""
    head = '\n'.join(text.splitlines()[:40])                 # 只看前 40 行，通常日期寫在開頭
    m = re.search(r'(20\d{2}|19\d{2})\s*[/.\-年]\s*(\d{1,2})(?!\d)', head)
    if m and 1 <= int(m.group(2)) <= 12:
        return f'{m.group(1)}/{int(m.group(2)):02d}'
    m = re.search(r'時間\s*\w{3} (\w{3}) +\d+ [\d:]+ (\d{4})', text)
    if m and m.group(1) in MONTHS:
        return f'{m.group(2)}/{MONTHS[m.group(1)]:02d}'
    m = re.search(r'(20\d{2})/(\d{1,2})/\d{1,2}', text)       # 最後：整篇裡第一個完整日期（例如發文日期）
    if m and 1 <= int(m.group(2)) <= 12:
        return f'{m.group(1)}/{int(m.group(2)):02d}'
    return ''


def count_word(text, word):
    """數內文提到幾次。「右岸山坡」「右岸山壁」不算「右岸山」，所以後面接坡、壁、徑…的不算"""
    return len(re.findall(re.escape(word) + r'(?![坡壁徑腰谷溝])', text))


def first_mention(text, words, width=60):
    """找內文第一句提到山名的地方，讓使用者不用點進去就知道在講什麼"""
    for line in text.splitlines():
        if 'class=' in line or line.lstrip().startswith(('作者', '標題', '[紀錄]', '[轉錄]')):
            continue                         # PTT 的作者、標題那幾行不算
        if any(count_word(line, w) for w in words):
            return line.strip()[:width]
    return ''


SEARCH_RESULT_LIMIT = 15


def find_articles(name, most=SEARCH_RESULT_LIMIT):
    """輸入山名或簡稱：①查別名字典 ②到 PTT、清大、中央山社、登山補給站找候選 ③打開內文數一數、標出地區。
    回傳照分數排好的 [{'title', 'url', 'source', 'date', 'score', 'region', 'detail', 'keywords', 'mention'}, ...]"""
    name = name.strip()
    if not name or most <= 0:
        return []
    info = ALIAS.get(name, {'找': [name], '地區': []})
    words = info['找']

    candidates = {}
    popularity = {}
    pages = 4 if most <= 15 else 12

    def ptt():
        return [(title, url) for word in words
                for title, url in search_titles(word, pages=pages, popularity=popularity)
                if not any(bad in title for bad in NOT_REPORT)]

    def keepon():
        matches = []
        for word in words:
            try:
                matches.extend(search_keepon(word))
            except (OSError, ValueError):
                continue
        return matches

    def nthu():
        matches = []
        for word in words:
            try:
                matches.extend(search_nthu(word))
            except (OSError, ValueError):
                continue
        return matches

    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = [(label, pool.submit(search)) for label, search in
                [('PTT', ptt), ('清大', nthu), ('補給站', keepon), ('中央', lambda: search_ncu(words))]]
        for label, job in jobs:
            try:
                for title, url in job.result():
                    candidates[url] = (title, label)
            except (OSError, ValueError):
                continue

    ranked = sorted(candidates.items(), key=lambda kv: sum(w in kv[1][0] for w in words), reverse=True)
    ranked = ranked[:most + min(most, 30)]
    results = []

    def read(item):
        url, (title, source) = item
        try:
            return url, title, source, get_text(url)
        except (OSError, ValueError):
            return url, title, source, ''

    # 每批最多四篇，等這批結束再發下一批。來源清單的排序不受連線先後影響。
    with ThreadPoolExecutor(max_workers=4) as pool:
        for offset in range(0, len(ranked), 4):
            for url, title, source, text in pool.map(read, ranked[offset:offset + 4]):
                if not text:
                    continue
                score = sum(count_word(text, w) for w in words + info['地區'])
                if score == 0 and not any(w in title for w in words):
                    continue
                lines = text.splitlines()
                regions = [r for r in REGIONS if r in text][:3]
                results.append({'title': title, 'url': url, 'source': source, 'date': find_date(text),
                                'popularity': popularity.get(url), 'score': score, 'region': regions,
                                'keywords': day_keywords(lines, 6), 'mention': first_mention(text, words),
                                'tags': road_tags(text),
                                'detail': sum(bool(TIME_LINE.match(line)) for line in lines) >= 5})
                if len(results) == most:
                    break
            if len(results) == most:
                break
    # 有詳細紀錄的排前面，同樣的再比提到幾次
    results.sort(key=lambda r: (r['detail'], r['score']), reverse=True)
    return results


# ============================================================
#  記錄估時表：好幾篇紀錄，對到同一串地標，算出每段要走多久
#  （跟社團直企「記錄估時」那張表一樣：一欄一篇紀錄、一列一個地標）
# ============================================================
def mark_key(mark):
    """把地標整理成好比對的名字：「6.9K 賽良久營地 H2693」→「賽良久營地」"""
    mark = re.sub(r'[（(][^）)]*[）)]', ' ', mark)                 # 括號裡的備註拿掉
    mark = re.sub(r'\d+(\.\d+)?\s*[Kk]\b|[Hh]\s?\d{3,4}m?|\bC\d\b', ' ', mark)  # 里程、海拔、C0 營地代號
    return re.sub(r'\s+', '', mark)


def timed_points(text):
    """紀錄裡「有寫時間」的每一行：[(第幾天, 'HHMM', 那一行字), ...]"""
    return [(r['day'], r['time'], r['line'][len(r['time']):] if r['line'].startswith(r['time']) else r['line'])
            for r in tag_lines(text) if r['time']]


def match_marks(marks, points, cutoff=85):          # 85 分以上才算同一個地方（「第一獵寮」和「第二獵寮」只有 75 分）
    """每個地標，往後找「名字最像」的那一行，拿它的時間。
    只往後找（紀錄是照順序寫的），所以回頭路上同一個地名也對得到。
    回傳每個地標的 (到達, 出發)，例如 ('0945', '1000')；對不到就是 ('', '')"""
    def score(key, i):
        return fuzz.partial_ratio(key, points[i][2][:30]) if len(key) >= 2 else 0

    found, start = [], 0                    # found：每個地標對到第幾行
    for mark in marks:
        key = mark_key(mark)
        best_i = max(range(start, len(points)), key=lambda i: score(key, i), default=None)
        if best_i is not None and score(key, best_i) >= cutoff:
            found.append(best_i)
            start = best_i + 1
        else:
            found.append(None)

    result = []
    for n, i in enumerate(found):
        if i is None:
            result.append(('', ''))
            continue
        # 出發時間：緊接著的幾行，如果還是這個地點、或寫「出發」，就當作離開的時間
        nxt = next((j for j in found[n + 1:] if j is not None), len(points))
        key, dep, j = mark_key(marks[n]), i, i + 1
        while j < nxt and (score(key, j) >= cutoff or points[j][2].strip().startswith('出發')):
            dep, j = j, j + 1
        result.append((points[i][1], points[dep][1]))
    return result


def minutes(hhmm):
    return int(hhmm[:2]) * 60 + int(hhmm[2:])


def show_time(m):
    """90 分鐘 → '1h30m'（跟直企表一樣的寫法）"""
    h, m = divmod(round(m), 60)
    return f'{h}h{m:02d}m' if h else f'{m}m'


def estimate_table(marks, records):
    """records：{'紀錄名稱': 紀錄全文, ...}
    回傳 (表格的每一列, 每篇對到幾個地標)。
    列的順序：地標、(這段花多久)、地標、(這段花多久)…；最後兩欄是平均、最慢"""
    names = list(records)
    times = {n: match_marks(marks, timed_points(t)) for n, t in records.items()}
    rows = []
    for i, mark in enumerate(marks):
        cell = {n: ' / '.join(dict.fromkeys(x for x in times[n][i] if x)) for n in names}   # 「0945 / 1000」到達／出發
        rows.append({'地標／路段': mark, **cell, '平均': '', '最慢': ''})
        if i == len(marks) - 1:
            break
        row, spent = {'地標／路段': '　↓ 這段走多久'}, []
        for n in names:
            a, b = times[n][i][1], times[n][i + 1][0]     # 這裡「出發」→ 下一個地標「到達」
            gap = minutes(b) - minutes(a) if a and b else None
            if gap is not None and 0 < gap < 12 * 60:      # 時間倒退或太久（隔天了）就不算
                row[n] = show_time(gap)
                spent.append(gap)
            else:
                row[n] = ''
        row['平均'] = show_time(sum(spent) / len(spent)) if spent else ''
        row['最慢'] = show_time(max(spent)) if spent else ''
        rows.append(row)
    hit = {n: sum(1 for t in times[n] if t[0]) for n in names}
    return rows, hit


# ============================================================
#  路況標籤、水源時間表、座標地圖
#  （參考國外網站的做法：WTA 的路況標籤、PCT 水源報告的「日期＋有沒有水」、
#    Komoot 把營地水源畫在地圖上。只學設計，程式是自己寫的）
# ============================================================

# ---------- 🏷️ 路況標籤：一篇紀錄寫到這些字，就貼上這張標籤 ----------
ROAD_TAGS = {
    '🪨崩塌': ['崩壁', '崩塌', '崩坍', '大崩', '崩落', '碎石坡', '崩溝'],
    '🌲倒木': ['倒木'],
    '🌾芒草': ['芒草', '密竹', '鑽竹', '箭竹海', '竹林鑽'],
    '🌊溯溪': ['溯溪', '渡溪', '涉溪', '過溪', '溪谷行', '走溪'],
    '❄️雪': ['積雪', '冰雪', '結冰', '雪況', '冰爪', '雪地', '下雪'],
    '🐝蜂': ['虎頭蜂', '蜂窩', '黃蜂', '蜂螫', '被叮'],
    '🧭路跡不明': ['路跡不明', '無路跡', '路跡消失', '路跡模糊', '沒路跡', '無明顯路跡',
               '開路', '布條稀疏', '找路', '路跡不清'],
}


def road_tags(text):
    """回傳這篇有哪些路況標籤，例如 ['🪨崩塌', '🌊溯溪']"""
    return [tag for tag, words in ROAD_TAGS.items() if any(w in text for w in words)]


# ---------- 💧 水源時間表 ----------
# 由上往下比，先比到的算數（「沒水」要先比，不然會被「水」搶走）
WATER_STATUS = [
    ('❌乾涸', ['乾涸', '沒水', '無水', '乾掉', '已乾', '乾枯', '枯水', '沒有水', '斷水']),
    ('⚠️水小', ['水小', '細流', '水量小', '水量不大', '小水', '滴水', '水少', '混濁', '濁', '接水', '慢慢']),
    ('✅有水', ['取水', '裝水', '打水', '有水', '水量大', '水大', '活水', '充足', '充沛', '溪水',
              '水量穩定', '水量豐', '水源']),
]


def water_status(line):
    for status, words in WATER_STATUS:
        if any(w in line for w in words):
            return status
    return '❔沒寫'


# 名字裡不能有這些字（「沿途有水源」「離溪」「本日路程無水源」都不是地名）
WATER_NAME = re.compile(r'((?:(?![有無沒離的程途在到過往從於和與是])[\u4e00-\u9fffA-Za-z0-9]){2,8}'
                        r'(?:水源|水池|水塘|看天池|水潭|溪|池|泉))')
BAD_PLACE = ('上次', '接上', '來到', '腰繞', '下到', '抵達', '本日', '左右', '三人', '陡', '返回', '回到')


def water_points(text):
    """一篇紀錄裡的水源：[{'place', 'status', 'line'}, ...]（同一個地點只留第一次）"""
    found = {}
    for r in classify(text)['水源']:
        if r['time']:                        # 有時間的行：地點就在時間後面
            place = r['place']
        else:                                # 沒時間的句子：找「○○水池、○○溪」這種名字
            m = WATER_NAME.search(r['line'])
            place = m.group(1) if m else ''
        place = place.split('/')[0]          # 「看天池/休」→「看天池」
        if not place or place.startswith(BAD_PLACE):
            continue
        found.setdefault(place, {'place': place, 'status': water_status(r['line']),
                                 'line': r['line'][:40]})
    return list(found.values())


def water_table(records):
    """records = {欄名（例如「2026/09 補給站」）: 紀錄文字}
    回傳表格 rows：一列一個水源，一欄一篇紀錄，格子是「✅有水｜那一句」"""
    rows = []                                # [{'水源': 地名, 欄名: 格子, ...}]
    keys = []                                # 每一列的比對用名字
    for column, text in records.items():
        for w in water_points(text):
            key = mark_key(w['place'])
            if not key:
                continue
            # 跟已有的水源比：很像（85 分以上）就算同一個
            same = next((i for i, k in enumerate(keys) if fuzz.ratio(k, key) >= 85), None)
            if same is None:
                rows.append({'水源': w['place']})
                keys.append(key)
                same = len(rows) - 1
            rows[same].setdefault(column, f"{w['status']}｜{w['line']}")
    for row in rows:                         # 沒提到的格子
        for column in records:
            row.setdefault(column, '')
    # 好幾篇都提到、而且有寫狀況的水源排前面
    def useful(row):
        cells = [row[c] for c in records if row[c]]
        return len(cells), sum(not c.startswith('❔') for c in cells)
    return sorted(rows, key=useful, reverse=True)


# ---------- 🗺️ 座標：紀錄裡寫的經緯度 ----------
# 常見寫法：N23.52535°, E120.97898°　或　23.52535, 120.97898（台灣的緯度 21～26、經度 119～122）
COORD_NE = re.compile(r'N\s*(2[1-6]\.\d{3,})\s*°?\s*[,，、/\s]*\s*E\s*(1[12]\d\.\d{3,})')
COORD_NUM = re.compile(r'(?<![\d.])(2[1-6]\.\d{4,})\s*°?\s*[,，、/\s]\s*(1[12]\d\.\d{4,})(?![\d.])')


def find_coords(text):
    """回傳 [{'lat', 'lon', 'label', 'kind', 'day'}, ...]；kind 是 ⛺ 💧 📍"""
    points, seen = [], set()
    for r in tag_lines(text):
        line = r['line']
        for m in list(COORD_NE.finditer(line)) + list(COORD_NUM.finditer(line)):
            lat, lon = float(m.group(1)), float(m.group(2))
            if not (21 <= lat <= 26 and 119 <= lon <= 122.5) or (round(lat, 4), round(lon, 4)) in seen:
                continue
            seen.add((round(lat, 4), round(lon, 4)))
            rest = line[:m.start()] + ' ' + line[m.end():]
            rest = re.sub(r'H\s?\d{3,4}\s?[Mm]?|[°()（）,，]', ' ', rest)   # 拿掉高度、括號、度數符號
            label = re.sub(r'\s+', ' ', rest).strip()[:24]
            if not re.search(r'[\u4e00-\u9fff]', label):          # 沒有中文字＝沒寫名字
                label = ''
            kind = '⛺' if any(w in line for w in keywords['營地']) else \
                   '💧' if any(w in line for w in keywords['水源']) else '📍'
            points.append({'lat': lat, 'lon': lon, 'label': label or '（沒寫名字）', 'kind': kind,
                           'day': day_label(r['day']) if r['day'] else ''})
    return points
