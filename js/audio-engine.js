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

        /** 匯入自訂本機音檔並解碼 */
        async loadCustomAudioFile(file, customBpm) {
            const ctx = this.ensureContext();
            const arrayBuffer = await file.arrayBuffer();
            const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
            this.customAudioBuffer = audioBuffer;

            const safeBpm = Math.max(70, Math.min(180, Number(customBpm) || 124));
            const cleanName = file.name.replace(/\.[^/.]+$/, '');
            const duration = Math.min(Math.max(audioBuffer.duration, 20), 240);

            return {
                id: 'custom-audio',
                name: cleanName,
                subtitle: '本機匯入音檔 · 自訂節奏',
                bpm: safeBpm,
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

        /** 根據曲目設定產生具音樂性的「手舞足蹈」全身舞步譜面（含單招、雙手高舉與自由狂熱區段） */
        buildBeatmap(track) {
            const notes = [];
            const freestyleSections = [];
            const beatSec = 60 / track.bpm;
            const leadIn = 2.0; // 開場預留 2 秒讓 3D 教練預告動作並讓第一批音符落入
            const endMargin = 2.4;
            const rng = createSeededRandom(track.id + '-' + track.bpm);

            // 專為「手舞足蹈」編排的身體流暢連招（0:左手高舉 1:左滑步 2:右滑步 3:右手高舉）
            const danceCombos = [
                [0, 3, 0, 3], // 左右交替高舉揮手
                [0, 1, 2, 3], // 左上→左下→右下→右上大波浪
                [3, 2, 1, 0], // 右上→右下→左下→左上反波浪
                [1, 0, 3, 2], // 左右伸展畫大圓
                [0, 3, 1, 2], // 高舉接雙側滑步
                [2, 3, 1, 0]  // 交叉搖擺律動
            ];

            let currentTime = leadIn;
            let beatCount = 0;
            let lastLane = -1;
            let patternIdx = 0;
            let noteId = 1;
            let activeFreestyle = null;

            while (currentTime < track.duration - endMargin) {
                const bar = Math.floor(beatCount / 4);
                const beatInBar = beatCount % 4;
                const isChorus = (bar % 8 >= 4);
                // 每 8 小節的最後 2 小節（第 6、7 小節）觸發「全身手舞足蹈狂熱時刻」
                const isFreestyleBar = (bar >= 6 && (bar % 8 === 6 || bar % 8 === 7));

                if (isFreestyleBar) {
                    if (!activeFreestyle) {
                        activeFreestyle = {
                            start: currentTime,
                            end: Math.min(track.duration - endMargin, currentTime + beatSec * 8)
                        };
                        freestyleSections.push(activeFreestyle);
                    }
                    // 狂熱段每隔一拍生成四軌輪流狂歡音符，讓鍵盤/觸控與體感都超有爽感
                    const fLane = beatCount % 4;
                    notes.push({
                        id: noteId++,
                        lane: fLane,
                        time: currentTime,
                        moveType: 'freestyle',
                        isFreestyle: true,
                        hit: false,
                        missed: false
                    });
                    beatCount++;
                    currentTime = leadIn + beatCount * beatSec;
                    continue;
                } else {
                    activeFreestyle = null;
                }

                const activeDensity = isChorus ? Math.min(0.98, track.density + 0.14) : track.density;

                // 副歌每小節第 1 拍有高機率安排「雙手舉高狂歡跳！」(0 左上 + 3 右上同時)
                if (isChorus && beatInBar === 0 && (bar % 2 === 0 || rng() < 0.45)) {
                    notes.push({
                        id: noteId++,
                        lane: 0,
                        time: currentTime,
                        moveType: 'handsUp',
                        isHandsUp: true,
                        hit: false,
                        missed: false
                    });
                    notes.push({
                        id: noteId++,
                        lane: 3,
                        time: currentTime,
                        moveType: 'handsUp',
                        isHandsUp: true,
                        hit: false,
                        missed: false
                    });
                    lastLane = 3;
                } else if (rng() < activeDensity || beatInBar === 0) {
                    const pat = danceCombos[patternIdx % danceCombos.length];
                    let lane = pat[beatInBar];
                    if (rng() < 0.25) {
                        lane = Math.floor(rng() * 4);
                    }
                    if (lane === lastLane && rng() < 0.65) {
                        lane = (lane + 1 + Math.floor(rng() * 3)) % 4;
                    }

                    const moveNames = ['leftHigh', 'leftLow', 'rightLow', 'rightHigh'];
                    notes.push({
                        id: noteId++,
                        lane: lane,
                        time: currentTime,
                        moveType: moveNames[lane],
                        hit: false,
                        missed: false
                    });
                    lastLane = lane;
                }

                // 進階與專家曲目穿插八分音符輕快換手
                if (track.subdivision >= 2 && (isChorus ? rng() < 0.34 : rng() < 0.16)) {
                    const offBeatTime = currentTime + beatSec * 0.5;
                    if (offBeatTime < track.duration - endMargin) {
                        const nextLane = (lastLane + (rng() < 0.5 ? 1 : 3)) % 4;
                        const moveNames = ['leftHigh', 'leftLow', 'rightLow', 'rightHigh'];
                        notes.push({
                            id: noteId++,
                            lane: nextLane,
                            time: offBeatTime,
                            moveType: moveNames[nextLane],
                            hit: false,
                            missed: false
                        });
                        lastLane = nextLane;
                    }
                }

                beatCount++;
                if (beatInBar === 3) {
                    patternIdx++;
                }
                currentTime = leadIn + beatCount * beatSec;
            }

            notes.freestyleSections = freestyleSections;
            return notes;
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

        /** 取得即時頻譜資料陣列（0~255）供舞台視覺化 */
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
    }

    global.MotionDanceAudio = AudioEngine;
})(window);
