/**
 * Motion Dance Machine — 打地鼠式直觀體感跳舞機主控制引擎
 * 哪裡亮起霓虹圓圈，手腳或身體就直接放過去揮動拍擊！
 * 完全無須記憶鍵盤按鍵，並與 Three.js 3D 小人舞蹈教練 100% 鏡像同步領舞。
 */
(function () {
    'use strict';

    const BEST_SCORE_STORAGE_KEY = 'motion_dance_machine_best_scores_v2';

    // 9 方位教學招式對應預覽靶點位置（讓點選 3D 教練時，右側舞臺同步亮起直觀目標圓圈）
    const MOVE_PREVIEW_PADS = {
        leftHigh:  ['topLeft'],
        handsUp:   ['topCenter'],
        rightHigh: ['topRight'],
        midLeft:   ['midLeft'],
        midRight:  ['midRight'],
        leftLow:   ['bottomLeft'],
        crouch:    ['bottomCenter'],
        rightLow:  ['bottomRight'],
        freestyle: ['topLeft', 'topRight', 'bottomLeft', 'bottomRight']
    };

    class MotionDanceGame {
        constructor() {
            this.audio = new window.MotionDanceAudio();
            this.spatialPads = this.audio.getSpatialPads();
            this.tracks = this.audio.getBuiltinTracks().slice();
            this.selectedTrackIndex = 0;
            this.currentTrack = this.tracks[0];

            // 遊戲運行狀態：'idle' | 'countdown' | 'playing' | 'paused' | 'finished'
            this.state = 'idle';
            this.speedMultiplier = 1.0; // 反應時間寬容倍率（越大節奏越緊湊，越小越寬鬆）
            this.showHeatOverlay = true;

            this.targets = [];
            this.freestyleSections = [];
            this.isInFreestyle = false;
            this.activeTargetElements = new Map();
            this.previewElements = [];

            this.score = 0;
            this.combo = 0;
            this.maxCombo = 0;
            this.groove = 50;
            this.bodyActivityPct = 0;
            this.stats = { perfect: 0, great: 0, good: 0, miss: 0 };
            this.bestScores = this._loadBestScores();

            // 教學狀態
            this.selectedTutorialMove = null;
            this.lastLeadMoveId = 'idle';
            this.coachFeedbackTimer = null;

            // 特效與計時器
            this.particles = [];
            this.countdownTimers = [];
            this.judgeAnimTimer = null;

            this._cacheDom();
            this.mascot = new window.MotionDanceMascot(this.dom.mascotWidget);

            // 初始化 3D 霓虹小人舞蹈教練
            this.coach = new window.MotionDanceCoach3D({
                container: this.dom.coachViewport,
                onMoveChange: (move) => this._renderCoachCue(move)
            });

            // 初始化打地鼠式任意圓區體感偵測引擎
            this.detector = new window.MotionDanceDetector({
                video: this.dom.cameraVideo,
                onBodyGroove: (energy) => this._handleBodyGroove(energy),
                onEnergyUpdate: (bodyEnergy) => this._updateBodyActivity(bodyEnergy)
            });

            // 初始化舞臺合成拍照與錄影模組
            this.mediaStudio = new window.MotionDanceMediaStudio({
                stageEl: this.dom.stage,
                cameraCanvas: this.dom.cameraCanvas,
                fxCanvas: this.dom.fxCanvas,
                getHudState: () => ({
                    score: this.score,
                    combo: this.combo,
                    songName: this.currentTrack ? this.currentTrack.name : ''
                }),
                getTargetsSnapshot: () => this._getTargetsSnapshot(),
                onMediaAdded: (item, allItems) => {
                    this._updateGalleryBadge(allItems.length);
                    this._renderGallery();
                    if (item.type === 'video') {
                        this._showToast('影片已錄好！已存進「精彩相簿」', 'fa-film');
                    }
                },
                onRecordStateChange: (isRec, durText) => this._updateRecordingUI(isRec, durText)
            });
            this.toastTimer = null;

            // 初始化 YouTube 搜尋與官方 IFrame 播放器
            this.ytEngine = new window.MotionDanceYouTube({
                containerId: 'yt-player-mount',
                onReady: () => {
                    this._syncYouTubeRealDuration();
                },
                onStateChange: (ytState) => {
                    this._syncMusicPlayBtn(ytState === 1);
                    if (ytState === 1 && this.currentTrack && this.currentTrack.isYouTube) {
                        this._syncYouTubeRealDuration();
                    }
                    // YT 影片自然播畢 (state === 0) 時結束結算
                    if (ytState === 0 && this.state === 'playing' && this.currentTrack.isYouTube) {
                        this._finishGame();
                    }
                },
                onError: (code, msg) => {
                    this.dom.ytStatusTag.textContent = '無法播放';
                    this._showToast(msg || '此 YouTube 影片無法內嵌播放，請換另一首試試！', 'fa-triangle-exclamation');
                }
            });
            this._renderYtQuickPicks();

            this._renderTrackList();
            this._selectTrack(0);
            this._bindEvents();
            this._resizeCanvases();
            this._startRenderLoop();
        }

        _cacheDom() {
            const $ = (id) => document.getElementById(id);
            this.dom = {
                stage: $('dance-stage'),
                cameraVideo: $('camera-video'),
                cameraCanvas: $('camera-canvas'),
                fxCanvas: $('fx-canvas'),
                targetsLayer: $('spatial-targets-layer'),
                freestyleBanner: $('freestyle-banner'),
                stageOverlay: $('stage-overlay'),
                overlayReady: $('overlay-ready'),
                overlayCountdown: $('overlay-countdown'),
                overlayPaused: $('overlay-paused'),
                countdownNumber: $('countdown-number'),

                hudScore: $('hud-score-value'),
                hudCombo: $('hud-combo-value'),
                hudAccuracy: $('hud-accuracy-value'),
                hudGrooveFill: $('hud-groove-fill'),

                currentSongName: $('current-song-name'),
                btnMusicPlay: $('btn-music-play'),
                currentSongBpm: $('current-song-bpm'),
                bodyActivityPct: $('body-activity-pct'),
                inputModeBadge: $('input-mode-badge'),
                songProgressFill: $('song-progress-fill'),

                // 3D 教練區元件
                coachPanel: document.querySelector('.coach-3d-panel'),
                coachViewport: $('coach-3d-viewport'),
                coachStatusTag: $('coach-status-tag'),
                coachFeedbackPill: $('coach-feedback-pill'),
                coachFeedbackText: $('coach-feedback-text'),
                coachMoveIcon: $('coach-move-icon'),
                coachMoveName: $('coach-move-name'),
                coachMoveCue: $('coach-move-cue'),
                btnCoachSlow: $('btn-coach-slow'),
                btnCoachOrbit: $('btn-coach-orbit'),
                btnCoachCollapse: $('btn-coach-collapse'),
                btnCoachToggle: $('btn-coach-toggle'),
                coachToggleLabel: $('coach-toggle-label'),
                stageArena: $('stage-arena'),
                btnCoachDemo: $('btn-coach-demo'),
                coachDemoLabel: $('coach-demo-label'),
                moveChips: Array.from(document.querySelectorAll('.move-chip')),

                judgmentText: $('judgment-text'),
                stageComboBadge: $('stage-combo-badge'),
                stageComboNum: $('stage-combo-num'),

                btnCameraToggle: $('btn-camera-toggle'),
                btnSnapPhoto: $('btn-snap-photo'),
                btnRecordToggle: $('btn-record-toggle'),
                recordBtnLabel: $('record-btn-label'),
                btnOpenGallery: $('btn-open-gallery'),
                btnOpenDrawer: $('btn-open-drawer'),
                btnCloseDrawer: $('btn-close-drawer'),
                studioDrawer: $('studio-drawer'),
                drawerTabs: Array.from(document.querySelectorAll('.drawer-tab')),
                drawerPanes: Array.from(document.querySelectorAll('.drawer-pane')),
                galleryCountBadge: $('gallery-count-badge'),
                btnOverlayCamera: $('btn-overlay-camera'),
                btnFullscreen: $('btn-fullscreen'),
                fullscreenBtnLabel: $('fullscreen-btn-label'),
                btnSoundToggle: $('btn-sound-toggle'),
                btnHelp: $('btn-help'),
                btnStartGame: $('btn-start-game'),
                btnResumeGame: $('btn-resume-game'),
                btnRestartFromPause: $('btn-restart-from-pause'),
                btnPauseToggle: $('btn-pause-toggle'),
                btnRestart: $('btn-restart'),
                btnStop: $('btn-stop'),
                btnGuideToggle: $('btn-guide-toggle'),

                shutterFlash: $('shutter-flash'),
                toastBanner: $('toast-banner'),
                toastIcon: $('toast-icon'),
                toastText: $('toast-text'),
                recIndicator: $('rec-indicator'),
                recTimerText: $('rec-timer-text'),

                galleryModal: $('gallery-modal'),
                btnCloseGallery: $('btn-close-gallery'),
                btnClearGallery: $('btn-clear-gallery'),
                btnGallerySnap: $('btn-gallery-snap'),
                btnGalleryCloseOk: $('btn-gallery-close-ok'),
                btnResultGallery: $('btn-result-gallery'),
                toggleWmFb: $('toggle-wm-fb'),
                toggleWmCopyright: $('toggle-wm-copyright'),
                galleryEmpty: $('gallery-empty'),
                galleryGrid: $('gallery-grid'),

                trackList: $('track-list'),
                ytSearchForm: $('yt-search-form'),
                ytSearchInput: $('yt-search-input'),
                btnYtSearch: $('btn-yt-search'),
                ytStatusTag: $('yt-status-tag'),
                ytQuickPicks: $('yt-quick-picks'),
                ytResultsList: $('yt-results-list'),
                ytExternalSearchLink: $('yt-external-search-link'),
                ytPlayerWrap: $('yt-player-wrap'),

                bpmSyncSlider: $('bpm-sync-slider'),
                bpmSyncValue: $('bpm-sync-value'),
                btnTapTempo: $('btn-tap-tempo'),
                tapTempoLabel: $('tap-tempo-label'),

                customAudioInput: $('custom-audio-input'),
                customAudioText: $('custom-audio-text'),
                customBpmRow: $('custom-bpm-row'),
                customBpmInput: $('custom-bpm-input'),

                cameraStatusPill: $('camera-status-pill'),
                cameraAlert: $('camera-alert'),
                cameraAlertText: $('camera-alert-text'),
                sensitivitySlider: $('sensitivity-slider'),
                sensitivityValue: $('sensitivity-value'),
                speedSlider: $('speed-slider'),
                speedValue: $('speed-value'),
                toggleMirror: $('toggle-mirror'),
                toggleHeat: $('toggle-heat'),

                bestScoreValue: $('best-score-value'),
                statPerfect: $('stat-perfect'),
                statGreat: $('stat-great'),
                statGood: $('stat-good'),
                statMiss: $('stat-miss'),

                resultModal: $('result-modal'),
                btnCloseResult: $('btn-close-result'),
                resultRank: $('result-rank'),
                resultSongSubtitle: $('result-song-subtitle'),
                resScore: $('res-score'),
                resMaxCombo: $('res-max-combo'),
                resAccuracy: $('res-accuracy'),
                resComment: $('res-comment'),
                resPerfect: $('res-perfect'),
                resGreat: $('res-great'),
                resGood: $('res-good'),
                resMiss: $('res-miss'),
                btnPlayAgain: $('btn-play-again'),
                btnNextSong: $('btn-next-song'),

                helpModal: $('help-modal'),
                btnCloseHelp: $('btn-close-help'),
                btnHelpOk: $('btn-help-ok'),

                mascotWidget: $('mascot-widget')
            };

            this.cameraCtx = this.dom.cameraCanvas.getContext('2d');
            this.fxCtx = this.dom.fxCanvas.getContext('2d');
        }

        _bindEvents() {
            const handleCameraClick = () => this.toggleCamera();
            this.dom.btnCameraToggle.addEventListener('click', handleCameraClick);
            this.dom.btnOverlayCamera.addEventListener('click', handleCameraClick);

            // 全螢幕播放切換（支援標準 Fullscreen API 與 WebKit 前綴）
            if (this.dom.btnFullscreen) {
                const syncFullscreenUI = () => {
                    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
                    document.body.classList.toggle('is-fullscreen', isFs);
                    this.dom.btnFullscreen.setAttribute('aria-pressed', String(isFs));
                    this.dom.btnFullscreen.innerHTML = isFs
                        ? '<i class="fa-solid fa-compress"></i>'
                        : '<i class="fa-solid fa-expand"></i>';
                    this.dom.btnFullscreen.title = isFs ? '離開全螢幕' : '進入全螢幕播放';
                    setTimeout(() => {
                        this._resizeCanvases();
                        this.coach.resize();
                    }, 120);
                };

                this.dom.btnFullscreen.addEventListener('click', async () => {
                    try {
                        const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
                        if (!isFs) {
                            const root = document.documentElement;
                            if (root.requestFullscreen) await root.requestFullscreen();
                            else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
                            this._showToast('已進入全螢幕舞臺！按 Esc 可離開', 'fa-expand');
                        } else {
                            if (document.exitFullscreen) await document.exitFullscreen();
                            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
                        }
                    } catch (_) {
                        this._showToast('此瀏覽器目前不支援一鍵全螢幕，可按 F11 體驗！', 'fa-triangle-exclamation');
                    }
                });

                document.addEventListener('fullscreenchange', syncFullscreenUI);
                document.addEventListener('webkitfullscreenchange', syncFullscreenUI);
            }

            // 上方儀表條常駐「音樂播放／暫停」快控按鈕（即使舞臺控制中心收合也能隨時控音！）
            if (this.dom.btnMusicPlay) {
                this.dom.btnMusicPlay.addEventListener('click', () => {
                    if (this.currentTrack && this.currentTrack.isYouTube && this.ytEngine) {
                        if (this.ytEngine.isActivelyPlaying()) {
                            this.ytEngine.pause();
                            this._syncMusicPlayBtn(false);
                        } else {
                            this.ytEngine.play();
                            this._syncMusicPlayBtn(true);
                        }
                        return;
                    }

                    // 內建電子舞曲或本機匯入 MP3/WAV
                    if (this.state === 'playing') {
                        this.pauseGame();
                    } else if (this.state === 'paused') {
                        this.resumeGame();
                    } else {
                        // 待機試聽或開跳：直接啟動音樂試聽／開跳
                        if (this.audio.isPlaying && !this.audio.isPaused) {
                            this.audio.pause();
                            this._syncMusicPlayBtn(false);
                        } else if (this.audio.isPlaying && this.audio.isPaused) {
                            this.audio.resume();
                            this._syncMusicPlayBtn(true);
                        } else {
                            this.audio.startTrack(this.currentTrack);
                            this._syncMusicPlayBtn(true);
                            this._showToast(`正在試聽：${this.currentTrack.name}`, 'fa-music');
                        }
                    }
                });
            }

            // 音效靜音開關（精簡圖示鈕，同步控制 Web Audio 與 YouTube）
            this.dom.btnSoundToggle.addEventListener('click', () => {
                const nextMuted = !this.audio.muted;
                this.audio.setMuted(nextMuted);
                if (this.ytEngine) this.ytEngine.setMuted(nextMuted);
                this.dom.btnSoundToggle.setAttribute('aria-pressed', String(!nextMuted));
                this.dom.btnSoundToggle.innerHTML = nextMuted
                    ? '<i class="fa-solid fa-volume-xmark"></i>'
                    : '<i class="fa-solid fa-volume-high"></i>';
            });

            // 拍照、錄影與留念相簿快捷控制
            const handleSnap = () => this.snapPhoto();
            const handleRecord = () => this.toggleRecording();
            const handleOpenGallery = () => this.openGallery();

            this.dom.btnSnapPhoto.addEventListener('click', handleSnap);
            this.dom.btnGallerySnap.addEventListener('click', handleSnap);

            this.dom.btnRecordToggle.addEventListener('click', handleRecord);

            // 右側滑出式全息控制抽屜開關與三頁籤切換
            const toggleDrawer = (forceOpen) => {
                if (!this.dom.studioDrawer) return;
                const willOpen = typeof forceOpen === 'boolean'
                    ? forceOpen
                    : !this.dom.studioDrawer.classList.contains('is-open');
                this.dom.studioDrawer.classList.toggle('is-open', willOpen);
                this.dom.studioDrawer.setAttribute('aria-hidden', String(!willOpen));
                if (this.dom.btnOpenDrawer) {
                    this.dom.btnOpenDrawer.setAttribute('aria-expanded', String(willOpen));
                    this.dom.btnOpenDrawer.classList.toggle('active', willOpen);
                }
            };
            if (this.dom.btnOpenDrawer) {
                this.dom.btnOpenDrawer.addEventListener('click', () => toggleDrawer());
            }
            if (this.dom.btnCloseDrawer) {
                this.dom.btnCloseDrawer.addEventListener('click', () => toggleDrawer(false));
            }
            this.dom.drawerTabs.forEach((tab) => {
                tab.addEventListener('click', () => {
                    const target = tab.dataset.drawerTab;
                    this.dom.drawerTabs.forEach((t) => {
                        const active = t.dataset.drawerTab === target;
                        t.classList.toggle('active', active);
                        t.setAttribute('aria-selected', String(active));
                    });
                    this.dom.drawerPanes.forEach((pane) => {
                        pane.classList.toggle('active', pane.dataset.drawerPane === target);
                    });
                });
            });
            window.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && this.dom.studioDrawer && this.dom.studioDrawer.classList.contains('is-open')) {
                    toggleDrawer(false);
                }
            });

            this.dom.btnOpenGallery.addEventListener('click', handleOpenGallery);
            this.dom.btnResultGallery.addEventListener('click', () => {
                this.dom.resultModal.classList.add('hidden');
                this.openGallery();
            });
            this.dom.btnCloseGallery.addEventListener('click', () => this.dom.galleryModal.classList.add('hidden'));
            this.dom.btnGalleryCloseOk.addEventListener('click', () => this.dom.galleryModal.classList.add('hidden'));
            this.dom.btnClearGallery.addEventListener('click', () => {
                this.mediaStudio.clearAll();
                this._updateGalleryBadge(0);
                this._renderGallery();
                this._showToast('已清空留念相簿', 'fa-trash-can');
            });

            // 獨立切換照片／影片是否顯示 FB 粉絲專頁與 Copyright 浮水印
            if (this.dom.toggleWmFb) {
                this.dom.toggleWmFb.addEventListener('change', (e) => {
                    this.mediaStudio.setWatermarkOptions({ showFb: e.target.checked });
                    this._showToast(
                        e.target.checked ? '照片／影片將顯示 FB「快樂鯉魚秋老虎」' : '照片／影片已隱藏 FB 浮水印',
                        'fa-brands fa-facebook'
                    );
                });
            }
            if (this.dom.toggleWmCopyright) {
                this.dom.toggleWmCopyright.addEventListener('change', (e) => {
                    this.mediaStudio.setWatermarkOptions({ showCopyright: e.target.checked });
                    this._showToast(
                        e.target.checked ? '照片／影片將顯示 Copyright 版權宣告' : '照片／影片已隱藏 Copyright 版權宣告',
                        'fa-copyright'
                    );
                });
            }

            // 3D 小人教練控制：慢速教學 / 360° 環繞 / 9 方位招式點學 / 連跳示範
            this.dom.btnCoachSlow.addEventListener('click', () => {
                const isSlow = this.dom.btnCoachSlow.classList.toggle('active');
                this.dom.btnCoachSlow.setAttribute('aria-pressed', String(isSlow));
                this.coach.setTempoScale(isSlow ? 0.58 : 1.0);
                this.dom.btnCoachSlow.innerHTML = isSlow
                    ? '<i class="fa-solid fa-person-walking"></i><span>0.6x</span>'
                    : '<i class="fa-solid fa-person-walking"></i><span>慢速</span>';
            });

            this.dom.btnCoachOrbit.addEventListener('click', () => {
                const isOrbit = this.dom.btnCoachOrbit.classList.toggle('active');
                this.dom.btnCoachOrbit.setAttribute('aria-pressed', String(isOrbit));
                this.coach.setOrbitMode(isOrbit);
            });

            // 一鍵完全縮起／展開 3D 教學面板，讓跳舞主畫面 100% 滿版最大化！
            const setCoachHidden = (hidden) => {
                if (!this.dom.stageArena) return;
                this.dom.stageArena.classList.toggle('coach-hidden', hidden);
                if (this.dom.btnCoachToggle) {
                    this.dom.btnCoachToggle.setAttribute('aria-pressed', String(!hidden));
                    this.dom.btnCoachToggle.classList.toggle('is-coach-hidden', hidden);
                }
                if (this.dom.coachToggleLabel) {
                    this.dom.coachToggleLabel.textContent = hidden ? '展開 3D' : '3D 教學';
                }
                if (this.dom.btnCoachToggle) {
                    this.dom.btnCoachToggle.title = hidden ? '展開 3D 教學面板' : '縮起 3D 教學面板';
                }
                setTimeout(() => {
                    this._resizeCanvases();
                    if (!hidden) this.coach.resize();
                }, 80);
            };
            if (this.dom.btnCoachToggle) {
                this.dom.btnCoachToggle.addEventListener('click', () => {
                    const isHidden = this.dom.stageArena.classList.contains('coach-hidden');
                    setCoachHidden(!isHidden);
                });
            }
            if (this.dom.btnCoachCollapse) {
                this.dom.btnCoachCollapse.addEventListener('click', () => {
                    setCoachHidden(true);
                });
            }

            this.dom.moveChips.forEach((chip) => {
                chip.addEventListener('click', () => {
                    const moveId = chip.dataset.move;
                    this._stopCoachDemoUI();
                    this.selectedTutorialMove = moveId;
                    this.coach.setMove(moveId);
                    if (this.state !== 'playing') {
                        this._setCoachStatusTag('示範位置中', false);
                        this._showPreviewTargets(moveId);
                    }
                });
            });

            this.dom.btnCoachDemo.addEventListener('click', () => {
                if (this.coach.isAutoDemoRunning()) {
                    this._stopCoachDemoUI();
                    this.coach.setMove('idle');
                    this._clearPreviewTargets();
                } else {
                    if (this.state === 'playing') this.pauseGame();
                    this.coach.startAutoDemo();
                    this.dom.btnCoachDemo.classList.add('running');
                    this.dom.btnCoachDemo.setAttribute('aria-pressed', 'true');
                    this.dom.coachDemoLabel.textContent = '停止 3D 教練連跳教學';
                    this._setCoachStatusTag('連續示範中', false);
                }
            });

            // 開始 / 暫停 / 繼續 / 重玩 / 結束 / 站位虛線提示切換
            this.dom.btnStartGame.addEventListener('click', () => this.startGame());
            this.dom.btnResumeGame.addEventListener('click', () => this.resumeGame());
            this.dom.btnRestartFromPause.addEventListener('click', () => this.startGame());
            this.dom.btnPauseToggle.addEventListener('click', () => {
                if (this.state === 'playing') this.pauseGame();
                else if (this.state === 'paused') this.resumeGame();
            });
            this.dom.btnRestart.addEventListener('click', () => this.startGame());
            this.dom.btnStop.addEventListener('click', () => this.stopGame());

            this.dom.btnGuideToggle.addEventListener('click', () => {
                const hiding = this.dom.stage.classList.toggle('hide-guide');
                this.dom.btnGuideToggle.setAttribute('aria-pressed', String(!hiding));
            });

            // YouTube 搜尋表單（支援直接貼網址或輸入關鍵字搜尋）
            if (this.dom.ytSearchForm) {
                this.dom.ytSearchForm.addEventListener('submit', (e) => {
                    e.preventDefault();
                    this._handleYtSearchOrUrl(this.dom.ytSearchInput.value);
                });
            }

            // 節拍速度 (BPM) 動態填色滑桿
            if (this.dom.bpmSyncSlider) {
                this._updateSliderFill(this.dom.bpmSyncSlider);
                this.dom.bpmSyncSlider.addEventListener('input', (e) => {
                    const bpm = Number(e.target.value);
                    this._applyLiveBpm(bpm, false);
                });
            }

            // 跟拍測速（Tap Tempo）：跟著音樂連點自動抓準 BPM
            if (this.dom.btnTapTempo) {
                this.dom.btnTapTempo.addEventListener('pointerdown', (e) => {
                    e.preventDefault();
                    const detected = this.ytEngine.tapTempo();
                    this.dom.btnTapTempo.classList.remove('tap-pulse');
                    void this.dom.btnTapTempo.offsetWidth;
                    this.dom.btnTapTempo.classList.add('tap-pulse');

                    if (detected) {
                        this._applyLiveBpm(detected, true);
                        this.dom.tapTempoLabel.textContent = `已對齊 ${detected} BPM（可再點微調）`;
                    } else {
                        this.dom.tapTempoLabel.textContent = '再點 2~3 下抓節拍！';
                    }
                });
            }

            // 體感靈敏度滑桿（即時動態填色）
            this._updateSliderFill(this.dom.sensitivitySlider);
            this.dom.sensitivitySlider.addEventListener('input', (e) => {
                const val = Number(e.target.value);
                this.dom.sensitivityValue.textContent = val + '%';
                this.detector.setSensitivity(val);
                this._updateSliderFill(e.target);
            });

            // 反應時間寬容度滑桿（即時動態填色）
            this._updateSliderFill(this.dom.speedSlider);
            this.dom.speedSlider.addEventListener('input', (e) => {
                this.speedMultiplier = Number(e.target.value);
                this.dom.speedValue.textContent = this.speedMultiplier.toFixed(1) + 'x';
                this._updateSliderFill(e.target);
            });

            // 鏡像翻轉與感應光暈切換
            this.dom.toggleMirror.addEventListener('change', (e) => {
                this.detector.setMirror(e.target.checked);
            });
            this.dom.toggleHeat.addEventListener('change', (e) => {
                this.showHeatOverlay = e.target.checked;
                this.detector.setShowHeat(e.target.checked);
            });

            // 匯入本機音檔
            this.dom.customAudioInput.addEventListener('change', async (e) => {
                const file = e.target.files && e.target.files[0];
                if (!file) return;
                this.dom.customAudioText.textContent = '音檔解碼中...';
                try {
                    const customBpm = Number(this.dom.customBpmInput.value) || 124;
                    const customTrack = await this.audio.loadCustomAudioFile(file, customBpm);
                    const existingIdx = this.tracks.findIndex((t) => t.id === 'custom-audio');
                    if (existingIdx >= 0) {
                        this.tracks[existingIdx] = customTrack;
                        this._renderTrackList();
                        this._selectTrack(existingIdx);
                    } else {
                        this.tracks.push(customTrack);
                        this._renderTrackList();
                        this._selectTrack(this.tracks.length - 1);
                    }
                    this.dom.customAudioText.textContent = customTrack.autoDetectedBpm
                        ? `已載入：${customTrack.name}（自動抓 ${customTrack.bpm} BPM）`
                        : '已載入：' + customTrack.name;
                    this.dom.customBpmRow.classList.remove('hidden');
                    this.dom.customBpmInput.value = String(customTrack.bpm);
                    this._applyLiveBpm(customTrack.bpm, false);
                    this._showToast(
                        customTrack.autoDetectedBpm
                            ? `音檔載入成功！已自動偵測 ${customTrack.bpm} BPM`
                            : '音檔載入成功！可點「跟拍測速」微調 BPM',
                        'fa-file-audio'
                    );
                } catch (_) {
                    this.dom.customAudioText.textContent = '音檔格式無法解碼，請換一個檔案';
                }
            });

            this.dom.customBpmInput.addEventListener('change', () => {
                const customTrack = this.tracks.find((t) => t.id === 'custom-audio');
                if (customTrack) {
                    customTrack.bpm = Math.max(70, Math.min(180, Number(this.dom.customBpmInput.value) || 124));
                    if (this.currentTrack.id === 'custom-audio') {
                        this.dom.currentSongBpm.textContent = customTrack.bpm + ' BPM';
                        this.coach.setBpm(customTrack.bpm);
                    }
                    this._renderTrackList();
                }
            });

            // Modal 控制
            this.dom.btnHelp.addEventListener('click', () => this.dom.helpModal.classList.remove('hidden'));
            this.dom.btnCloseHelp.addEventListener('click', () => this.dom.helpModal.classList.add('hidden'));
            this.dom.btnHelpOk.addEventListener('click', () => this.dom.helpModal.classList.add('hidden'));

            this.dom.btnCloseResult.addEventListener('click', () => this.dom.resultModal.classList.add('hidden'));
            this.dom.btnPlayAgain.addEventListener('click', () => {
                this.dom.resultModal.classList.add('hidden');
                this.startGame();
            });
            this.dom.btnNextSong.addEventListener('click', () => {
                this.dom.resultModal.classList.add('hidden');
                const nextIdx = (this.selectedTrackIndex + 1) % this.tracks.length;
                this._selectTrack(nextIdx);
                this.startGame();
            });

            [this.dom.resultModal, this.dom.helpModal, this.dom.galleryModal].forEach((modal) => {
                modal.addEventListener('click', (e) => {
                    if (e.target === modal) modal.classList.add('hidden');
                });
            });

            // 響應式 ResizeObserver 自動同步舞臺畫布與 3D 攝影機比例
            window.addEventListener('resize', () => {
                this._resizeCanvases();
                this.coach.resize();
            });
            window.addEventListener('orientationchange', () => {
                setTimeout(() => {
                    this._resizeCanvases();
                    this.coach.resize();
                }, 180);
            });
            if (typeof ResizeObserver !== 'undefined' && this.dom.stage) {
                this.stageResizeObserver = new ResizeObserver(() => {
                    this._resizeCanvases();
                });
                this.stageResizeObserver.observe(this.dom.stage);
            }
        }

        /** 動態更新滑桿左側霓虹漸層填色百分比 */
        _updateSliderFill(sliderEl) {
            if (!sliderEl) return;
            const min = Number(sliderEl.min) || 0;
            const max = Number(sliderEl.max) || 100;
            const val = Number(sliderEl.value) || 0;
            const pct = Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
            sliderEl.style.setProperty('--slider-pct', pct.toFixed(1) + '%');
        }

        _stopCoachDemoUI() {
            this.coach.stopAutoDemo();
            this.dom.btnCoachDemo.classList.remove('running');
            this.dom.btnCoachDemo.setAttribute('aria-pressed', 'false');
            this.dom.coachDemoLabel.textContent = '讓 3D 教練連跳教學一遍';
        }

        _setCoachStatusTag(text, isLive) {
            this.dom.coachStatusTag.classList.toggle('live-lead', Boolean(isLive));
            const icon = isLive ? 'fa-child-reaching' : 'fa-graduation-cap';
            this.dom.coachStatusTag.innerHTML = `<i class="fa-solid ${icon}"></i> ${this._escapeHtml(text)}`;
        }

        _renderCoachCue(move) {
            this.dom.coachMoveIcon.className = 'fa-solid ' + (move.icon || 'fa-child-reaching');
            this.dom.coachMoveIcon.style.color = move.hex || '#00f0ff';
            this.dom.coachMoveName.textContent = move.name;
            this.dom.coachMoveCue.textContent = move.cue;

            this.dom.moveChips.forEach((chip) => {
                chip.classList.toggle('active', chip.dataset.move === move.id);
            });

            if (this.coach.isAutoDemoRunning() && this.state !== 'playing') {
                this._showPreviewTargets(move.id);
            }
        }

        /** 待機教學模式：在右側舞臺直接亮出 3D 教練示範動作所對應的位置圓圈，支援點擊或揮手試拍！ */
        _showPreviewTargets(moveId) {
            this._clearPreviewTargets();
            const keys = MOVE_PREVIEW_PADS[moveId];
            if (!keys || !keys.length) return;

            const size = this._computeTargetPixelSize(0.125);
            this.dom.stage.classList.add('preview-active');
            keys.forEach((key) => {
                const pad = this.spatialPads[key];
                if (!pad) return;
                const el = document.createElement('div');
                el.className = 'spatial-target is-preview';
                el.style.left = (pad.x * 100) + '%';
                el.style.top = (pad.y * 100) + '%';
                el.style.setProperty('--t-color', pad.color);
                el.style.setProperty('--target-size', size + 'px');
                el.innerHTML = `
                    <div class="target-motion-ring"></div>
                    <i class="fa-solid ${pad.icon}"></i>
                    <span class="target-label">${this._escapeHtml(pad.label)}</span>
                `;
                el.addEventListener('pointerdown', (e) => {
                    e.preventDefault();
                    this._spawnParticlesAt(pad.x, pad.y, pad.color, 20);
                    this.coach.triggerCelebration(false);
                    this._showCoachFeedback('拍到了！超直覺');
                    this.audio.playHitSound('PERFECT');
                });
                this.dom.targetsLayer.appendChild(el);
                this.previewElements.push({ el, pad });
            });
        }

        _clearPreviewTargets() {
            this.previewElements.forEach((item) => item.el.remove());
            this.previewElements = [];
            if (this.dom && this.dom.stage) {
                this.dom.stage.classList.remove('preview-active');
            }
        }

        _showCoachFeedback(text) {
            this.dom.coachFeedbackText.textContent = text;
            this.dom.coachFeedbackPill.classList.remove('hidden');
            this.dom.coachPanel.classList.add('coach-active-glow');
            if (this.coachFeedbackTimer) clearTimeout(this.coachFeedbackTimer);
            this.coachFeedbackTimer = setTimeout(() => {
                this.dom.coachFeedbackPill.classList.add('hidden');
                this.dom.coachPanel.classList.remove('coach-active-glow');
            }, 900);
        }

        _computeTargetPixelSize(normRadius) {
            const minSide = Math.min(this.dom.stage.clientWidth || 480, this.dom.stage.clientHeight || 480);
            return Math.round(Math.max(70, Math.min(132, minSide * normRadius * 1.85)));
        }

        /** 動態產生精選舞曲按鈕清單 */
        _renderTrackList() {
            this.dom.trackList.innerHTML = '';
            this.tracks.forEach((track, idx) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'track-item' + (idx === this.selectedTrackIndex ? ' selected' : '');
                btn.setAttribute('role', 'radio');
                btn.setAttribute('aria-checked', String(idx === this.selectedTrackIndex));

                const diffClass = 'diff-' + (track.difficulty || 'normal');
                const durLabel = this._formatTrackDuration(track.duration);
                btn.innerHTML = `
                    <div class="track-info">
                        <span class="track-title">
                            <i class="fa-solid ${track.icon || 'fa-music'}"></i>
                            <span>${this._escapeHtml(track.name)}</span>
                        </span>
                        <span class="track-sub">
                            <span>${this._escapeHtml(track.subtitle)}</span>
                            <span><i class="fa-regular fa-clock"></i> ${durLabel}</span>
                            <span><i class="fa-solid fa-gauge-high"></i> ${track.bpm} BPM</span>
                        </span>
                    </div>
                    <span class="diff-badge ${diffClass}">
                        <i class="fa-solid fa-star"></i>
                        ${this._escapeHtml(track.difficultyLabel)}
                    </span>
                `;

                btn.addEventListener('click', () => {
                    if (this.state === 'playing' || this.state === 'countdown' || this.state === 'paused') {
                        this.stopGame();
                    }
                    this._selectTrack(idx);
                });

                this.dom.trackList.appendChild(btn);
            });
        }

        _formatTrackDuration(sec) {
            const s = Math.max(0, Math.round(Number(sec) || 0));
            const m = Math.floor(s / 60);
            const r = s % 60;
            return `${m}:${String(r).padStart(2, '0')}`;
        }

        /** 依據 YouTube 真實影片長度動態更新曲目長度與進行中譜面 */
        _syncYouTubeRealDuration() {
            if (!this.ytEngine) return;
            const rawDur = this.ytEngine.getDuration();
            if (!(rawDur > 10)) return;
            const realDur = Math.min(rawDur, 600); // 最長完整支援 10 分鐘（含熱門串燒）

            const ytTrack = this.tracks.find((t) => t.isYouTube);
            const changed = ytTrack && Math.abs((ytTrack.duration || 0) - realDur) >= 2;
            if (ytTrack) {
                ytTrack.duration = realDur;
            }
            if (this.currentTrack && this.currentTrack.isYouTube) {
                this.currentTrack.duration = realDur;
            }

            if (changed) {
                this._renderTrackList();
            }

            // 若已在遊戲進行中才拿到真實長度，動態重建尾段或裁切超出的靶點
            if (this.state === 'playing' && this.currentTrack && this.currentTrack.isYouTube && changed) {
                const nowTime = this._getCurrentSongTime();
                const fullMap = this.audio.buildBeatmap(this.currentTrack);
                const futureTargets = fullMap.filter((t) => t.time > nowTime + 2.0);
                this.targets = this.targets.filter((t) => t.time <= nowTime + 2.0 || t.hit || t.missed).concat(futureTargets);
                this.freestyleSections = fullMap.freestyleSections || this.freestyleSections;
            }
        }

        _syncMusicPlayBtn(isPlaying) {
            if (!this.dom.btnMusicPlay) return;
            this.dom.btnMusicPlay.setAttribute('aria-pressed', String(Boolean(isPlaying)));
            this.dom.btnMusicPlay.innerHTML = isPlaying
                ? '<i class="fa-solid fa-pause"></i>'
                : '<i class="fa-solid fa-play"></i>';
            this.dom.btnMusicPlay.title = isPlaying ? '暫停音樂' : '播放音樂';
        }

        _selectTrack(index) {
            this.selectedTrackIndex = index;
            this.currentTrack = this.tracks[index];
            this.dom.currentSongName.textContent = this.currentTrack.name;
            this.dom.currentSongBpm.textContent = this.currentTrack.bpm + ' BPM';
            this.dom.bestScoreValue.textContent = (this.bestScores[this.currentTrack.id] || 0).toLocaleString();
            this.coach.setBpm(this.currentTrack.bpm);
            this._syncBpmSliderUI(this.currentTrack.bpm);
            this._syncMusicPlayBtn(false);

            if (this.dom.ytPlayerWrap) {
                this.dom.ytPlayerWrap.classList.toggle('hidden', !this.currentTrack.isYouTube);
            }

            const items = this.dom.trackList.querySelectorAll('.track-item');
            items.forEach((item, i) => {
                const active = i === index;
                item.classList.toggle('selected', active);
                item.setAttribute('aria-checked', String(active));
            });
        }

        _syncBpmSliderUI(bpm) {
            if (!this.dom.bpmSyncSlider) return;
            const safeBpm = Math.max(60, Math.min(190, Math.round(Number(bpm) || 110)));
            this.dom.bpmSyncSlider.value = String(safeBpm);
            this.dom.bpmSyncValue.textContent = safeBpm + ' BPM';
            this._updateSliderFill(this.dom.bpmSyncSlider);
        }

        /** 即時調整目前曲目的節拍 BPM，同步 3D 教練與後續打地鼠靶點節奏 */
        _applyLiveBpm(newBpm, fromTap) {
            const safeBpm = Math.max(60, Math.min(190, Math.round(Number(newBpm) || 110)));
            this.currentTrack.bpm = safeBpm;
            this.dom.currentSongBpm.textContent = safeBpm + ' BPM';
            this.coach.setBpm(safeBpm);
            this._syncBpmSliderUI(safeBpm);

            if (this.state === 'playing') {
                const nowTime = this._getCurrentSongTime();
                const beatSec = 60 / safeBpm;
                let cursor = nowTime + Math.max(0.45, beatSec);
                for (let i = 0; i < this.targets.length; i++) {
                    const t = this.targets[i];
                    if (t.hit || t.missed || t.time <= nowTime + 1.2) continue;
                    t.time = cursor;
                    cursor += beatSec;
                }
            } else if (fromTap) {
                this._showToast(`節拍已對齊 ${safeBpm} BPM！`, 'fa-music');
            }
        }

        _getCurrentSongTime() {
            if (this.currentTrack && this.currentTrack.isYouTube && this.ytEngine) {
                return this.ytEngine.getCurrentTime();
            }
            return this.audio.getSongTime();
        }

        /** 渲染臺灣＆韓國近期流行舞曲主題快選按鈕（點擊即以臺灣地區優先搜尋） */
        _renderYtQuickPicks() {
            if (!this.dom.ytQuickPicks) return;
            const picks = this.ytEngine.getQuickPicks();
            this.dom.ytQuickPicks.innerHTML = '';
            picks.forEach((p) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'yt-quick-chip';
                btn.innerHTML = `<i class="fa-solid fa-fire"></i><span>${this._escapeHtml(p.title)}</span>`;
                btn.addEventListener('click', () => {
                    const q = p.query || p.title;
                    if (this.dom.ytSearchInput) this.dom.ytSearchInput.value = p.title;
                    this._handleYtSearchOrUrl(q);
                });
                this.dom.ytQuickPicks.appendChild(btn);
            });
        }

        /** 處理 YouTube 搜尋關鍵字或貼上網址 */
        async _handleYtSearchOrUrl(rawInput) {
            const text = String(rawInput || '').trim();
            if (!text) return;

            this.dom.ytResultsList.classList.add('hidden');
            this.dom.ytExternalSearchLink.classList.add('hidden');

            const directId = this.ytEngine.parseVideoId(text);
            if (directId) {
                this.dom.btnYtSearch.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
                this.dom.btnYtSearch.disabled = true;
                try {
                    const meta = await this.ytEngine.fetchVideoMeta(directId);
                    const title = (meta && meta.title) ? meta.title : 'YouTube 舞曲';
                    await this._loadYouTubeTrack(directId, title, this.currentTrack.bpm || 120);
                } finally {
                    this.dom.btnYtSearch.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i>';
                    this.dom.btnYtSearch.disabled = false;
                }
                return;
            }

            this.dom.btnYtSearch.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
            this.dom.btnYtSearch.disabled = true;

            try {
                const result = await this.ytEngine.searchVideos(text);
                if (result.items && result.items.length > 0) {
                    this.dom.ytResultsList.innerHTML = '';
                    result.items.forEach((item) => {
                        const row = document.createElement('button');
                        row.type = 'button';
                        row.className = 'yt-result-item';
                        row.innerHTML = `
                            <img src="${item.thumb}" alt="" loading="lazy">
                            <div class="yt-res-meta">
                                <strong>${this._escapeHtml(item.title)}</strong>
                                <span><i class="fa-brands fa-youtube"></i> ${this._escapeHtml(item.author || '點擊載入開跳')}${item.durationText ? ' · ' + this._escapeHtml(item.durationText) : ''}</span>
                            </div>
                        `;
                        row.addEventListener('click', () => {
                            this._loadYouTubeTrack(item.videoId, item.title, item.bpm || 122);
                            this.dom.ytResultsList.classList.add('hidden');
                        });
                        this.dom.ytResultsList.appendChild(row);
                    });
                    this.dom.ytResultsList.classList.remove('hidden');
                }

                if (result.fallback && result.searchUrl) {
                    this.dom.ytExternalSearchLink.href = result.searchUrl;
                    this.dom.ytExternalSearchLink.classList.remove('hidden');
                    if (!result.items || result.items.length === 0) {
                        this._showToast('已準備好 YouTube 搜尋連結，複製網址貼回即可播！', 'fa-youtube');
                    }
                }
            } finally {
                this.dom.btnYtSearch.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i>';
                this.dom.btnYtSearch.disabled = false;
            }
        }

        /** 載入指定 YouTube 影片成為當前跳舞機曲目 */
        async _loadYouTubeTrack(videoId, title, defaultBpm) {
            if (this.state === 'playing' || this.state === 'countdown' || this.state === 'paused') {
                this.stopGame();
            }
            this.dom.ytStatusTag.textContent = '載入中...';
            this.dom.ytStatusTag.classList.remove('hidden');
            this.dom.ytPlayerWrap.classList.remove('hidden');

            try {
                await this.ytEngine.loadVideo(videoId, title);
                const realDur = this.ytEngine.getDuration();
                const ytTrack = {
                    id: 'yt-' + videoId,
                    videoId,
                    name: title,
                    subtitle: 'YouTube 音樂 · 可用跟拍測速對齊節拍',
                    bpm: defaultBpm || 120,
                    duration: realDur > 10 ? Math.min(realDur, 600) : 210,
                    difficulty: 'normal',
                    difficultyLabel: 'YT',
                    icon: 'fa-circle-play',
                    isYouTube: true
                };

                const existingIdx = this.tracks.findIndex((t) => t.isYouTube);
                if (existingIdx >= 0) {
                    this.tracks[existingIdx] = ytTrack;
                    this._renderTrackList();
                    this._selectTrack(existingIdx);
                } else {
                    this.tracks.push(ytTrack);
                    this._renderTrackList();
                    this._selectTrack(this.tracks.length - 1);
                }
                this.dom.ytStatusTag.textContent = '已就緒';
                this._showToast(`已載入 YouTube：${title}`, 'fa-circle-check');
            } catch (err) {
                this.dom.ytStatusTag.textContent = '載入失敗';
                this._showToast(err.message, 'fa-triangle-exclamation');
            }
        }

        /** 開啟或關閉體感攝影機 */
        async toggleCamera() {
            if (this.detector.isActive) {
                this.detector.stop();
                this._updateCameraUI(false);
                this._hideCameraAlert();
                return;
            }

            this._hideCameraAlert();
            this.dom.btnCameraToggle.disabled = true;
            this.dom.btnCameraToggle.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span class="btn-label">啟動鏡頭中...</span>';

            try {
                await this.detector.start();
                this._updateCameraUI(true);
            } catch (err) {
                this._updateCameraUI(false);
                this._showCameraAlert(err.message);
            } finally {
                this.dom.btnCameraToggle.disabled = false;
            }
        }

        _updateCameraUI(active) {
            this.dom.stage.classList.toggle('camera-on', active);
            this.dom.btnCameraToggle.classList.toggle('camera-active', active);
            this.dom.btnCameraToggle.setAttribute('aria-pressed', String(active));

            if (active) {
                this.dom.btnCameraToggle.innerHTML = '<i class="fa-solid fa-video"></i>';
                this.dom.btnCameraToggle.title = '體感偵測中（點擊關閉鏡頭）';
                this.dom.btnOverlayCamera.innerHTML = '<i class="fa-solid fa-video-slash"></i><span>關閉鏡頭</span>';
                this.dom.cameraStatusPill.className = 'status-pill status-on';
                this.dom.cameraStatusPill.innerHTML = '<i class="fa-solid fa-circle-dot"></i> 偵測中';
                this.dom.inputModeBadge.className = 'mode-badge mode-motion';
                this.dom.inputModeBadge.innerHTML = '<i class="fa-solid fa-child-reaching"></i><span>全身揮擊打地鼠</span>';
            } else {
                this.dom.btnCameraToggle.innerHTML = '<i class="fa-solid fa-video"></i>';
                this.dom.btnCameraToggle.title = '開啟體感鏡頭';
                this.dom.btnOverlayCamera.innerHTML = '<i class="fa-solid fa-camera"></i><span>啟用體感鏡頭</span>';
                this.dom.cameraStatusPill.className = 'status-pill status-off';
                this.dom.cameraStatusPill.innerHTML = '<i class="fa-solid fa-video-slash"></i> 未開啟';
                this.dom.inputModeBadge.className = 'mode-badge';
                this.dom.inputModeBadge.innerHTML = '<i class="fa-solid fa-hand-pointer"></i><span>點亮即拍模式</span>';
            }
        }

        _showCameraAlert(message) {
            this.dom.cameraAlertText.textContent = message;
            this.dom.cameraAlert.classList.remove('hidden');
        }

        _hideCameraAlert() {
            this.dom.cameraAlert.classList.add('hidden');
        }

        /** 開始遊戲（含 3-2-1-GO 倒數與 3D 小人領舞） */
        startGame() {
            this._clearCountdownTimers();
            this._stopCoachDemoUI();
            this._clearPreviewTargets();

            this.audio.ensureContext();
            this.audio.stop();
            this._resetGameData();

            this.targets = this.audio.buildBeatmap(this.currentTrack);
            this.freestyleSections = this.targets.freestyleSections || [];
            this.isInFreestyle = false;
            this.lastLeadMoveId = 'idle';

            this.coach.setBpm(this.currentTrack.bpm);
            this.coach.setMove('idle');
            this._setCoachStatusTag('3D 領舞倒數', true);

            this.state = 'countdown';
            this._showOverlay('countdown');
            this._updateStageControlButtons();

            const steps = ['3', '2', '1', 'GO!'];
            steps.forEach((label, idx) => {
                const timer = setTimeout(() => {
                    if (this.state !== 'countdown') return;
                    const isGo = idx === steps.length - 1;
                    this.dom.countdownNumber.textContent = label;
                    this.dom.countdownNumber.style.animation = 'none';
                    void this.dom.countdownNumber.offsetWidth;
                    this.dom.countdownNumber.style.animation = '';
                    this.audio.playCountdownTick(isGo);

                    if (isGo) {
                        this.coach.setMove('handsUp');
                        this.coach.triggerCelebration(false);
                        const goTimer = setTimeout(() => {
                            if (this.state !== 'countdown') return;
                            this._hideOverlay();
                            this.state = 'playing';
                            this._setCoachStatusTag('3D 即時領舞', true);
                            this._syncMusicPlayBtn(true);
                            if (this.currentTrack.isYouTube) {
                                this.ytEngine.playFromStart();
                                // 若瀏覽器阻擋非同步自動播放，提醒使用者手動點一下播放器播放鍵
                                setTimeout(() => {
                                    if (this.state === 'playing' && this.currentTrack.isYouTube && !this.ytEngine.isActivelyPlaying()) {
                                        this._showToast('若音樂尚未開始，請開啟「選歌・設定」按一下播放器播放鍵！', 'fa-brands fa-youtube');
                                    }
                                }, 1800);
                            } else {
                                this.audio.startTrack(this.currentTrack);
                            }
                            this._updateStageControlButtons();
                        }, 460);
                        this.countdownTimers.push(goTimer);
                    }
                }, idx * 720);
                this.countdownTimers.push(timer);
            });
        }

        pauseGame() {
            if (this.state !== 'playing') return;
            this.state = 'paused';
            if (this.currentTrack.isYouTube) this.ytEngine.pause();
            else this.audio.pause();
            this._syncMusicPlayBtn(false);
            this.coach.setMove('idle');
            this._setCoachStatusTag('已暫停', false);
            this._showOverlay('paused');
            this._updateStageControlButtons();
        }

        resumeGame() {
            if (this.state !== 'paused') return;
            this._stopCoachDemoUI();
            this._clearPreviewTargets();
            this.state = 'playing';
            this._hideOverlay();
            this._setCoachStatusTag('3D 即時領舞', true);
            if (this.currentTrack.isYouTube) this.ytEngine.play();
            else this.audio.resume();
            this._syncMusicPlayBtn(true);
            this._updateStageControlButtons();
        }

        stopGame() {
            this._clearCountdownTimers();
            this.audio.stop();
            if (this.ytEngine) this.ytEngine.pause();
            this._syncMusicPlayBtn(false);
            this.state = 'idle';
            this.isInFreestyle = false;
            this._clearAllTargets();
            this.dom.songProgressFill.style.width = '0%';
            this.dom.stage.classList.remove('fever-mode', 'freestyle-active');
            this.dom.freestyleBanner.classList.add('hidden');
            this.dom.stageComboBadge.classList.remove('visible');
            this.coach.setMove('idle');
            this._setCoachStatusTag('教學就緒', false);
            this._showOverlay('ready');
            this._updateStageControlButtons();
        }

        _finishGame() {
            this.state = 'finished';
            this.isInFreestyle = false;
            this.audio.stop();
            this.audio.playFinishFanfare();
            this._clearAllTargets();
            this.dom.stage.classList.remove('fever-mode', 'freestyle-active');
            this.dom.freestyleBanner.classList.add('hidden');
            this._updateStageControlButtons();

            this.coach.setMove('handsUp');
            this.coach.triggerCelebration(true);
            this._setCoachStatusTag('演出大成功', true);
            this.mascot.triggerExcitement(2400);

            const prevBest = this.bestScores[this.currentTrack.id] || 0;
            if (this.score > prevBest) {
                this.bestScores[this.currentTrack.id] = this.score;
                this._saveBestScores();
                this.dom.bestScoreValue.textContent = this.score.toLocaleString();
            }

            const acc = this._calculateAccuracy();
            let rank = 'C';
            let comment = '再拍一次更上手！';
            if (acc >= 96 && this.stats.miss === 0) {
                rank = 'S+';
                comment = '打地鼠舞神！';
            } else if (acc >= 90) {
                rank = 'S';
                comment = '反應超神速！';
            } else if (acc >= 80) {
                rank = 'A';
                comment = '手舞足蹈超有感！';
            } else if (acc >= 68) {
                rank = 'B';
                comment = '節奏律動很棒！';
            }

            this.dom.resultRank.textContent = rank;
            this.dom.resultSongSubtitle.textContent = `${this.currentTrack.name} · ${this.currentTrack.bpm} BPM`;
            this.dom.resScore.textContent = this.score.toLocaleString();
            this.dom.resMaxCombo.textContent = String(this.maxCombo);
            this.dom.resAccuracy.textContent = acc.toFixed(1) + '%';
            this.dom.resComment.textContent = comment;
            this.dom.resPerfect.textContent = String(this.stats.perfect);
            this.dom.resGreat.textContent = String(this.stats.great);
            this.dom.resGood.textContent = String(this.stats.good);
            this.dom.resMiss.textContent = String(this.stats.miss);

            this.dom.resultModal.classList.remove('hidden');
            this._showOverlay('ready');
        }

        _resetGameData() {
            this._clearAllTargets();
            this.score = 0;
            this.combo = 0;
            this.maxCombo = 0;
            this.groove = 50;
            this.stats = { perfect: 0, great: 0, good: 0, miss: 0 };
            this.dom.stage.classList.remove('fever-mode', 'freestyle-active');
            this.dom.freestyleBanner.classList.add('hidden');
            this.dom.songProgressFill.style.width = '0%';
            this.dom.stageComboBadge.classList.remove('visible');
            this._updateHud();
        }

        _clearCountdownTimers() {
            this.countdownTimers.forEach((t) => clearTimeout(t));
            this.countdownTimers = [];
        }

        _clearAllTargets() {
            this.activeTargetElements.forEach((entry) => entry.el.remove());
            this.activeTargetElements.clear();
            this._clearPreviewTargets();
            this.dom.targetsLayer.innerHTML = '';
        }

        _showOverlay(mode) {
            this.dom.stageOverlay.classList.add('active');
            this.dom.overlayReady.classList.toggle('hidden', mode !== 'ready');
            this.dom.overlayCountdown.classList.toggle('hidden', mode !== 'countdown');
            this.dom.overlayPaused.classList.toggle('hidden', mode !== 'paused');
        }

        _hideOverlay() {
            this.dom.stageOverlay.classList.remove('active');
        }

        _updateStageControlButtons() {
            const isActive = this.state === 'playing' || this.state === 'paused';
            this.dom.btnPauseToggle.disabled = !isActive;
            this.dom.btnRestart.disabled = !(isActive || this.state === 'countdown');
            this.dom.btnStop.disabled = !(isActive || this.state === 'countdown');

            if (this.state === 'paused') {
                this.dom.btnPauseToggle.innerHTML = '<i class="fa-solid fa-play"></i>';
                this.dom.btnPauseToggle.title = '繼續跳舞';
            } else {
                this.dom.btnPauseToggle.innerHTML = '<i class="fa-solid fa-pause"></i>';
                this.dom.btnPauseToggle.title = '暫停';
            }
        }

        /** 狂熱時刻全身大力揮動：額外加分爆噴粒子 */
        _handleBodyGroove(energy) {
            if (this.state !== 'playing') {
                if (this.selectedTutorialMove === 'freestyle' && energy >= 0.72) {
                    this.coach.triggerCelebration(true);
                    this._showCoachFeedback('手舞足蹈達標！');
                    this.audio.playHitSound('PERFECT');
                }
                return;
            }
            if (!this.isInFreestyle) return;

            this.score += 50;
            this.groove = Math.min(100, this.groove + 1.5);
            this._spawnParticlesAt(0.2 + Math.random() * 0.6, 0.2 + Math.random() * 0.6, '#ffbe0b', 10);
            this._showJudgment('FEVER');
            this._updateHud();
        }

        /** 判定擊中某個空間打地鼠靶點 */
        _hitTarget(target, source) {
            if (target.hit || target.missed) return;

            const songTime = this._getCurrentSongTime();
            const absDiff = Math.abs(target.time - songTime);
            // 體感揮動或狂熱時刻給予直覺超順手的判定寬容度
            const bonus = source === 'motion' ? 0.08 : 0.04;

            let judgment = 'GOOD';
            let points = 150;
            let grooveDelta = 3;
            let particleCount = 16;

            if (absDiff <= 0.22 + bonus || target.isFreestyle) {
                judgment = 'PERFECT';
                points = target.isHandsUp ? 360 : 300;
                grooveDelta = 5.5;
                particleCount = target.isHandsUp ? 30 : 24;
            } else if (absDiff <= 0.42 + bonus) {
                judgment = 'GREAT';
                points = 220;
                grooveDelta = 4;
                particleCount = 18;
            }

            target.hit = true;
            const entry = this.activeTargetElements.get(target.id);
            if (entry) {
                entry.el.classList.add('target-hit');
                setTimeout(() => entry.el.remove(), 250);
                this.activeTargetElements.delete(target.id);
            }

            if (judgment === 'PERFECT') this.stats.perfect++;
            else if (judgment === 'GREAT') this.stats.great++;
            else this.stats.good++;

            this.combo++;
            if (this.combo > this.maxCombo) this.maxCombo = this.combo;

            const comboMultiplier = 1 + Math.min(1.5, Math.floor(this.combo / 8) * 0.25);
            this.score += Math.round(points * comboMultiplier);
            this.groove = Math.min(100, this.groove + grooveDelta);

            if (this.combo >= 10) {
                this.dom.stage.classList.add('fever-mode');
            }
            if (this.combo > 0 && this.combo % 10 === 0) {
                this.coach.triggerCelebration(true);
            } else if (target.isHandsUp) {
                this.coach.triggerCelebration(false);
            }
            if (this.combo > 0 && this.combo % 18 === 0) {
                this.mascot.triggerExcitement(1200);
            }

            this.audio.playHitSound(judgment);
            this._spawnParticlesAt(target.x, target.y, target.color, particleCount);
            this._showJudgment(judgment);
            this._updateHud();
        }

        _showJudgment(type) {
            const el = this.dom.judgmentText;
            const cls = type === 'FEVER' ? 'judge-fever' : 'judge-' + type.toLowerCase();
            el.className = 'judgment-text ' + cls;
            el.textContent = type === 'FEVER' ? 'FEVER +50' : type;
            void el.offsetWidth;
            el.classList.add('show');

            if (this.judgeAnimTimer) clearTimeout(this.judgeAnimTimer);
            this.judgeAnimTimer = setTimeout(() => {
                el.classList.remove('show');
            }, 520);

            if (this.combo >= 2) {
                this.dom.stageComboNum.textContent = String(this.combo);
                this.dom.stageComboBadge.classList.add('visible');
                this.dom.stageComboBadge.classList.remove('bump');
                void this.dom.stageComboBadge.offsetWidth;
                this.dom.stageComboBadge.classList.add('bump');
            } else {
                this.dom.stageComboBadge.classList.remove('visible');
            }
        }

        _updateBodyActivity(bodyEnergy) {
            const bodyPct = Math.min(100, Math.round((bodyEnergy || 0) * 100));
            this.bodyActivityPct = bodyPct;
            if (this.dom.bodyActivityPct) {
                this.dom.bodyActivityPct.textContent = bodyPct + '%';
            }
        }

        _calculateAccuracy() {
            const total = this.stats.perfect + this.stats.great + this.stats.good + this.stats.miss;
            if (total === 0) return 100;
            const weighted = this.stats.perfect * 1 + this.stats.great * 0.78 + this.stats.good * 0.5;
            return (weighted / total) * 100;
        }

        _updateHud() {
            this.dom.hudScore.textContent = String(this.score).padStart(6, '0');
            this.dom.hudCombo.textContent = String(this.combo);
            this.dom.hudAccuracy.textContent = this._calculateAccuracy().toFixed(1) + '%';
            this.dom.hudGrooveFill.style.width = Math.max(0, Math.min(100, this.groove)) + '%';

            this.dom.statPerfect.textContent = String(this.stats.perfect);
            this.dom.statGreat.textContent = String(this.stats.great);
            this.dom.statGood.textContent = String(this.stats.good);
            this.dom.statMiss.textContent = String(this.stats.miss);
        }

        _spawnParticlesAt(normX, normY, color, count) {
            const w = this.dom.fxCanvas.width || 400;
            const h = this.dom.fxCanvas.height || 400;
            const cx = normX * w;
            const cy = normY * h;

            for (let i = 0; i < count; i++) {
                const angle = Math.random() * Math.PI * 2;
                const speed = 2 + Math.random() * 6.5;
                this.particles.push({
                    x: cx,
                    y: cy,
                    vx: Math.cos(angle) * speed,
                    vy: Math.sin(angle) * speed,
                    size: 3 + Math.random() * 5,
                    color: i % 3 === 0 ? '#ffffff' : color,
                    life: 1.0,
                    decay: 0.025 + Math.random() * 0.025
                });
            }
        }

        _resizeCanvases() {
            const rect = this.dom.stage.getBoundingClientRect();
            const w = Math.max(260, Math.floor(rect.width));
            const h = Math.max(320, Math.floor(rect.height));

            [this.dom.cameraCanvas, this.dom.fxCanvas].forEach((canvas) => {
                if (canvas.width !== w || canvas.height !== h) {
                    canvas.width = w;
                    canvas.height = h;
                }
            });

            // 同步更新場上靶點直徑尺寸以適應 RWD 視窗縮放
            this.activeTargetElements.forEach((entry) => {
                const sz = this._computeTargetPixelSize(entry.target.radius);
                entry.el.style.setProperty('--target-size', sz + 'px');
            });
            this.previewElements.forEach((item) => {
                const sz = this._computeTargetPixelSize(item.pad.radius);
                item.el.style.setProperty('--target-size', sz + 'px');
            });
        }

        _startRenderLoop() {
            const tick = (nowMs) => {
                this._renderBackgroundAndMotion(nowMs);
                if (this.state === 'playing') {
                    this._updateSpatialTargets();
                } else if (this.detector.isActive && this.previewElements.length > 0) {
                    this._checkPreviewMotionHits();
                }
                this._renderParticles();
                requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        }

        _renderBackgroundAndMotion(nowMs) {
            const canvas = this.dom.cameraCanvas;
            const ctx = this.cameraCtx;
            const w = canvas.width;
            const h = canvas.height;
            ctx.clearRect(0, 0, w, h);

            const hasCamera = this.detector.processAndRender(ctx, w, h, nowMs);

            if (!hasCamera) {
                const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.65);
                grad.addColorStop(0, 'rgba(20, 30, 74, 0.92)');
                grad.addColorStop(1, 'rgba(6, 9, 24, 0.98)');
                ctx.fillStyle = grad;
                ctx.fillRect(0, 0, w, h);
            }

            // 疊加底部輕柔音訊頻譜律動氛圍
            const freqData = this.audio.getFrequencyData();
            const barCount = 28;
            const barW = w / barCount;
            for (let i = 0; i < barCount; i++) {
                let amp = 0.06 + 0.04 * Math.sin(nowMs * 0.004 + i * 0.5);
                if (freqData && this.state === 'playing') {
                    amp = Math.max(amp, freqData[i % freqData.length] / 255);
                }
                const barH = amp * h * 0.16;
                ctx.fillStyle = i % 2 === 0 ? '#00f0ff' : '#ff2e93';
                ctx.globalAlpha = hasCamera ? 0.14 : 0.22;
                ctx.fillRect(i * barW + 2, h - barH, Math.max(2, barW - 4), barH);
            }
            ctx.globalAlpha = 1;
        }

        /** 待機教學時若開啟鏡頭，手腳揮到右側預覽圓圈上也能立即觸發「拍到了！」回饋 */
        _checkPreviewMotionHits() {
            const threshold = this.detector.getTriggerThreshold();
            this.previewElements.forEach((item) => {
                const ratio = this.detector.getRegionMotionRatio(item.pad.x, item.pad.y, item.pad.radius);
                const charging = ratio >= threshold * 0.45;
                item.el.classList.toggle('motion-charging', charging);
                if (ratio >= threshold && !item.cooldown) {
                    item.cooldown = true;
                    this._spawnParticlesAt(item.pad.x, item.pad.y, item.pad.color, 20);
                    this.coach.triggerCelebration(false);
                    this._showCoachFeedback('拍到了！超直覺');
                    this.audio.playHitSound('PERFECT');
                    setTimeout(() => { item.cooldown = false; }, 550);
                }
            });
        }

        /** 遊戲主迴圈：生成打地鼠式空間靶點、驅動縮圈倒數、即時偵測手腳/身體是否揮進靶點圓區 */
        _updateSpatialTargets() {
            // YouTube 模式緩衝或暫停中時先暫停推進時間，避免還沒聽到音樂就瘋狂跳 MISS
            if (this.currentTrack.isYouTube && !this.ytEngine.isActivelyPlaying()) {
                return;
            }
            const songTime = this._getCurrentSongTime();
            const duration = this.currentTrack.duration;
            this.dom.songProgressFill.style.width = Math.min(100, (songTime / duration) * 100) + '%';

            // 檢查狂熱打地鼠時刻
            const nowFreestyle = this.freestyleSections.some((s) => songTime >= s.start - 0.3 && songTime <= s.end);
            if (nowFreestyle !== this.isInFreestyle) {
                this.isInFreestyle = nowFreestyle;
                this.dom.stage.classList.toggle('freestyle-active', nowFreestyle);
                this.dom.freestyleBanner.classList.toggle('hidden', !nowFreestyle);
                if (nowFreestyle) {
                    this.coach.setMove('freestyle');
                    this.lastLeadMoveId = 'freestyle';
                    this._setCoachStatusTag('狂熱打地鼠！', true);
                } else {
                    this._setCoachStatusTag('3D 即時領舞', true);
                }
            }

            // 靶點提早出現並縮圈的時間（speedMultiplier 越小，給玩家反應的時間越長）
            const approachTime = 1.65 / this.speedMultiplier;
            const missAfter = 0.58;
            const motionThreshold = this.detector.getTriggerThreshold();

            // 讓左側 3D 教練提前同步示範即將亮起的靶點動作
            if (!this.isInFreestyle) {
                let upcomingMove = null;
                for (let i = 0; i < this.targets.length; i++) {
                    const t = this.targets[i];
                    if (t.hit || t.missed) continue;
                    const dt = t.time - songTime;
                    if (dt >= -0.1 && dt <= approachTime * 0.72) {
                        upcomingMove = t.moveType;
                        break;
                    }
                    if (dt > approachTime * 0.72) break;
                }
                if (upcomingMove && upcomingMove !== this.lastLeadMoveId) {
                    this.lastLeadMoveId = upcomingMove;
                    this.coach.setMove(upcomingMove);
                }
            }

            for (let i = 0; i < this.targets.length; i++) {
                const target = this.targets[i];
                if (target.hit || target.missed) continue;

                const timeUntilHit = target.time - songTime;

                // 超過停留時間未拍擊 -> MISS
                if (timeUntilHit < -missAfter) {
                    target.missed = true;
                    const entry = this.activeTargetElements.get(target.id);
                    if (entry) {
                        entry.el.classList.add('target-miss');
                        setTimeout(() => entry.el.remove(), 240);
                        this.activeTargetElements.delete(target.id);
                    }
                    this.stats.miss++;
                    this.combo = 0;
                    this.groove = Math.max(0, this.groove - 5);
                    this.dom.stage.classList.remove('fever-mode');
                    this.audio.playHitSound('MISS');
                    this._showJudgment('MISS');
                    this._updateHud();
                    continue;
                }

                // 進入出現視窗 -> 生成打地鼠圓形靶點
                if (timeUntilHit <= approachTime) {
                    let entry = this.activeTargetElements.get(target.id);
                    if (!entry) {
                        const el = document.createElement('div');
                        let cls = 'spatial-target';
                        if (target.isHandsUp) cls += ' is-handsup';
                        if (target.isFreestyle) cls += ' is-freestyle';
                        el.className = cls;
                        el.style.left = (target.x * 100) + '%';
                        el.style.top = (target.y * 100) + '%';
                        el.style.setProperty('--t-color', target.color);
                        el.style.setProperty('--target-size', this._computeTargetPixelSize(target.radius) + 'px');
                        el.innerHTML = `
                            <div class="target-approach-ring"></div>
                            <div class="target-motion-ring"></div>
                            <i class="fa-solid ${target.icon}"></i>
                            <span class="target-label">${this._escapeHtml(target.label)}</span>
                        `;
                        // 支援直接用手/滑鼠點擊拍擊
                        el.addEventListener('pointerdown', (e) => {
                            e.preventDefault();
                            this._hitTarget(target, 'touch');
                        });
                        this.dom.targetsLayer.appendChild(el);
                        entry = {
                            el,
                            ring: el.querySelector('.target-approach-ring'),
                            target
                        };
                        this.activeTargetElements.set(target.id, entry);
                    }

                    // 驅動縮圈倒數節拍環
                    const progress = Math.max(0, Math.min(1.25, 1 - (timeUntilHit / approachTime)));
                    const ringScale = Math.max(0.88, 2.05 - progress * 1.05);
                    entry.ring.style.transform = `scale(${ringScale.toFixed(3)})`;
                    entry.ring.style.opacity = timeUntilHit <= 0.12 ? '1' : '0.82';

                    // 即時體感偵測：只要圓圈亮起且接近節拍，玩家手腳揮進該區域立即砰！擊中得分！
                    if (this.detector.isActive && timeUntilHit <= approachTime * 0.58) {
                        const motionRatio = this.detector.getRegionMotionRatio(target.x, target.y, target.radius);
                        entry.el.classList.toggle('motion-charging', motionRatio >= motionThreshold * 0.45);
                        if (motionRatio >= motionThreshold) {
                            this._hitTarget(target, 'motion');
                        }
                    }
                }
            }

            if (songTime >= duration) {
                this._finishGame();
            }
        }

        _renderParticles() {
            const ctx = this.fxCtx;
            const w = this.dom.fxCanvas.width;
            const h = this.dom.fxCanvas.height;
            ctx.clearRect(0, 0, w, h);

            for (let i = this.particles.length - 1; i >= 0; i--) {
                const p = this.particles[i];
                p.x += p.vx;
                p.y += p.vy;
                p.vy += 0.1;
                p.life -= p.decay;
                if (p.life <= 0) {
                    this.particles.splice(i, 1);
                    continue;
                }
                ctx.save();
                ctx.globalAlpha = p.life;
                ctx.fillStyle = p.color;
                ctx.shadowColor = p.color;
                ctx.shadowBlur = 14;
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
        }

        _loadBestScores() {
            try {
                const raw = localStorage.getItem(BEST_SCORE_STORAGE_KEY);
                return raw ? JSON.parse(raw) : {};
            } catch (_) {
                return {};
            }
        }

        _saveBestScores() {
            try {
                localStorage.setItem(BEST_SCORE_STORAGE_KEY, JSON.stringify(this.bestScores));
            } catch (_) {
                // 忽略私密瀏覽限制
            }
        }

        /** 取得目前舞臺所有發光靶點快照（供拍照／錄影合成畫布使用） */
        _getTargetsSnapshot() {
            const list = [];
            if (this.state === 'playing') {
                this.activeTargetElements.forEach((entry) => {
                    const t = entry.target;
                    const scaleMatch = entry.ring && entry.ring.style.transform
                        ? entry.ring.style.transform.match(/scale\(([^)]+)\)/)
                        : null;
                    list.push({
                        x: t.x,
                        y: t.y,
                        radius: t.radius,
                        color: t.color,
                        label: t.label,
                        ringScale: scaleMatch ? Number(scaleMatch[1]) : 1.1
                    });
                });
            } else {
                this.previewElements.forEach((item) => {
                    list.push({
                        x: item.pad.x,
                        y: item.pad.y,
                        radius: item.pad.radius,
                        color: item.pad.color,
                        label: item.pad.label,
                        ringScale: 1.0
                    });
                });
            }
            return list;
        }

        /** 一鍵拍照（含快門音效、白光閃爍與 Toast 提示） */
        snapPhoto() {
            this.audio.playShutterSound();
            if (this.dom.shutterFlash) {
                this.dom.shutterFlash.classList.remove('flash-go');
                void this.dom.shutterFlash.offsetWidth;
                this.dom.shutterFlash.classList.add('flash-go');
            }
            this.mediaStudio.capturePhoto();
            this._showToast('已拍照留念！點「相簿」立即查看下載', 'fa-camera-retro');
        }

        /** 開始或停止錄影 */
        toggleRecording() {
            if (this.mediaStudio.isRecording) {
                this.mediaStudio.stopRecording();
                return;
            }
            try {
                this.mediaStudio.startRecording();
                this._showToast('開始錄影中！跳完再按一次停止', 'fa-circle-dot');
            } catch (err) {
                this._showToast(err.message, 'fa-triangle-exclamation');
            }
        }

        _updateRecordingUI(isRecording, durText) {
            this.dom.btnRecordToggle.classList.toggle('recording-active', isRecording);
            this.dom.btnRecordToggle.setAttribute('aria-pressed', String(isRecording));
            this.dom.recIndicator.classList.toggle('hidden', !isRecording);
            this.dom.recTimerText.textContent = durText || '00:00';

            if (isRecording) {
                this.dom.recordBtnLabel.textContent = durText;
                this.dom.recordBtnLabel.classList.remove('hidden');
                this.dom.btnRecordToggle.title = '停止錄影 (' + durText + ')';
            } else {
                this.dom.recordBtnLabel.textContent = '';
                this.dom.recordBtnLabel.classList.add('hidden');
                this.dom.btnRecordToggle.title = '開始或停止錄製跳舞影片';
            }
        }

        openGallery() {
            this._renderGallery();
            this.dom.galleryModal.classList.remove('hidden');
        }

        _updateGalleryBadge(count) {
            this.dom.galleryCountBadge.textContent = String(count);
            this.dom.galleryCountBadge.classList.toggle('hidden', count <= 0);
            this.dom.btnClearGallery.classList.toggle('hidden', count <= 0);
        }

        _renderGallery() {
            const items = this.mediaStudio.getItems();
            this.dom.galleryEmpty.classList.toggle('hidden', items.length > 0);
            this.dom.galleryGrid.classList.toggle('hidden', items.length === 0);
            this.dom.galleryGrid.innerHTML = '';

            items.forEach((item) => {
                const card = document.createElement('div');
                card.className = 'media-item-card';

                const isVideo = item.type === 'video';
                const previewHtml = isVideo
                    ? `<video src="${item.url}" controls playsinline></video>`
                    : `<img src="${item.url}" alt="${this._escapeHtml(item.songName)} 紀念照片">`;

                const pillText = isVideo
                    ? `<i class="fa-solid fa-film"></i> 影片 ${this._escapeHtml(item.durationText || '')}`
                    : `<i class="fa-solid fa-camera"></i> 照片`;

                card.innerHTML = `
                    <div class="media-preview-box">
                        ${previewHtml}
                        <span class="media-type-pill ${isVideo ? 'is-video' : ''}">${pillText}</span>
                    </div>
                    <div class="media-item-footer">
                        <div class="media-meta">
                            <strong>${this._escapeHtml(item.songName)} · ${String(item.score).padStart(6, '0')} 分</strong>
                            <span><i class="fa-regular fa-clock"></i> ${this._escapeHtml(item.timeText)}${item.combo ? ` · ${item.combo} 連擊` : ''}</span>
                        </div>
                        <div class="media-actions">
                            <a href="${item.url}" download="${this._escapeHtml(item.filename)}" class="media-act-btn" title="下載收藏" aria-label="下載收藏">
                                <i class="fa-solid fa-download"></i>
                            </a>
                            <button type="button" class="media-act-btn act-del" data-del-id="${item.id}" title="刪除" aria-label="刪除">
                                <i class="fa-solid fa-trash-can"></i>
                            </button>
                        </div>
                    </div>
                `;

                card.querySelector('[data-del-id]').addEventListener('click', () => {
                    const remaining = this.mediaStudio.removeItem(item.id);
                    this._updateGalleryBadge(remaining.length);
                    this._renderGallery();
                });

                this.dom.galleryGrid.appendChild(card);
            });
        }

        _showToast(message, iconClass) {
            if (!this.dom.toastBanner) return;
            const cls = iconClass || 'fa-circle-info';
            this.dom.toastIcon.className = cls.includes('fa-brands') || cls.includes('fa-regular') || cls.includes('fa-solid')
                ? cls
                : 'fa-solid ' + cls;
            this.dom.toastText.textContent = message;
            this.dom.toastBanner.classList.remove('hidden');
            if (this.toastTimer) clearTimeout(this.toastTimer);
            this.toastTimer = setTimeout(() => {
                this.dom.toastBanner.classList.add('hidden');
            }, 2600);
        }

        _escapeHtml(str) {
            return String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        window.motionDanceGame = new MotionDanceGame();
    });
})();
