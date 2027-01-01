/**
 * Motion Dance Machine — Web Audio API 電子舞曲合成與節奏引擎
 * 負責內建原創動感舞曲即時合成、自訂本機音檔解碼、精準時鐘追蹤、
 * 即時頻譜分析以及判定/倒數音效。
 */
(function (global) {
    'use strict';

    /** MIDI 音高轉頻率 (Hz) */
    function midiToFreq(midi) {
        return 440 * Math.pow(2, (midi - 69) / 12);
    }

    /** 內建四首原創電子舞曲設定與音樂編排 */
    const BUILTIN_TRACKS = [
        {
            id: 'neon-pulse',
            name: 'Neon Pulse',
            subtitle: '復古合成波 · 輕快入門',
            bpm: 110,
            duration: 52,
            difficulty: 'easy',
            difficultyLabel: '簡單',
            icon: 'fa-bolt',
            rootMidi: 57, // A minor
            bassPattern: [45, 45, 48, 48, 41, 41, 43, 43],
            leadPattern: [69, null, 72, 74, 76, null, 72, 74, 69, null, 67, 69, 72, 74, 76, null],
            density: 0.65,
            allowDoubles: false,
            subdivision: 1 // 以四分音符為主
        },
        {
            id: 'cyber-groove',
            name: 'Cyber Groove',
            subtitle: '電音節拍 · 動感律動',
            bpm: 126,
            duration: 56,
            difficulty: 'normal',
            difficultyLabel: '普通',
            icon: 'fa-fire',
            rootMidi: 60, // C minor
            bassPattern: [36, 36, 39, 43, 41, 41, 43, 46],
            leadPattern: [72, 75, 79, null, 77, 75, 74, 72, 75, null, 79, 82, 79, 77, 75, 74],
            density: 0.78,
            allowDoubles: true,
            subdivision: 2 // 含八分音符變化
        },
        {
            id: 'liyu-chill-beat',
            name: 'Liyu Chill Beat',
            subtitle: '霓虹放克 · 鯉魚秋老虎特調',
            bpm: 134,
            duration: 58,
            difficulty: 'hard',
            difficultyLabel: '進階',
            icon: 'fa-crown',
            rootMidi: 62, // D minor
            bassPattern: [38, 41, 45, 43, 34, 38, 40, 45],
            leadPattern: [74, 77, 81, 79, 77, 74, 72, 74, 77, 81, 84, 81, 79, 77, 76, 74],
            density: 0.86,
            allowDoubles: true,
            subdivision: 2
        },
        {
            id: 'hyper-overdrive',
            name: 'Hyper Overdrive',
            subtitle: '極速硬核 · 燃脂挑戰',
            bpm: 146,
            duration: 60,
            difficulty: 'expert',
            difficultyLabel: '專家',
            icon: 'fa-rocket',
            rootMidi: 64, // E minor
            bassPattern: [40, 40, 43, 47, 45, 43, 42, 47],
            leadPattern: [76, 79, 83, 81, 79, 76, 83, 81, 79, 78, 79, 83, 86, 83, 81, 79],
            density: 0.94,
            allowDoubles: true,
            subdivision: 2
        }
    ];

    /** 固定種子偽隨機產生器，確保每首歌譜面一致且具設計感 */
    function createSeededRandom(seedText) {
        let seed = 2166136261;
        for (let i = 0; i < seedText.length; i++) {
            seed ^= seedText.charCodeAt(i);
            seed = Math.imul(seed, 16777619);
        }
        return function () {
            seed += 0x6D2B79F5;
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
            t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    class AudioEngine {
        constructor() {
            this.ctx = null;
            this.masterGain = null;
            this.analyser = null;
            this.freqData = null;

            this.muted = false;
            this.isPlaying = false;
            this.isPaused = false;

            this.currentTrack = BUILTIN_TRACKS[0];
            this.customAudioBuffer = null;
            this.customSource = null;

            this.songStartCtxTime = 0;
            this.pausedOffset = 0;
            this.schedulerTimer = null;
            this.nextStepIndex = 0;
            this.nextStepCtxTime = 0;

            this.noiseBuffer = null;
        }

        /** 取得所有內建曲目 */
        getBuiltinTracks() {
            return BUILTIN_TRACKS;
        }

        /** 確保 AudioContext 在使用者互動後初始化並解除暫停 */
        ensureContext() {
            if (!this.ctx) {
                const AudioCtx = window.AudioContext || window.webkitAudioContext;
                this.ctx = new AudioCtx();

                this.masterGain = this.ctx.createGain();
                this.masterGain.gain.value = this.muted ? 0 : 0.72;

                this.analyser = this.ctx.createAnalyser();
                this.analyser.fftSize = 128;
                this.analyser.smoothingTimeConstant = 0.78;
                this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

                this.masterGain.connect(this.analyser);
                this.analyser.connect(this.ctx.destination);

                // 建立共用白噪音緩衝供 Snare 與 Hi-Hat 使用
                const bufferSize = this.ctx.sampleRate * 0.5;
                this.noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
                const output = this.noiseBuffer.getChannelData(0);
                for (let i = 0; i < bufferSize; i++) {
                    output[i] = Math.random() * 2 - 1;
                }
            }
            if (this.ctx.state === 'suspended') {
                this.ctx.resume();
            }
            return this.ctx;
        }

        /** 切換靜音 */
        setMuted(muted) {
            this.muted = Boolean(muted);
            if (this.masterGain && this.ctx) {
                this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.72, this.ctx.currentTime, 0.02);
            }
        }

        /** 離線波形能量分析：自動偵測本機音檔真實 BPM（範圍 70 ~ 175） */
        detectAudioBpm(audioBuffer) {
            try {
                const raw = audioBuffer.getChannelData(0);
                const sampleRate = audioBuffer.sampleRate;
                // 取歌曲前段至中段最多 30 秒進行能量包絡線分析
                const startSample = Math.min(raw.length, Math.floor(sampleRate * 5));
                const maxSamples = Math.min(raw.length - startSample, Math.floor(sampleRate * 30));
                if (maxSamples < sampleRate * 4) return null;

                const windowSize = Math.floor(sampleRate * 0.05); // 50ms 窗格
                const energies = [];
                for (let i = startSample; i < startSample + maxSamples - windowSize; i += windowSize) {
                    let sum = 0;
                    for (let j = 0; j < windowSize; j += 4) {
                        const v = raw[i + j];
                        sum += v * v;
                    }
                    energies.push(Math.sqrt(sum / (windowSize / 4)));
                }

                // 找出能量峰值位置
                let mean = 0;
                for (let i = 0; i < energies.length; i++) mean += energies[i];
                mean /= energies.length;
                const threshold = mean * 1.32;

                const peaks = [];
                for (let i = 1; i < energies.length - 1; i++) {
                    if (energies[i] > threshold && energies[i] >= energies[i - 1] && energies[i] >= energies[i + 1]) {
                        if (peaks.length === 0 || i - peaks[peaks.length - 1] >= 6) {
                            peaks.push(i);
                        }
                    }
                }
                if (peaks.length < 4) return null;

                // 統計最常見的峰值間隔並換算為 BPM
                const counts = {};
                for (let i = 1; i < peaks.length; i++) {
                    const diffSec = (peaks[i] - peaks[i - 1]) * 0.05;
                    let bpm = Math.round(60 / diffSec);
                    while (bpm < 78) bpm *= 2;
                    while (bpm > 172) bpm = Math.round(bpm / 2);
                    const bucket = Math.round(bpm / 2) * 2;
                    counts[bucket] = (counts[bucket] || 0) + 1;
                }

                let bestBpm = 124;
                let bestCount = 0;
                Object.keys(counts).forEach((k) => {
                    if (counts[k] > bestCount) {
                        bestCount = counts[k];
                        bestBpm = Number(k);
                    }
                });
                return Math.max(70, Math.min(175, bestBpm));
            } catch (_) {
                return null;
            }
        }

        /** 匯入自訂本機音檔並解碼（自動偵測真實 BPM） */
        async loadCustomAudioFile(file, customBpm) {
            const ctx = this.ensureContext();
            const arrayBuffer = await file.arrayBuffer();
            const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
            this.customAudioBuffer = audioBuffer;

            const autoBpm = this.detectAudioBpm(audioBuffer);
            const safeBpm = autoBpm || Math.max(70, Math.min(180, Number(customBpm) || 124));
            const cleanName = file.name.replace(/\.[^/.]+$/, '');
            // 完整依照本機音檔真實長度調整遊戲長度（最長支援 10 分鐘 / 600 秒，避免過長串燒塞爆記憶體）
            const duration = Math.min(Math.max(audioBuffer.duration, 15), 600);

            return {
                id: 'custom-audio',
                name: cleanName,
                subtitle: autoBpm ? `本機音檔 · 自動偵測 ${autoBpm} BPM` : '本機匯入音檔 · 自訂節奏',
                bpm: safeBpm,
                autoDetectedBpm: Boolean(autoBpm),
                duration: duration,
                difficulty: 'normal',
                difficultyLabel: '自訂',
                icon: 'fa-file-audio',
                isCustom: true,
                density: 0.76,
                allowDoubles: true,
                subdivision: 2
            };
        }

        /** 空間打地鼠式「靶點位置」字典（直接對應畫面比例座標，哪裡亮手腳就放哪裡） */
        getSpatialPads() {
            return {
                topLeft:      { id: 'topLeft',      x: 0.20, y: 0.22, label: '左上', icon: 'fa-hand-sparkles',        color: '#ff2e93', moveType: 'leftHigh',   radius: 0.115 },
                topCenter:    { id: 'topCenter',    x: 0.50, y: 0.20, label: '頭頂', icon: 'fa-hands-clapping',       color: '#d946ef', moveType: 'handsUp',    radius: 0.125 },
                topRight:     { id: 'topRight',     x: 0.80, y: 0.22, label: '右上', icon: 'fa-hand-sparkles',        color: '#ffbe0b', moveType: 'rightHigh',  radius: 0.115 },
                midLeft:      { id: 'midLeft',      x: 0.16, y: 0.50, label: '左側', icon: 'fa-hand-point-left',      color: '#38bdf8', moveType: 'midLeft',    radius: 0.115 },
                midRight:     { id: 'midRight',     x: 0.84, y: 0.50, label: '右側', icon: 'fa-hand-point-right',     color: '#fb923c', moveType: 'midRight',   radius: 0.115 },
                bottomLeft:   { id: 'bottomLeft',   x: 0.22, y: 0.77, label: '左下', icon: 'fa-shoe-prints',          color: '#00f0ff', moveType: 'leftLow',    radius: 0.115 },
                bottomCenter: { id: 'bottomCenter', x: 0.50, y: 0.78, label: '蹲低', icon: 'fa-arrows-down-to-line',  color: '#2dd4bf', moveType: 'crouch',     radius: 0.118 },
                bottomRight:  { id: 'bottomRight',  x: 0.78, y: 0.77, label: '右下', icon: 'fa-shoe-prints',          color: '#39ff14', moveType: 'rightLow',   radius: 0.115 }
            };
        }

        /** 根據曲目設定產生「打地鼠式」直觀空間靶點譜面（哪裡出現就手腳放哪裡） */
        buildBeatmap(track) {
            const pads = this.getSpatialPads();
            const padKeys = Object.keys(pads);
            const targets = [];
            const freestyleSections = [];
            const beatSec = 60 / track.bpm;
            const leadIn = 2.0; // 開場預留 2 秒讓 3D 教練預告並讓第一個靶點開始縮圈
            const endMargin = 2.2;
            const rng = createSeededRandom(track.id + '-whack-' + track.bpm);

            // 編排直觀有律動感的空間打地鼠連招（讓玩家自然左右伸展、高舉、低掃、蹲跳）
            const dancePatterns = [
                ['topLeft', 'topRight', 'topLeft', 'topRight'],         // 左右輪流摸高
                ['midLeft', 'topCenter', 'midRight', 'bottomCenter'],   // 十字大伸展
                ['topLeft', 'bottomLeft', 'bottomRight', 'topRight'],   // 繞場大畫圓
                ['topRight', 'midRight', 'bottomRight', 'bottomCenter'],// 右側波浪下掃
                ['topLeft', 'midLeft', 'bottomLeft', 'bottomCenter'],   // 左側波浪下掃
                ['midLeft', 'midRight', 'topLeft', 'topRight'],         // 橫向接高舉
                ['bottomLeft', 'topRight', 'bottomRight', 'topLeft']    // 對角線全身扭轉
            ];

            let currentTime = leadIn;
            let beatCount = 0;
            let lastPadKey = '';
            let patternIdx = 0;
            let targetId = 1;
            let activeFreestyle = null;

            // 依難度調整靶點停留間隔（每幾拍出一個，避免剛開始太手忙腳亂）
            const beatStep = track.difficulty === 'easy' ? 1.5 : (track.difficulty === 'expert' ? 0.75 : 1);

            while (currentTime < track.duration - endMargin) {
                const bar = Math.floor(beatCount / 4);
                const beatInBar = Math.floor(beatCount) % 4;
                const isChorus = (bar % 8 >= 4);
                const isFreestyleBar = (bar >= 6 && (bar % 8 === 6 || bar % 8 === 7));

                if (isFreestyleBar) {
                    if (!activeFreestyle) {
                        activeFreestyle = {
                            start: currentTime,
                            end: Math.min(track.duration - endMargin, currentTime + beatSec * 8)
                        };
                        freestyleSections.push(activeFreestyle);
                    }
                    // 狂熱時刻快速冒出隨機空間靶點，玩家手舞足蹈狂拍！
                    let fKey = padKeys[Math.floor(rng() * padKeys.length)];
                    if (fKey === lastPadKey) {
                        fKey = padKeys[(padKeys.indexOf(fKey) + 3) % padKeys.length];
                    }
                    const pad = pads[fKey];
                    targets.push({
                        id: targetId++,
                        padId: pad.id,
                        x: pad.x,
                        y: pad.y,
                        radius: pad.radius * 1.12,
                        label: '狂熱',
                        icon: 'fa-fire-flame-curved',
                        color: pad.color,
                        moveType: 'freestyle',
                        time: currentTime,
                        isFreestyle: true,
                        hit: false,
                        missed: false
                    });
                    lastPadKey = fKey;
                    beatCount += 1;
                    currentTime = leadIn + beatCount * beatSec;
                    continue;
                } else {
                    activeFreestyle = null;
                }

                // 副歌重拍安排雙手同時拍擊左上 + 右上（或是正上方大靶點）
                if (isChorus && beatInBar === 0 && (bar % 2 === 0 || rng() < 0.45)) {
                    if (rng() < 0.5) {
                        const pTop = pads.topCenter;
                        targets.push({
                            id: targetId++,
                            padId: pTop.id,
                            x: pTop.x,
                            y: pTop.y,
                            radius: 0.145,
                            label: '舉雙手!',
                            icon: 'fa-hands-clapping',
                            color: '#d946ef',
                            moveType: 'handsUp',
                            time: currentTime,
                            isHandsUp: true,
                            hit: false,
                            missed: false
                        });
                        lastPadKey = 'topCenter';
                    } else {
                        ['topLeft', 'topRight'].forEach((k) => {
                            const p = pads[k];
                            targets.push({
                                id: targetId++,
                                padId: p.id,
                                x: p.x,
                                y: p.y,
                                radius: p.radius,
                                label: k === 'topLeft' ? '左手!' : '右手!',
                                icon: 'fa-hands-clapping',
                                color: p.color,
                                moveType: 'handsUp',
                                time: currentTime,
                                isHandsUp: true,
                                hit: false,
                                missed: false
                            });
                        });
                        lastPadKey = 'topRight';
                    }
                } else {
                    const pat = dancePatterns[patternIdx % dancePatterns.length];
                    let padKey = pat[beatInBar % pat.length];
                    if (padKey === lastPadKey) {
                        padKey = padKeys[(padKeys.indexOf(padKey) + 2) % padKeys.length];
                    }
                    const pad = pads[padKey];
                    targets.push({
                        id: targetId++,
                        padId: pad.id,
                        x: pad.x,
                        y: pad.y,
                        radius: pad.radius,
                        label: pad.label,
                        icon: pad.icon,
                        color: pad.color,
                        moveType: pad.moveType,
                        time: currentTime,
                        hit: false,
                        missed: false
                    });
                    lastPadKey = padKey;
                }

                beatCount += beatStep;
                if (Math.floor(beatCount) % 4 === 0) {
                    patternIdx++;
                }
                currentTime = leadIn + beatCount * beatSec;
            }

            targets.freestyleSections = freestyleSections;
            return targets;
        }

        /** 開始播放曲目 */
        startTrack(track) {
            this.stop();
            const ctx = this.ensureContext();
            this.currentTrack = track;
            this.isPlaying = true;
            this.isPaused = false;
            this.pausedOffset = 0;
            this.songStartCtxTime = ctx.currentTime + 0.05;

            if (track.isCustom && this.customAudioBuffer) {
                this._startCustomSource(0);
            } else {
                this.nextStepIndex = 0;
                this.nextStepCtxTime = this.songStartCtxTime;
                this._startSynthScheduler();
            }
        }

        /** 暫停播放 */
        pause() {
            if (!this.isPlaying || this.isPaused || !this.ctx) return;
            this.pausedOffset = this.getSongTime();
            this.isPaused = true;

            if (this.schedulerTimer) {
                clearInterval(this.schedulerTimer);
                this.schedulerTimer = null;
            }
            if (this.customSource) {
                try {
                    this.customSource.stop();
                } catch (_) {
                    // 忽略已停止錯誤
                }
                this.customSource = null;
            }
        }

        /** 恢復播放 */
        resume() {
            if (!this.isPlaying || !this.isPaused) return;
            const ctx = this.ensureContext();
            this.isPaused = false;
            this.songStartCtxTime = ctx.currentTime - this.pausedOffset;

            if (this.currentTrack.isCustom && this.customAudioBuffer) {
                this._startCustomSource(this.pausedOffset);
            } else {
                const sixteenthSec = (60 / this.currentTrack.bpm) / 4;
                this.nextStepIndex = Math.ceil(this.pausedOffset / sixteenthSec);
                this.nextStepCtxTime = this.songStartCtxTime + this.nextStepIndex * sixteenthSec;
                this._startSynthScheduler();
            }
        }

        /** 完全停止播放 */
        stop() {
            this.isPlaying = false;
            this.isPaused = false;
            this.pausedOffset = 0;

            if (this.schedulerTimer) {
                clearInterval(this.schedulerTimer);
                this.schedulerTimer = null;
            }
            if (this.customSource) {
                try {
                    this.customSource.stop();
                } catch (_) {
                    // 忽略停止例外
                }
                this.customSource = null;
            }
        }

        /** 取得目前曲目播放經過秒數 */
        getSongTime() {
            if (!this.ctx || !this.isPlaying) return 0;
            if (this.isPaused) return this.pausedOffset;
            return Math.max(0, this.ctx.currentTime - this.songStartCtxTime);
        }

        /** 取得即時頻譜資料陣列（0~255）供舞臺視覺化 */
        getFrequencyData() {
            if (!this.analyser || !this.freqData) return null;
            this.analyser.getByteFrequencyData(this.freqData);
            return this.freqData;
        }

        /** 啟動自訂音檔播放 */
        _startCustomSource(offsetSeconds) {
            const ctx = this.ctx;
            const src = ctx.createBufferSource();
            src.buffer = this.customAudioBuffer;
            src.connect(this.masterGain);
            const startAt = Math.max(ctx.currentTime, this.songStartCtxTime + offsetSeconds);
            src.start(startAt, offsetSeconds);
            this.customSource = src;
        }

        /** 啟動 Web Audio 十六分音符前瞻排程器 */
        _startSynthScheduler() {
            const track = this.currentTrack;
            const sixteenthSec = (60 / track.bpm) / 4;
            const lookahead = 0.14;

            const scheduleTick = () => {
                if (!this.isPlaying || this.isPaused || !this.ctx) return;

                while (this.nextStepCtxTime < this.ctx.currentTime + lookahead) {
                    const songTime = this.nextStepCtxTime - this.songStartCtxTime;
                    if (songTime >= track.duration) {
                        clearInterval(this.schedulerTimer);
                        this.schedulerTimer = null;
                        return;
                    }
                    this._scheduleSynthStep(this.nextStepIndex, this.nextStepCtxTime, track, sixteenthSec);
                    this.nextStepIndex++;
                    this.nextStepCtxTime += sixteenthSec;
                }
            };

            scheduleTick();
            this.schedulerTimer = setInterval(scheduleTick, 25);
        }

        /** 合成單一十六分音符步驟的鼓點、貝斯與主旋律 */
        _scheduleSynthStep(stepIndex, time, track, sixteenthSec) {
            const stepInBar = stepIndex % 16;
            const barIndex = Math.floor(stepIndex / 16);
            const isChorus = (barIndex % 8 >= 4);
            const isIntro = barIndex < 1;

            // 1. 四四拍底鼓 Kick（每拍正拍 0, 4, 8, 12）
            if (stepInBar % 4 === 0) {
                this._playKick(time, isChorus ? 0.85 : 0.72);
            }

            // 2. 小鼓 Snare / Clap（第 2、4 拍：4, 12）
            if (!isIntro && (stepInBar === 4 || stepInBar === 12)) {
                this._playSnare(time, isChorus ? 0.42 : 0.32);
            }

            // 3. 踩鈸 Hi-Hat（反拍與副歌密集十六分）
            if (stepInBar % 4 === 2) {
                this._playHiHat(time, 0.2, 0.09);
            } else if (isChorus && stepInBar % 2 === 1) {
                this._playHiHat(time, 0.1, 0.045);
            }

            // 4. 脈動合成貝斯 Bassline（每半拍驅動感）
            if (stepInBar % 2 === 0) {
                const bassIdx = (barIndex * 2 + Math.floor(stepInBar / 8)) % track.bassPattern.length;
                const bassMidi = track.bassPattern[bassIdx];
                const accent = (stepInBar % 4 === 2) ? 0.34 : 0.24;
                this._playBass(time, midiToFreq(bassMidi), sixteenthSec * 1.75, accent);
            }

            // 5. 抓耳主旋律 Synth Lead（第 2 小節起進入，副歌加高八度疊音）
            if (!isIntro) {
                const leadMidi = track.leadPattern[stepInBar % track.leadPattern.length];
                if (leadMidi !== null) {
                    const transpose = (barIndex % 4 === 3) ? 2 : 0;
                    const playPitch = leadMidi + transpose;
                    this._playLead(time, midiToFreq(playPitch), sixteenthSec * 1.65, isChorus ? 0.2 : 0.14);

                    if (isChorus && stepInBar % 4 === 0) {
                        this._playPadChord(time, midiToFreq(playPitch - 12), sixteenthSec * 3.8, 0.08);
                    }
                }
            }
        }

        _playKick(time, gainVal) {
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(145, time);
            osc.frequency.exponentialRampToValueAtTime(42, time + 0.12);

            gain.gain.setValueAtTime(gainVal, time);
            gain.gain.exponentialRampToValueAtTime(0.001, time + 0.22);

            osc.connect(gain);
            gain.connect(this.masterGain);
            osc.start(time);
            osc.stop(time + 0.24);
        }

        _playSnare(time, gainVal) {
            // 白噪音敲擊層
            const noise = this.ctx.createBufferSource();
            noise.buffer = this.noiseBuffer;

            const filter = this.ctx.createBiquadFilter();
            filter.type = 'bandpass';
            filter.frequency.setValueAtTime(1850, time);
            filter.Q.value = 0.9;

            const noiseGain = this.ctx.createGain();
            noiseGain.gain.setValueAtTime(gainVal, time);
            noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

            noise.connect(filter);
            filter.connect(noiseGain);
            noiseGain.connect(this.masterGain);
            noise.start(time);
            noise.stop(time + 0.17);

            // 鼓身共鳴層
            const osc = this.ctx.createOscillator();
            const oscGain = this.ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(210, time);
            osc.frequency.exponentialRampToValueAtTime(95, time + 0.08);
            oscGain.gain.setValueAtTime(gainVal * 0.65, time);
            oscGain.gain.exponentialRampToValueAtTime(0.001, time + 0.1);

            osc.connect(oscGain);
            oscGain.connect(this.masterGain);
            osc.start(time);
            osc.stop(time + 0.11);
        }

        _playHiHat(time, gainVal, decay) {
            const noise = this.ctx.createBufferSource();
            noise.buffer = this.noiseBuffer;

            const hp = this.ctx.createBiquadFilter();
            hp.type = 'highpass';
            hp.frequency.setValueAtTime(7200, time);

            const gain = this.ctx.createGain();
            gain.gain.setValueAtTime(gainVal, time);
            gain.gain.exponentialRampToValueAtTime(0.001, time + decay);

            noise.connect(hp);
            hp.connect(gain);
            gain.connect(this.masterGain);
            noise.start(time);
            noise.stop(time + decay + 0.02);
        }

        _playBass(time, freq, duration, gainVal) {
            const osc = this.ctx.createOscillator();
            const filter = this.ctx.createBiquadFilter();
            const gain = this.ctx.createGain();

            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(freq, time);

            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(720, time);
            filter.frequency.exponentialRampToValueAtTime(190, time + duration);

            gain.gain.setValueAtTime(gainVal, time);
            gain.gain.exponentialRampToValueAtTime(0.001, time + duration);

            osc.connect(filter);
            filter.connect(gain);
            gain.connect(this.masterGain);
            osc.start(time);
            osc.stop(time + duration + 0.02);
        }

        _playLead(time, freq, duration, gainVal) {
            const osc = this.ctx.createOscillator();
            const filter = this.ctx.createBiquadFilter();
            const gain = this.ctx.createGain();

            osc.type = 'square';
            osc.frequency.setValueAtTime(freq, time);

            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(2800, time);
            filter.frequency.exponentialRampToValueAtTime(950, time + duration);

            gain.gain.setValueAtTime(0.001, time);
            gain.gain.linearRampToValueAtTime(gainVal, time + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.001, time + duration);

            osc.connect(filter);
            filter.connect(gain);
            gain.connect(this.masterGain);
            osc.start(time);
            osc.stop(time + duration + 0.02);
        }

        _playPadChord(time, freq, duration, gainVal) {
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(freq, time);

            gain.gain.setValueAtTime(0.001, time);
            gain.gain.linearRampToValueAtTime(gainVal, time + 0.08);
            gain.gain.exponentialRampToValueAtTime(0.001, time + duration);

            osc.connect(gain);
            gain.connect(this.masterGain);
            osc.start(time);
            osc.stop(time + duration + 0.03);
        }

        /** 擊中回饋音效 */
        playHitSound(judgment) {
            if (this.muted) return;
            const ctx = this.ensureContext();
            const now = ctx.currentTime;

            const osc = ctx.createOscillator();
            const gain = ctx.createGain();

            if (judgment === 'PERFECT') {
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(880, now);
                osc.frequency.exponentialRampToValueAtTime(1320, now + 0.07);
                gain.gain.setValueAtTime(0.24, now);
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
            } else if (judgment === 'GREAT') {
                osc.type = 'sine';
                osc.frequency.setValueAtTime(660, now);
                osc.frequency.exponentialRampToValueAtTime(880, now + 0.06);
                gain.gain.setValueAtTime(0.18, now);
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
            } else if (judgment === 'GOOD') {
                osc.type = 'sine';
                osc.frequency.setValueAtTime(520, now);
                gain.gain.setValueAtTime(0.14, now);
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
            } else {
                // MISS 輕微低音提示
                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(140, now);
                osc.frequency.linearRampToValueAtTime(95, now + 0.1);
                gain.gain.setValueAtTime(0.1, now);
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
            }

            osc.connect(gain);
            gain.connect(this.masterGain);
            osc.start(now);
            osc.stop(now + 0.13);
        }

        /** 倒數 3-2-1-GO 提示音 */
        playCountdownTick(isGo) {
            if (this.muted) return;
            const ctx = this.ensureContext();
            const now = ctx.currentTime;

            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = isGo ? 'triangle' : 'sine';
            osc.frequency.setValueAtTime(isGo ? 1046.5 : 523.25, now);
            if (isGo) {
                osc.frequency.exponentialRampToValueAtTime(1318.5, now + 0.15);
            }
            gain.gain.setValueAtTime(0.24, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.28 : 0.15));

            osc.connect(gain);
            gain.connect(this.masterGain);
            osc.start(now);
            osc.stop(now + 0.3);
        }

        /** 結算完成歡呼和弦 */
        playFinishFanfare() {
            if (this.muted) return;
            const ctx = this.ensureContext();
            const now = ctx.currentTime;
            const notes = [523.25, 659.25, 783.99, 1046.5];

            notes.forEach((freq, idx) => {
                const start = now + idx * 0.09;
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(freq, start);
                gain.gain.setValueAtTime(0.2, start);
                gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);
                osc.connect(gain);
                gain.connect(this.masterGain);
                osc.start(start);
                osc.stop(start + 0.48);
            });
        }

        /** 相機快門咔嚓音效 */
        playShutterSound() {
            if (this.muted) return;
            const ctx = this.ensureContext();
            const now = ctx.currentTime;

            // 快門機械高頻脆響
            if (this.noiseBuffer) {
                const noise = ctx.createBufferSource();
                noise.buffer = this.noiseBuffer;
                const filter = ctx.createBiquadFilter();
                filter.type = 'bandpass';
                filter.frequency.setValueAtTime(3200, now);
                filter.Q.value = 1.2;

                const gain = ctx.createGain();
                gain.gain.setValueAtTime(0.32, now);
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

                noise.connect(filter);
                filter.connect(gain);
                gain.connect(this.masterGain);
                noise.start(now);
                noise.stop(now + 0.095);
            }
            // 清脆閃光提示音
            const osc = ctx.createOscillator();
            const oscGain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(1180, now);
            osc.frequency.exponentialRampToValueAtTime(520, now + 0.06);
            oscGain.gain.setValueAtTime(0.14, now);
            oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
            osc.connect(oscGain);
            oscGain.connect(this.masterGain);
            osc.start(now);
            osc.stop(now + 0.08);
        }
    }

    global.MotionDanceAudio = AudioEngine;
})(window);
