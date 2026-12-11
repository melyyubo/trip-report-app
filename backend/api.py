# ============================================================
#  後端 API：手機 App 來「要資料」的窗口
#  App（JavaScript）不能直接去抓 PTT、清大的網頁，所以由這支 Python 代勞：
#    /search    輸入山名 → 找紀錄
#    /analyze   給網址或貼上的文字 → 五類重點＋每日提醒
#    /estimate  地標＋好幾篇紀錄 → 記錄估時表
#  本機執行：uvicorn api:app --reload   （再打開 http://127.0.0.1:8000/docs 可以試按）
# ============================================================
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

import 小幫手核心 as core

app = FastAPI(title='非傳統路線紀錄小幫手 API')
# CORS：允許「別的網址」（GitHub Pages 上的 App）來跟這裡要資料
app.add_middleware(CORSMiddleware, allow_origins=['*'], allow_methods=['*'], allow_headers=['*'])


class AnalyzeIn(BaseModel):
    url: str = ''
    text: str = ''


class EstimateIn(BaseModel):
    marks: list[str]
    records: list[list[str]]          # [[紀錄名稱, 網址], ...]


@app.get('/')
def hello():
    return {'ok': True}               # App 用這個確認後端醒著（免費主機沒人用會睡著）


@app.get('/search')
def search(name: str):
    if not name.strip():
        raise HTTPException(400, '請輸入山名')
    return core.find_articles(name)


@app.post('/analyze')
def analyze(body: AnalyzeIn):
    if body.text.strip():
        text = body.text
    elif body.url.strip():
        try:
            text = core.get_text(body.url.strip())
        except Exception:
            raise HTTPException(502, '抓不到這個網址的文章')
    else:
        raise HTTPException(400, '請給網址或貼上文字')
    result = core.classify(text)
    alerts = core.daily_alerts(text, result)
    return {
        'date': core.find_date(text),
        'total': len([l for l in text.splitlines() if l.strip()]),
        # 每一類只回傳 App 會顯示的東西：在哪段路、那一句
        'categories': {name: [{'seg': r['seg'], 'line': r['line']} for r in rows]
                       for name, rows in result.items()},
        'alerts': [{'day': a['day'], 'words': a['words'], 'flags': core.alert_flags(a),
                    'water': a['water'], 'carry': a['carry'], 'camp_mid': a['camp_mid']}
                   for a in alerts],
    }


@app.post('/estimate')
def estimate(body: EstimateIn):
    marks = [m.strip() for m in body.marks if m.strip()]
    records, failed = {}, []
    for title, url in body.records:
        try:
            records[title] = core.get_text(url)
        except Exception:
            failed.append(title)
    if len(marks) < 2 or not records:
        raise HTTPException(400, '至少要 2 個地標、1 篇讀得到的紀錄')
    rows, hit = core.estimate_table(marks, records)
    return {'columns': list(rows[0].keys()), 'rows': rows, 'hit': hit, 'failed': failed}
