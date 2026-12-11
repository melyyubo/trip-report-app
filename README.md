# 非傳統路線紀錄小幫手（手機 App 版）

找登山紀錄、整理營地／水源／路況、做記錄估時表；存到手機，山上沒網路也能看。

- `docs/`：手機 App（HTML＋CSS＋JavaScript，PWA，放在 GitHub Pages）
- `backend/`：後端 API（Python＋FastAPI，放在 Render）
- `render.yaml`：Render 的設定

本機測試：
```
cd backend && uvicorn api:app --reload      # 後端 http://127.0.0.1:8000
python3 -m http.server 8610 --directory docs  # App  http://localhost:8610
```
