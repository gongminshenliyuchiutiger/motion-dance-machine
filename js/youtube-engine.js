/**
 * Motion Dance Machine — YouTube 音樂搜尋、網址解析與官方 IFrame 播放器引擎
 * 支援：
 * 1. 直接貼上任何 YouTube 網址 / Shorts / 11 碼影片 ID 立即載入音樂
 * 2. 關鍵字搜尋（串接公開搜尋端點，並提供優雅降級指引與熱門熱舞快選清單）
 * 3. 官方 YouTube IFrame Player API 精準同步時間軸（play / pause / seek / mute / getCurrentTime）
 * 4. 智慧「跟拍測速 Tap Tempo」演算法，播放 YT 音樂時點 3~4 下即可自動抓準真實 BPM！
 */
(function (global) {
    'use strict';

    /** 從任何 YouTube URL 或 ID 字串解析出 11 碼 videoId */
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
            /youtube\.com\/live\/([a-zA-Z0-9_-]{11})/
        ];
        for (let i = 0; i < patterns.length; i++) {
            const m = text.match(patterns[i]);
            if (m && m[1]) return m[1];
        }
        return null;
    }

    /** 內建精選熱門可嵌入熱舞音樂快捷清單（無金鑰即可一鍵載入） */
    const QUICK_YT_PICKS = [
        { videoId: 'dQw4w9WgXcQ', title: 'Rick Astley - Never Gonna Give You Up', bpm: 113 },
        { videoId: 'fRh_vgS2dFE', title: 'Justin Bieber - Sorry (Dance)', bpm: 100 },
        { videoId: '9bZkp7q19f0', title: 'PSY - Gangnam Style', bpm: 132 },
        { videoId: 'OPf0YbXqDm0', title: 'Mark Ronson - Uptown Funk ft. Bruno Mars', bpm: 115 }
    ];

    class YouTubeEngine {
        constructor(options) {
            this.containerId = options.containerId || 'yt-player-mount';
            this.onReady = options.onReady || function () {};
            this.onStateChange = options.onStateChange || function () {};
            this.onError = options.onError || function () {};

            this.apiLoaded = false;
            this.apiLoadingPromise = null;
            this.player = null;
            this.currentVideoId = null;
            this.currentTitle = '';
            this.isMuted = false;
            this.tapTimes = [];
        }

        getQuickPicks() {
            return QUICK_YT_PICKS;
        }

        parseVideoId(input) {
            return parseYouTubeId(input);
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
                        reject(new Error('無法載入 YouTube 播放器腳本。'));
                    };
                    document.head.appendChild(tag);
                }
            });

            return this.apiLoadingPromise;
        }

        /**
         * 關鍵字搜尋 YouTube 音樂影片（依序嘗試公開免金鑰 API 端點）
         * 若瀏覽器環境遭 CORS 阻擋，回傳 { fallback: true, searchUrl } 讓 UI 優雅引導。
         */
        async searchVideos(query) {
            const q = String(query || '').trim();
            if (!q) return { items: [], fallback: false };

            const searchUrl = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q + ' dance music');

            // 嘗試免金鑰公開搜尋節點（逾時 4 秒快速回退）
            const endpoints = [
                `https://invidious.nerdvpn.de/api/v1/search?q=${encodeURIComponent(q)}&type=video`,
                `https://inv.nadeko.net/api/v1/search?q=${encodeURIComponent(q)}&type=video`,
                `https://vid.puffyan.us/api/v1/search?q=${encodeURIComponent(q)}&type=video`
            ];

            for (let i = 0; i < endpoints.length; i++) {
                try {
                    const controller = new AbortController();
                    const timer = setTimeout(() => controller.abort(), 3800);
                    const res = await fetch(endpoints[i], { signal: controller.signal });
                    clearTimeout(timer);
                    if (!res.ok) continue;
                    const data = await res.json();
                    if (!Array.isArray(data) || data.length === 0) continue;

                    const items = data
                        .filter((v) => v && v.videoId && v.lengthSeconds > 15 && v.lengthSeconds < 600)
                        .slice(0, 6)
                        .map((v) => ({
                            videoId: v.videoId,
                            title: v.title || 'YouTube 音樂',
                            author: v.author || '',
                            duration: v.lengthSeconds || 180,
                            thumb: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`
                        }));

                    if (items.length > 0) {
                        return { items, fallback: false, searchUrl };
                    }
                } catch (_) {
                    // 自動嘗試下一個節點
                }
            }

            // 同時在內建熱門快選中進行關鍵字比對
            const lowerQ = q.toLowerCase();
            const matchedQuick = QUICK_YT_PICKS
                .filter((p) => p.title.toLowerCase().includes(lowerQ))
                .map((p) => ({
                    videoId: p.videoId,
                    title: p.title,
                    author: '精選快選',
                    duration: 210,
                    bpm: p.bpm,
                    thumb: `https://i.ytimg.com/vi/${p.videoId}/mqdefault.jpg`
                }));

            return {
                items: matchedQuick,
                fallback: true,
                searchUrl
            };
        }

        /** 載入並準備播放指定 YouTube 影片 */
        async loadVideo(videoId, title) {
            const cleanId = parseYouTubeId(videoId);
            if (!cleanId) {
                throw new Error('找不到有效的 YouTube 影片 ID 或網址，請確認格式。');
            }

            await this.ensureApi();
            this.currentVideoId = cleanId;
            this.currentTitle = title || 'YouTube 舞曲';

            if (this.player && typeof this.player.loadVideoById === 'function') {
                this.player.loadVideoById(cleanId);
                this.player.pauseVideo();
                if (this.isMuted) this.player.mute();
                else this.player.unMute();
                return cleanId;
            }

            return new Promise((resolve) => {
                this.player = new global.YT.Player(this.containerId, {
                    height: '180',
                    width: '320',
                    videoId: cleanId,
                    playerVars: {
                        autoplay: 0,
                        controls: 1,
                        rel: 0,
                        modestbranding: 1,
                        playsinline: 1
                    },
                    events: {
                        onReady: () => {
                            if (this.isMuted) this.player.mute();
                            this.onReady(cleanId);
                            resolve(cleanId);
                        },
                        onStateChange: (e) => {
                            this.onStateChange(e.data);
                        },
                        onError: (e) => {
                            this.onError(e.data);
                        }
                    }
                });
            });
        }

        playFromStart() {
            if (!this.player) return;
            try {
                this.player.seekTo(0, true);
                this.player.playVideo();
            } catch (_) {
                // 忽略播放器未就緒例外
            }
        }

        play() {
            if (!this.player) return;
            try { this.player.playVideo(); } catch (_) {}
        }

        pause() {
            if (!this.player) return;
            try { this.player.pauseVideo(); } catch (_) {}
        }

        stop() {
            if (!this.player) return;
            try { this.player.stopVideo(); } catch (_) {}
        }

        setMuted(muted) {
            this.isMuted = Boolean(muted);
            if (!this.player) return;
            try {
                if (this.isMuted) this.player.mute();
                else this.player.unMute();
            } catch (_) {}
        }

        getCurrentTime() {
            if (!this.player || typeof this.player.getCurrentTime !== 'function') return 0;
            return Math.max(0, Number(this.player.getCurrentTime()) || 0);
        }

        getDuration() {
            if (!this.player || typeof this.player.getDuration !== 'function') return 0;
            return Math.max(0, Number(this.player.getDuration()) || 0);
        }

        /**
         * 跟拍測速（Tap Tempo）：跟著音樂鼓點連續點擊 2~6 下，
         * 自動計算最準確的平均 BPM（限制在 60 ~ 190 合理舞曲範圍）
         */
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
