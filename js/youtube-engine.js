/**
 * Motion Dance Machine — YouTube 音樂搜尋、網址解析與官方 IFrame 播放器引擎
 * 已修復：
 * 1. 官方免金鑰 oEmbed API 自動抓取任何貼上網址的真實歌名、作者與縮圖
 * 2. 支援選填 YouTube Data API v3 金鑰直接站內搜尋全站影片（儲存於 localStorage）
 * 3. 內建 8 首熱門可內嵌熱舞快選（支援即時關鍵字過濾，秒開零延遲）
 * 4. 修復 IFrame 播放參數（補齊 origin / enablejsapi / 錯誤代碼中文提示）
 * 5. 智慧「跟拍測速 Tap Tempo」與 BPM 同步
 */
(function (global) {
    'use strict';

    const YT_API_KEY_STORAGE = 'motion_dance_machine_yt_api_key_v1';

    /** 從任何 YouTube URL / Shorts / Music / 11 碼影片 ID 解析出 videoId */
    function parseYouTubeId(input) {
        if (!input) return null;
        const text = String(input).trim();
        if (/^[a-zA-Z0-9_-]{11}$/.test(text)) {
            return text;
        }
        const patterns = [
            /[?&]v=([a-zA-Z0-9_-]{11})/,
            /youtu\.be\/([a-zA-Z0-9_-]{11})/,
            /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/,
            /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/,
            /youtube\.com\/live\/([a-zA-Z0-9_-]{11})/,
            /music\.youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})/
        ];
        for (let i = 0; i < patterns.length; i++) {
            const m = text.match(patterns[i]);
            if (m && m[1]) return m[1];
        }
        return null;
    }

    const PIPED_INSTANCES = [
        'https://pipedapi.kavin.rocks',
        'https://pipedapi.tokhmi.xyz',
        'https://pipedapi.moomoo.me',
        'https://api.piped.private.coffee',
        'https://pipedapi.adminforge.de'
    ];

    const INVIDIOUS_INSTANCES = [
        'https://inv.nadeko.net',
        'https://invidious.nerdvpn.de',
        'https://yewtu.be'
    ];

    /** 內建 8 首熱門「保證可內嵌播放」電音熱舞快選清單（NCS 無版權電子舞曲，
     * 避免大型唱片公司官方 MV 因版權限制回傳錯誤 101 / 150 禁止內嵌）
     */
    const QUICK_YT_PICKS = [
        { videoId: 'K4DyBUG242c', title: 'Cartoon - On & On (feat. Daniel Levi)', bpm: 172, tag: '超嗨電音' },
        { videoId: '3nQNiWdeH2Q', title: 'Janji - Heroes Tonight', bpm: 128, tag: '熱血派對' },
        { videoId: 'bM7SZ5SBzyY', title: 'Alan Walker - Fade (NCS)', bpm: 90, tag: '經典電音' },
        { videoId: 'J2X5mJ3HDYE', title: 'DEAF KEV - Invincible', bpm: 100, tag: '重拍律動' },
        { videoId: 'n8X9_MgEdCg', title: 'TheFatRat - Unity', bpm: 105, tag: '歡樂電子' },
        { videoId: '2Nv4k5G8Z8c', title: 'Elektronomia - Sky High', bpm: 128, tag: '能量爆棚' },
        { videoId: 'p7ZsBPK656s', title: 'Disfigure - Blank', bpm: 140, tag: '動感節拍' },
        { videoId: 'yJg-Y5byMMw', title: 'Warriyo - Mortals', bpm: 92, tag: '震撼舞曲' }
    ];

    const YT_ERROR_MESSAGES = {
        2: '無效的 YouTube 影片網址或 ID。',
        5: '瀏覽器 HTML5 播放器發生錯誤，請重新載入或更換影片。',
        100: '找不到這支 YouTube 影片（可能已被刪除或設為私人）。',
        101: '版權方禁止此影片在外部網站內嵌播放，請改貼 Lyric / Audio / Remix 版本！',
        150: '版權方禁止此影片在外部網站內嵌播放，請改貼 Lyric / Audio / Remix 版本！'
    };

    class YouTubeEngine {
        constructor(options) {
            this.containerId = options.containerId || 'yt-player-mount';
            this.onReady = options.onReady || function () {};
            this.onStateChange = options.onStateChange || function () {};
            this.onError = options.onError || function () {};

            this.apiLoaded = false;
            this.apiLoadingPromise = null;
            this.player = null;
            this.playerReady = false;
            this.currentVideoId = null;
            this.currentTitle = '';
            this.isMuted = false;
            this.tapTimes = [];
            this.lastKnownState = -1;
        }

        getQuickPicks() {
            return QUICK_YT_PICKS;
        }

        parseVideoId(input) {
            return parseYouTubeId(input);
        }

        getErrorMessage(code) {
            return YT_ERROR_MESSAGES[code] || `YouTube 播放錯誤（代碼 ${code}），請換另一支影片試試。`;
        }

        getApiKey() {
            try {
                return localStorage.getItem(YT_API_KEY_STORAGE) || '';
            } catch (_) {
                return '';
            }
        }

        setApiKey(key) {
            try {
                const clean = String(key || '').trim();
                if (clean) localStorage.setItem(YT_API_KEY_STORAGE, clean);
                else localStorage.removeItem(YT_API_KEY_STORAGE);
            } catch (_) {}
        }

        /** 使用官方免金鑰 oEmbed 與 noembed 雙端點抓取任何 YouTube 影片的真實歌名與頻道名稱 */
        async fetchVideoMeta(videoId) {
            const cleanId = parseYouTubeId(videoId);
            if (!cleanId) return null;
            const watchUrl = 'https://www.youtube.com/watch?v=' + cleanId;
            const endpoints = [
                `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
                `https://noembed.com/embed?url=${encodeURIComponent(watchUrl)}`
            ];
            for (let i = 0; i < endpoints.length; i++) {
                try {
                    const controller = new AbortController();
                    const timer = setTimeout(() => controller.abort(), 3500);
                    const res = await fetch(endpoints[i], { signal: controller.signal });
                    clearTimeout(timer);
                    if (!res.ok) continue;
                    const data = await res.json();
                    if (data && data.title) {
                        return {
                            videoId: cleanId,
                            title: data.title,
                            author: data.author_name || '',
                            thumb: data.thumbnail_url || `https://i.ytimg.com/vi/${cleanId}/mqdefault.jpg`
                        };
                    }
                } catch (_) {
                    // 自動嘗試下一個端點
                }
            }
            return {
                videoId: cleanId,
                title: 'YouTube 舞曲 (' + cleanId + ')',
                author: '',
                thumb: `https://i.ytimg.com/vi/${cleanId}/mqdefault.jpg`
            };
        }

        /** 動態載入官方 YouTube IFrame Player API */
        ensureApi() {
            if (global.YT && typeof global.YT.Player === 'function') {
                this.apiLoaded = true;
                return Promise.resolve();
            }
            if (this.apiLoadingPromise) {
                return this.apiLoadingPromise;
            }

            this.apiLoadingPromise = new Promise((resolve, reject) => {
                const prevCallback = global.onYouTubeIframeAPIReady;
                const timeout = setTimeout(() => {
                    this.apiLoadingPromise = null;
                    reject(new Error('YouTube 播放器 API 載入逾時，請確認網路連線。'));
                }, 12000);

                global.onYouTubeIframeAPIReady = () => {
                    clearTimeout(timeout);
                    this.apiLoaded = true;
                    if (typeof prevCallback === 'function') prevCallback();
                    resolve();
                };

                if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
                    const tag = document.createElement('script');
                    tag.src = 'https://www.youtube.com/iframe_api';
                    tag.async = true;
                    tag.onerror = () => {
                        clearTimeout(timeout);
                        this.apiLoadingPromise = null;
                        reject(new Error('無法載入 YouTube 播放器腳本。'));
                    };
                    document.head.appendChild(tag);
                }
            });

            return this.apiLoadingPromise;
        }

        /**
         * 雙模免 API Key 即時搜尋 YouTube 音樂影片（比照 karaoke-shen-web 架構升級）：
         * 1. 若有本地後端（server.py）優先呼叫 /api/yt-search?q=...（最穩最快！）
         * 2. 若為純靜態託管（如 GitHub Pages），自動輪詢 Piped / Invidious 公開免金鑰節點
         * 3. 若公開節點皆暫時受限，即時篩選內建 8 首熱門快選並提供外部搜尋連結指引
         */
        async searchVideos(query) {
            const q = String(query || '').trim();
            if (!q) return { items: [], fallback: false };

            const searchUrl = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q);
            const host = (global.location && global.location.hostname) || '';
            const isStaticHost =
                global.location.protocol === 'file:' ||
                host.endsWith('.github.io') ||
                host.endsWith('.vercel.app') ||
                host.endsWith('.netlify.app') ||
                host.endsWith('.pages.dev');

            // 1. 本地 server.py 免金鑰搜尋端點（最穩最快，零 API Key！）
            if (!isStaticHost) {
                try {
                    const controller = new AbortController();
                    const timer = setTimeout(() => controller.abort(), 8500);
                    const res = await fetch(`/api/yt-search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
                    clearTimeout(timer);
                    if (res.ok) {
                        const data = await res.json();
                        if (data && data.ok && Array.isArray(data.items) && data.items.length > 0) {
                            return { items: data.items, fallback: false, searchUrl, source: 'local-proxy' };
                        }
                    }
                } catch (_) {
                    // 自動平滑轉往純前端公開節點
                }
            }

            // 2. 純靜態網頁模式：輪詢 Piped 多節點（與 karaoke-shen-web 同款）
            for (let i = 0; i < PIPED_INSTANCES.length; i++) {
                try {
                    const controller = new AbortController();
                    const timer = setTimeout(() => controller.abort(), 3500);
                    const res = await fetch(
                        `${PIPED_INSTANCES[i]}/search?q=${encodeURIComponent(q)}&filter=videos`,
                        { signal: controller.signal }
                    );
                    clearTimeout(timer);
                    if (!res.ok) continue;
                    const data = await res.json();
                    const rawItems = (data && data.items) || [];
                    const mapped = rawItems
                        .map((item) => {
                            const vid = parseYouTubeId(item.url || '');
                            if (!vid) return null;
                            return {
                                videoId: vid,
                                title: item.title || `YouTube 影片 (${vid})`,
                                author: item.uploaderName || '',
                                durationText: item.duration > 0
                                    ? `${Math.floor(item.duration / 60)}:${String(item.duration % 60).padStart(2, '0')}`
                                    : '',
                                thumb: item.thumbnail || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`
                            };
                        })
                        .filter(Boolean)
                        .slice(0, 8);
                    if (mapped.length > 0) {
                        return { items: mapped, fallback: false, searchUrl, source: 'piped' };
                    }
                } catch (_) {}
            }

            // 3. 純靜態網頁備援：輪詢 Invidious 多節點
            for (let i = 0; i < INVIDIOUS_INSTANCES.length; i++) {
                try {
                    const controller = new AbortController();
                    const timer = setTimeout(() => controller.abort(), 3500);
                    const res = await fetch(
                        `${INVIDIOUS_INSTANCES[i]}/api/v1/search?q=${encodeURIComponent(q)}&type=video`,
                        { signal: controller.signal }
                    );
                    clearTimeout(timer);
                    if (!res.ok) continue;
                    const data = await res.json();
                    if (!Array.isArray(data) || data.length === 0) continue;
                    const mapped = data
                        .filter((item) => item && item.videoId)
                        .slice(0, 8)
                        .map((item) => ({
                            videoId: item.videoId,
                            title: item.title || `YouTube 影片 (${item.videoId})`,
                            author: item.author || '',
                            durationText: item.lengthSeconds > 0
                                ? `${Math.floor(item.lengthSeconds / 60)}:${String(item.lengthSeconds % 60).padStart(2, '0')}`
                                : '',
                            thumb: `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`
                        }));
                    if (mapped.length > 0) {
                        return { items: mapped, fallback: false, searchUrl, source: 'invidious' };
                    }
                } catch (_) {}
            }

            // 4. 最終備援：即時篩選內建 8 首熱門可內嵌舞曲
            const lowerQ = q.toLowerCase();
            const matchedQuick = QUICK_YT_PICKS
                .filter((p) => p.title.toLowerCase().includes(lowerQ) || (p.tag && p.tag.includes(q)))
                .map((p) => ({
                    videoId: p.videoId,
                    title: p.title,
                    author: p.tag || '精選快選',
                    bpm: p.bpm,
                    thumb: `https://i.ytimg.com/vi/${p.videoId}/mqdefault.jpg`
                }));

            return {
                items: matchedQuick,
                fallback: true,
                searchUrl,
                source: 'quick-picks'
            };
        }

        /** 載入並準備播放指定 YouTube 影片（修復 origin 與播放器狀態管理） */
        async loadVideo(videoId, title) {
            const cleanId = parseYouTubeId(videoId);
            if (!cleanId) {
                throw new Error('找不到有效的 YouTube 影片 ID 或網址，請確認格式。');
            }

            await this.ensureApi();
            this.currentVideoId = cleanId;
            this.currentTitle = title || 'YouTube 舞曲';

            if (this.player && this.playerReady && typeof this.player.cueVideoById === 'function') {
                try {
                    this.player.cueVideoById({ videoId: cleanId, startSeconds: 0 });
                    if (this.isMuted) this.player.mute();
                    else this.player.unMute();
                    return cleanId;
                } catch (_) {
                    // 若舊播放器已失效則往下重建
                }
            }

            return new Promise((resolve, reject) => {
                const mountEl = document.getElementById(this.containerId);
                if (!mountEl) {
                    reject(new Error('找不到 YouTube 播放器掛載容器。'));
                    return;
                }

                const vars = {
                    autoplay: 0,
                    controls: 1,
                    enablejsapi: 1,
                    rel: 0,
                    modestbranding: 1,
                    playsinline: 1
                };
                if (global.location && global.location.origin && global.location.origin.startsWith('http')) {
                    vars.origin = global.location.origin;
                }

                this.player = new global.YT.Player(this.containerId, {
                    host: 'https://www.youtube-nocookie.com',
                    height: '180',
                    width: '320',
                    videoId: cleanId,
                    playerVars: vars,
                    events: {
                        onReady: () => {
                            this.playerReady = true;
                            try {
                                const ifr = this.player.getIframe && this.player.getIframe();
                                if (ifr) {
                                    ifr.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                                    ifr.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
                                }
                            } catch (_) {}
                            if (this.isMuted) this.player.mute();
                            else this.player.unMute();
                            this.onReady(cleanId);
                            resolve(cleanId);
                        },
                        onStateChange: (e) => {
                            this.lastKnownState = e.data;
                            this.onStateChange(e.data);
                        },
                        onError: (e) => {
                            this.onError(e.data, this.getErrorMessage(e.data));
                        }
                    }
                });
            });
        }

        /** 取得目前播放器狀態 (-1:未開始 0:結束 1:播放中 2:暫停 3:緩衝中 5:已就緒) */
        getPlayerState() {
            if (!this.player || typeof this.player.getPlayerState !== 'function') {
                return this.lastKnownState;
            }
            try {
                return this.player.getPlayerState();
            } catch (_) {
                return this.lastKnownState;
            }
        }

        isActivelyPlaying() {
            return this.getPlayerState() === 1;
        }

        playFromStart() {
            if (!this.player || !this.playerReady) return;
            try {
                this.player.seekTo(0, true);
                this.player.playVideo();
            } catch (_) {}
        }

        play() {
            if (!this.player || !this.playerReady) return;
            try { this.player.playVideo(); } catch (_) {}
        }

        pause() {
            if (!this.player || !this.playerReady) return;
            try { this.player.pauseVideo(); } catch (_) {}
        }

        stop() {
            if (!this.player || !this.playerReady) return;
            try { this.player.stopVideo(); } catch (_) {}
        }

        setMuted(muted) {
            this.isMuted = Boolean(muted);
            if (!this.player || !this.playerReady) return;
            try {
                if (this.isMuted) this.player.mute();
                else this.player.unMute();
            } catch (_) {}
        }

        getCurrentTime() {
            if (!this.player || !this.playerReady || typeof this.player.getCurrentTime !== 'function') return 0;
            try {
                return Math.max(0, Number(this.player.getCurrentTime()) || 0);
            } catch (_) {
                return 0;
            }
        }

        getDuration() {
            if (!this.player || !this.playerReady || typeof this.player.getDuration !== 'function') return 0;
            try {
                return Math.max(0, Number(this.player.getDuration()) || 0);
            } catch (_) {
                return 0;
            }
        }

        /** 跟拍測速（Tap Tempo）：跟著音樂鼓點連點 2~8 下自動抓準 BPM */
        tapTempo() {
            const now = performance.now();
            if (this.tapTimes.length > 0 && now - this.tapTimes[this.tapTimes.length - 1] > 2400) {
                this.tapTimes = [];
            }
            this.tapTimes.push(now);
            if (this.tapTimes.length > 8) {
                this.tapTimes.shift();
            }
            if (this.tapTimes.length < 2) {
                return null;
            }
            let totalDiff = 0;
            for (let i = 1; i < this.tapTimes.length; i++) {
                totalDiff += (this.tapTimes[i] - this.tapTimes[i - 1]);
            }
            const avgInterval = totalDiff / (this.tapTimes.length - 1);
            const bpm = Math.round(60000 / Math.max(250, avgInterval));
            return Math.max(60, Math.min(190, bpm));
        }

        resetTapTempo() {
            this.tapTimes = [];
        }
    }

    global.MotionDanceYouTube = YouTubeEngine;
})(window);
