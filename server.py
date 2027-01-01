#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Motion Dance Machine — 免 API Key 本地伺服器（靜態網頁 + YouTube 即時搜尋端點）
使用方式：python server.py
啟動後開啟：http://127.0.0.1:8765/
功能：
  1. 完整支援靜態網頁檔案服務（取代 python -m http.server）
  2. 提供 GET /api/yt-search?q=<關鍵字>，無須任何 API Key 即可即時搜尋 YouTube 影片！
"""

import json
import os
import re
import sys
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"
PORT = 8765


def fetch_youtube_search_results(query, limit=8):
    """直接解析 YouTube 官方搜尋頁面中的 ytInitialData JSON（免金鑰、零外部依賴）。"""
    q = (query or "").strip()
    if not q:
        return []

    # 加上 gl=TW&hl=zh-TW，讓搜尋結果偏向臺灣地區流行排序與繁體中文標題
    url = f"https://www.youtube.com/results?search_query={urllib.parse.quote(q)}&gl=TW&hl=zh-TW"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            ),
            "Accept-Language": "zh-TW,zh;q=0.95,en-US;q=0.7,en;q=0.6",
        },
    )

    with urllib.request.urlopen(req, timeout=8) as resp:
        html = resp.read().decode("utf-8", errors="ignore")

    # 從 HTML 中擷取 ytInitialData JSON
    match = re.search(r"var ytInitialData = (\{.*?\});</script>", html, re.S)
    if not match:
        match = re.search(r'ytInitialData"\s*:\s*(\{.*?\})\s*,\s*"', html, re.S)
    if not match:
        return []

    data = json.loads(match.group(1))
    items = []
    seen_ids = set()

    def walk(node):
        if len(items) >= limit:
            return
        if isinstance(node, dict):
            if "videoRenderer" in node:
                vr = node["videoRenderer"]
                vid = vr.get("videoId")
                if vid and vid not in seen_ids:
                    title_runs = vr.get("title", {}).get("runs", [])
                    title = "".join(r.get("text", "") for r in title_runs) or vr.get("title", {}).get("simpleText", "")
                    owner_runs = vr.get("ownerText", {}).get("runs", [])
                    author = "".join(r.get("text", "") for r in owner_runs)
                    length_text = vr.get("lengthText", {}).get("simpleText", "")
                    if title and length_text:  # 排除無時長直播，優先回傳一般音樂影片
                        seen_ids.add(vid)
                        items.append(
                            {
                                "videoId": vid,
                                "title": title,
                                "author": author,
                                "durationText": length_text,
                                "thumb": f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg",
                            }
                        )
                return
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for elem in node:
                walk(elem)

    walk(data)
    return items


class MotionDanceHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        # 避免瀏覽器過度快取開發中檔案
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/yt-search":
            params = urllib.parse.parse_qs(parsed.query)
            query = params.get("q", [""])[0]
            try:
                results = fetch_youtube_search_results(query, limit=8)
                payload = json.dumps({"ok": True, "query": query, "items": results}, ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
            except Exception as exc:
                payload = json.dumps({"ok": False, "error": str(exc), "items": []}, ensure_ascii=False).encode("utf-8")
                self.send_response(500)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
            return

        return super().do_GET()

    def log_message(self, format, *args):
        # 保持終端機輸出簡潔
        if "/api/" in (args[0] if args else ""):
            super().log_message(format, *args)


def main():
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    server = ThreadingHTTPServer((HOST, PORT), MotionDanceHandler)
    print(f"Motion Dance Machine 已啟動：http://{HOST}:{PORT}/")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n伺服器已停止。")
        server.server_close()


if __name__ == "__main__":
    main()
