/**
 * Motion Dance Machine — 主遊戲與 3D 領舞教學控制引擎
 * 整合 Three.js 3D 霓虹小人舞蹈教練、全身手舞足蹈體感偵測、
 * 雙手舉高大招、自由狂熱舞動時刻、粒子頻譜視覺與結算紀錄。
 */
(function () {
    'use strict';

    const LANE_ICONS = [
        'fa-arrow-left',
        'fa-arrow-down',
        'fa-arrow-up',
        'fa-arrow-right'
    ];

    const LANE_COLORS = ['#ff2e93', '#00f0ff', '#39ff14', '#ffbe0b'];

    // 鍵盤對應軌道（支援標準音遊 D F J K 以及四方向鍵）
    const KEY_TO_LANE = {
        KeyD: 0,
        ArrowLeft: 0,
        KeyF: 1,
        ArrowDown: 1,
        KeyJ: 2,
        ArrowUp: 2,
        KeyK: 3,
        ArrowRight: 3
    };

    const BEST_SCORE_STORAGE_KEY = 'motion_dance_machine_best_scores_v1';

    class MotionDanceGame {
        constructor() {
            this.audio = new window.MotionDanceAudio();
            this.tracks = this.audio.getBuiltinTracks().slice();
            this.selectedTrackIndex = 0;
            this.currentTrack = this.tracks[0];

            // 遊戲運行狀態：'idle' | 'countdown' | 'playing' | 'paused' | 'finished'
            this.state = 'idle';
            this.direction = 'down';
            this.speedMultiplier = 1.0;

            this.notes = [];
            this.freestyleSections = [];
            this.isInFreestyle = false;
            this.activeNoteElements = new Map();

            this.score = 0;
            this.combo = 0;
            this.maxCombo = 0;
            this.groove = 50;
            this.bodyActivityPct = 0;
            this.stats = { perfect: 0, great: 0, good: 0, miss: 0 };
            this.bestScores = this._loadBestScores();

            // 教學模式追蹤
            this.selectedTutorialMove = null;
            this.lastLeadMoveId = 'idle';
            this.coachFeedbackTimer = null;

            // 粒子特效與計時器
            this.particles = [];
            this.countdownTimers = [];
            this.judgeAnimTimer = null;
            this.laneFlashTimers = [null, null, null, null];
            this.zoneFlashTimers = [null, null, null, null];

            this._cacheDom();
            this.mascot = new window.MotionDanceMascot(this.dom.mascotWidget);

            // 初始化 3D 霓虹小人舞蹈教練
            this.coach = new window.MotionDanceCoach3D({
                container: this.dom.coachViewport,
                onMoveChange: (move) => this._renderCoachCue(move)
            });

            // 初始化全身手舞足蹈體感偵測器
            this.detector = new window.MotionDanceDetector({
                video: this.dom.cameraVideo,
                onLaneTrigger: (lane) => this._handleLaneInput(lane, 'motion'),
                onBodyGroove: (energy) => this._handleBodyGroove(energy),
                onEnergyUpdate: (energies, bodyEnergy) => this._updateZoneMeters(energies, bodyEnergy)
            });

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
                btnCoachDemo: $('btn-coach-demo'),
                coachDemoLabel: $('coach-demo-label'),
                moveChips: Array.from(document.querySelectorAll('.move-chip')),

                judgmentText: $('judgment-text'),
                stageComboBadge: $('stage-combo-badge'),
                stageComboNum: $('stage-combo-num'),

                btnCameraToggle: $('btn-camera-toggle'),
                btnOverlayCamera: $('btn-overlay-camera'),
                btnSoundToggle: $('btn-sound-toggle'),
                btnHelp: $('btn-help'),
                btnStartGame: $('btn-start-game'),
                btnResumeGame: $('btn-resume-game'),
                btnRestartFromPause: $('btn-restart-from-pause'),
                btnHandsUp: $('btn-hands-up'),
                btnPauseToggle: $('btn-pause-toggle'),
                btnRestart: $('btn-restart'),
                btnStop: $('btn-stop'),
                btnDirectionToggle: $('btn-direction-toggle'),
                directionLabel: $('direction-label'),

                trackList: $('track-list'),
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
                toggleZoneLayout: $('toggle-zone-layout'),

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

                mascotWidget: $('mascot-widget'),

                laneNotes: [0, 1, 2, 3].map((i) => $('lane-notes-' + i)),
                lanes: Array.from(document.querySelectorAll('.lane')),
                receptors: Array.from(document.querySelectorAll('.receptor')),
                motionZones: Array.from(document.querySelectorAll('.motion-zone')),
                zoneFills: [0, 1, 2, 3].map((i) => $('zone-fill-' + i))
            };

            this.cameraCtx = this.dom.cameraCanvas.getContext('2d');
            this.fxCtx = this.dom.fxCanvas.getContext('2d');
        }

        _bindEvents() {
            // 攝影機開關
            const handleCameraClick = () => this.toggleCamera();
            this.dom.btnCameraToggle.addEventListener('click', handleCameraClick);
            this.dom.btnOverlayCamera.addEventListener('click', handleCameraClick);

            // 音效靜音開關
            this.dom.btnSoundToggle.addEventListener('click', () => {
                const nextMuted = !this.audio.muted;
                this.audio.setMuted(nextMuted);
                this.dom.btnSoundToggle.setAttribute('aria-pressed', String(!nextMuted));
                this.dom.btnSoundToggle.innerHTML = nextMuted
                    ? '<i class="fa-solid fa-volume-xmark"></i><span class="btn-label">已靜音</span>'
                    : '<i class="fa-solid fa-volume-high"></i><span class="btn-label">音效</span>';
            });

            // 3D 小人教練控制：慢速教學 / 360° 環繞 / 6 大招點學 / 連跳示範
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

            this.dom.moveChips.forEach((chip) => {
                chip.addEventListener('click', () => {
                    const moveId = chip.dataset.move;
                    this._stopCoachDemoUI();
                    this.selectedTutorialMove = moveId;
                    this.coach.setMove(moveId);
                    this._highlightTutorialTargets(moveId);
                    if (this.state !== 'playing') {
                        this.dom.stage.classList.add('tutorial-preview-zones');
                        this._setCoachStatusTag('示範教學中', false);
                    }
                });
            });

            this.dom.btnCoachDemo.addEventListener('click', () => {
                if (this.coach.isAutoDemoRunning()) {
                    this._stopCoachDemoUI();
                    this.coach.setMove('idle');
                    this._highlightTutorialTargets('idle');
                    this.dom.stage.classList.remove('tutorial-preview-zones');
                } else {
                    if (this.state === 'playing') this.pauseGame();
                    this.coach.startAutoDemo();
                    this.dom.btnCoachDemo.classList.add('running');
                    this.dom.btnCoachDemo.setAttribute('aria-pressed', 'true');
                    this.dom.coachDemoLabel.textContent = '停止 3D 教練連跳教學';
                    this.dom.stage.classList.add('tutorial-preview-zones');
                    this._setCoachStatusTag('連續示範中', false);
                }
            });

            // 開始 / 暫停 / 繼續 / 重玩 / 結束 / 雙手舉高大招按鈕
            this.dom.btnStartGame.addEventListener('click', () => this.startGame());
            this.dom.btnResumeGame.addEventListener('click', () => this.resumeGame());
            this.dom.btnRestartFromPause.addEventListener('click', () => this.startGame());
            this.dom.btnHandsUp.addEventListener('pointerdown', (e) => {
                e.preventDefault();
                this._triggerHandsUpAction('touch');
            });
            this.dom.btnPauseToggle.addEventListener('click', () => {
                if (this.state === 'playing') this.pauseGame();
                else if (this.state === 'paused') this.resumeGame();
            });
            this.dom.btnRestart.addEventListener('click', () => this.startGame());
            this.dom.btnStop.addEventListener('click', () => this.stopGame());

            // 切換下落 / 上升方向
            this.dom.btnDirectionToggle.addEventListener('click', () => {
                this.direction = this.direction === 'down' ? 'up' : 'down';
                this.dom.stage.classList.toggle('direction-down', this.direction === 'down');
                this.dom.stage.classList.toggle('direction-up', this.direction === 'up');
                this.detector.setDirection(this.direction);
                this.dom.directionLabel.textContent = this.direction === 'down' ? '下落模式' : '上升模式';
            });

            // 體感靈敏度滑桿
            this.dom.sensitivitySlider.addEventListener('input', (e) => {
                const val = Number(e.target.value);
                this.dom.sensitivityValue.textContent = val + '%';
                this.detector.setSensitivity(val);
            });

            // 音符流速滑桿
            this.dom.speedSlider.addEventListener('input', (e) => {
                this.speedMultiplier = Number(e.target.value);
                this.dom.speedValue.textContent = this.speedMultiplier.toFixed(1) + 'x';
            });

            // 鏡像翻轉與四肢方位佈局切換
            this.dom.toggleMirror.addEventListener('change', (e) => {
                this.detector.setMirror(e.target.checked);
            });

            this.dom.toggleZoneLayout.addEventListener('change', (e) => {
                const isCorners = e.target.checked;
                this.dom.stage.classList.toggle('layout-corners', isCorners);
                this.detector.setLayoutMode(isCorners ? 'corners' : 'lanes');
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
                    this.dom.customAudioText.textContent = '已載入：' + customTrack.name;
                    this.dom.customBpmRow.classList.remove('hidden');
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

            // 四個判定按鈕觸控與滑鼠點擊
            this.dom.receptors.forEach((btn) => {
                const lane = Number(btn.dataset.lane);
                btn.addEventListener('pointerdown', (e) => {
                    e.preventDefault();
                    this._handleLaneInput(lane, 'touch');
                });
            });

            // 鍵盤操作（D F J K / 方向鍵 / 空白鍵雙手舉高 / P 鍵暫停）
            window.addEventListener('keydown', (e) => {
                if (e.repeat) return;
                if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
                    return;
                }
                if (e.target === this.dom.mascotWidget) {
                    return;
                }

                if (e.code === 'Escape') {
                    this._closeModals();
                    if (this.state === 'playing') this.pauseGame();
                    return;
                }

                if (e.code === 'KeyP' && (this.state === 'playing' || this.state === 'paused')) {
                    e.preventDefault();
                    if (this.state === 'playing') this.pauseGame();
                    else this.resumeGame();
                    return;
                }

                // 空白鍵：雙手舉高狂歡跳！
                if (e.code === 'Space') {
                    e.preventDefault();
                    this._triggerHandsUpAction('keyboard');
                    return;
                }

                const lane = KEY_TO_LANE[e.code];
                if (lane !== undefined) {
                    e.preventDefault();
                    this._handleLaneInput(lane, 'keyboard');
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

            [this.dom.resultModal, this.dom.helpModal].forEach((modal) => {
                modal.addEventListener('click', (e) => {
                    if (e.target === modal) modal.classList.add('hidden');
                });
            });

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

        _closeModals() {
            this.dom.resultModal.classList.add('hidden');
            this.dom.helpModal.classList.add('hidden');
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

        /** 更新 3D 教練口訣卡片與點選中按鈕高亮 */
        _renderCoachCue(move) {
            this.dom.coachMoveIcon.className = 'fa-solid ' + (move.icon || 'fa-child-reaching');
            this.dom.coachMoveIcon.style.color = move.hex || '#00f0ff';
            this.dom.coachMoveName.textContent = move.name;
            this.dom.coachMoveCue.textContent = move.cue;

            this.dom.moveChips.forEach((chip) => {
                chip.classList.toggle('active', chip.dataset.move === move.id);
            });

            if (this.coach.isAutoDemoRunning()) {
                this._highlightTutorialTargets(move.id);
            }
        }

        /** 在體感舞台點亮目前教學動作對應的感應熱區 */
        _highlightTutorialTargets(moveId) {
            const moves = window.MotionDanceCoach3D.getMoves();
            const move = moves[moveId] || moves.idle;
            const targets = move.targetZones || [];
            this.dom.motionZones.forEach((zoneEl, idx) => {
                zoneEl.classList.toggle('coach-target', targets.includes(idx));
            });
        }

        /** 教學模式下跟做成功時，於 3D 視窗顯示達標回饋 */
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

        /** 觸發雙手舉高大招（同時擊發左高舉 0 + 右高舉 3，並讓 3D 小人起跳） */
        _triggerHandsUpAction(source) {
            this._handleLaneInput(0, source);
            this._handleLaneInput(3, source);
            if (this.state !== 'playing') {
                this.coach.setMove('handsUp');
                this.coach.triggerCelebration(false);
                this._showCoachFeedback('雙手舉高超帥！');
                this.audio.playHitSound('PERFECT');
            }
        }

        /** 動態產生精選舞曲按鈕清單（全部採用 Font Awesome 圖示） */
        _renderTrackList() {
            this.dom.trackList.innerHTML = '';
            this.tracks.forEach((track, idx) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'track-item' + (idx === this.selectedTrackIndex ? ' selected' : '');
                btn.setAttribute('role', 'radio');
                btn.setAttribute('aria-checked', String(idx === this.selectedTrackIndex));

                const diffClass = 'diff-' + (track.difficulty || 'normal');
                btn.innerHTML = `
                    <div class="track-info">
                        <span class="track-title">
                            <i class="fa-solid ${track.icon || 'fa-music'}"></i>
                            <span>${this._escapeHtml(track.name)}</span>
                        </span>
                        <span class="track-sub">
                            <span>${this._escapeHtml(track.subtitle)}</span>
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

        _selectTrack(index) {
            this.selectedTrackIndex = index;
            this.currentTrack = this.tracks[index];
            this.dom.currentSongName.textContent = this.currentTrack.name;
            this.dom.currentSongBpm.textContent = this.currentTrack.bpm + ' BPM';
            this.dom.bestScoreValue.textContent = (this.bestScores[this.currentTrack.id] || 0).toLocaleString();
            this.coach.setBpm(this.currentTrack.bpm);

            const items = this.dom.trackList.querySelectorAll('.track-item');
            items.forEach((item, i) => {
                const active = i === index;
                item.classList.toggle('selected', active);
                item.setAttribute('aria-checked', String(active));
            });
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
                this.dom.btnCameraToggle.innerHTML = '<i class="fa-solid fa-video"></i><span class="btn-label">體感偵測中</span>';
                this.dom.btnOverlayCamera.innerHTML = '<i class="fa-solid fa-video-slash"></i><span>關閉鏡頭</span>';
                this.dom.cameraStatusPill.className = 'status-pill status-on';
                this.dom.cameraStatusPill.innerHTML = '<i class="fa-solid fa-circle-dot"></i> 偵測中';
                this.dom.inputModeBadge.className = 'mode-badge mode-motion';
                this.dom.inputModeBadge.innerHTML = '<i class="fa-solid fa-child-reaching"></i><span>全身體感 + 鍵盤觸控</span>';
            } else {
                this.dom.btnCameraToggle.innerHTML = '<i class="fa-solid fa-video"></i><span class="btn-label">開啟體感鏡頭</span>';
                this.dom.btnOverlayCamera.innerHTML = '<i class="fa-solid fa-camera"></i><span>啟用體感鏡頭</span>';
                this.dom.cameraStatusPill.className = 'status-pill status-off';
                this.dom.cameraStatusPill.innerHTML = '<i class="fa-solid fa-video-slash"></i> 未開啟';
                this.dom.inputModeBadge.className = 'mode-badge';
                this.dom.inputModeBadge.innerHTML = '<i class="fa-solid fa-keyboard"></i><span>鍵盤 / 觸控模式</span>';
            }
        }

        _showCameraAlert(message) {
            this.dom.cameraAlertText.textContent = message;
            this.dom.cameraAlert.classList.remove('hidden');
        }

        _hideCameraAlert() {
            this.dom.cameraAlert.classList.add('hidden');
        }

        /** 開始遊戲（含 3-2-1-GO 倒數與 3D 小人領舞啟動） */
        startGame() {
            this._clearCountdownTimers();
            this._stopCoachDemoUI();
            this.dom.stage.classList.remove('tutorial-preview-zones');
            this._highlightTutorialTargets('idle');

            this.audio.ensureContext();
            this.audio.stop();
            this._resetGameData();

            this.notes = this.audio.buildBeatmap(this.currentTrack);
            this.freestyleSections = this.notes.freestyleSections || [];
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
                            this.audio.startTrack(this.currentTrack);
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
            this.audio.pause();
            this.coach.setMove('idle');
            this._setCoachStatusTag('已暫停', false);
            this._showOverlay('paused');
            this._updateStageControlButtons();
        }

        resumeGame() {
            if (this.state !== 'paused') return;
            this._stopCoachDemoUI();
            this.state = 'playing';
            this._hideOverlay();
            this._setCoachStatusTag('3D 即時領舞', true);
            this.audio.resume();
            this._updateStageControlButtons();
        }

        stopGame() {
            this._clearCountdownTimers();
            this.audio.stop();
            this.state = 'idle';
            this.isInFreestyle = false;
            this._clearAllNoteElements();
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
            this._clearAllNoteElements();
            this.dom.stage.classList.remove('fever-mode', 'freestyle-active');
            this.dom.freestyleBanner.classList.add('hidden');
            this._updateStageControlButtons();

            // 3D 教練與左下角吉祥物一起慶祝演出完成！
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
            let comment = '再跳一次更順手！';
            if (acc >= 96 && this.stats.miss === 0) {
                rank = 'S+';
                comment = '傳奇舞王！';
            } else if (acc >= 90) {
                rank = 'S';
                comment = '超級舞動大師！';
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
            this._clearAllNoteElements();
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

        _clearAllNoteElements() {
            this.activeNoteElements.forEach((el) => el.remove());
            this.activeNoteElements.clear();
            this.dom.laneNotes.forEach((container) => {
                container.innerHTML = '';
            });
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
                this.dom.btnPauseToggle.innerHTML = '<i class="fa-solid fa-play"></i><span>繼續</span>';
            } else {
                this.dom.btnPauseToggle.innerHTML = '<i class="fa-solid fa-pause"></i><span>暫停</span>';
            }
        }

        /** 處理全身手舞足蹈狂熱時刻的「全身大活動量」獎勵 */
        _handleBodyGroove(energy) {
            if (this.state !== 'playing') {
                // 教學模式下若正在學「手舞足蹈」，全身動起來立即誇獎達標！
                if (this.selectedTutorialMove === 'freestyle' && energy >= 0.72) {
                    this.coach.triggerCelebration(true);
                    this._showCoachFeedback('手舞足蹈達標！');
                    this.audio.playHitSound('PERFECT');
                }
                return;
            }

            if (!this.isInFreestyle) return;

            // 狂熱時刻全身大幅揮動自動掃擊最接近的狂熱音符 + 額外狂歡加分！
            const songTime = this.audio.getSongTime();
            let hitAny = false;
            for (let i = 0; i < this.notes.length; i++) {
                const n = this.notes[i];
                if (!n.isFreestyle || n.hit || n.missed) continue;
                if (Math.abs(n.time - songTime) <= 0.34) {
                    this._scoreHitNote(n, 'PERFECT', 320, 4.5, 22);
                    hitAny = true;
                    break;
                }
            }

            if (!hitAny) {
                this.score += 60;
                this.groove = Math.min(100, this.groove + 1.5);
                this._spawnHitParticles(Math.floor(Math.random() * 4), 10);
                this._showJudgment('FEVER');
                this._updateHud();
            }
        }

        /** 處理單一軌道的輸入（來源可為 'motion' | 'keyboard' | 'touch'） */
        _handleLaneInput(lane, source) {
            this._flashLaneVisual(lane, source === 'motion');

            // 待機教學模式：玩家跟著 3D 教練做出動作時立刻給予動作回饋與示範！
            if (this.state !== 'playing') {
                this._spawnHitParticles(lane, 10);
                const moveId = window.MotionDanceCoach3D.getMoveByLane(lane);

                if (this.selectedTutorialMove) {
                    const moves = window.MotionDanceCoach3D.getMoves();
                    const curMove = moves[this.selectedTutorialMove];
                    if (curMove && curMove.targetZones && curMove.targetZones.includes(lane)) {
                        this.coach.triggerCelebration(false);
                        this._showCoachFeedback('動作達標！PERFECT');
                        this.audio.playHitSound('PERFECT');
                    }
                } else {
                    // 未鎖定教學動作時，3D 小人即時跟著你的手勢同步起舞！
                    this.coach.setMove(moveId);
                }
                return;
            }

            const songTime = this.audio.getSongTime();
            const bonus = source === 'motion' ? 0.038 : 0;
            const perfectWin = 0.08 + bonus;
            const greatWin = 0.145 + bonus;
            const goodWin = 0.22 + bonus;

            // 狂熱時刻中按任意軌道也能擊中任何即將到達的狂熱音符，讓手舞足蹈更暢快！
            let candidate = null;
            let bestDiff = Infinity;

            for (let i = 0; i < this.notes.length; i++) {
                const n = this.notes[i];
                if (n.hit || n.missed) continue;
                const laneMatches = n.lane === lane || (this.isInFreestyle && n.isFreestyle);
                if (!laneMatches) continue;
                const diff = Math.abs(n.time - songTime);
                if (diff < bestDiff) {
                    bestDiff = diff;
                    candidate = n;
                }
                if (n.time > songTime + goodWin) break;
            }

            if (!candidate || bestDiff > goodWin) {
                return;
            }

            let judgment = 'GOOD';
            let points = 130;
            let grooveDelta = 2.5;
            let particleCount = 15;

            if (bestDiff <= perfectWin) {
                judgment = 'PERFECT';
                points = candidate.isHandsUp ? 360 : 300;
                grooveDelta = 5;
                particleCount = candidate.isHandsUp ? 32 : 24;
            } else if (bestDiff <= greatWin) {
                judgment = 'GREAT';
                points = 210;
                grooveDelta = 3.5;
                particleCount = 18;
            }

            this._scoreHitNote(candidate, judgment, points, grooveDelta, particleCount);
        }

        _scoreHitNote(note, judgment, points, grooveDelta, particleCount) {
            note.hit = true;
            const el = this.activeNoteElements.get(note.id);
            if (el) {
                el.classList.add('note-hit');
                setTimeout(() => el.remove(), 210);
                this.activeNoteElements.delete(note.id);
            }

            if (judgment === 'PERFECT') this.stats.perfect++;
            else if (judgment === 'GREAT') this.stats.great++;
            else this.stats.good++;

            this.combo++;
            if (this.combo > this.maxCombo) {
                this.maxCombo = this.combo;
            }

            const comboMultiplier = 1 + Math.min(1.5, Math.floor(this.combo / 10) * 0.25);
            this.score += Math.round(points * comboMultiplier);
            this.groove = Math.min(100, this.groove + grooveDelta);

            if (this.combo >= 12) {
                this.dom.stage.classList.add('fever-mode');
            }
            if (this.combo > 0 && this.combo % 12 === 0) {
                this.coach.triggerCelebration(true);
            } else if (note.isHandsUp) {
                this.coach.triggerCelebration(false);
            }
            if (this.combo > 0 && this.combo % 20 === 0) {
                this.mascot.triggerExcitement(1200);
            }

            this.audio.playHitSound(judgment);
            this._triggerReceptorShockwave(note.lane);
            this._spawnHitParticles(note.lane, particleCount);
            this._showJudgment(judgment);
            this._updateHud();
        }

        _flashLaneVisual(lane, fromMotion) {
            const laneEl = this.dom.lanes[lane];
            const receptorEl = this.dom.receptors[lane];
            const zoneEl = this.dom.motionZones[lane];

            laneEl.classList.add('active');
            receptorEl.classList.add('pressed');

            if (this.laneFlashTimers[lane]) clearTimeout(this.laneFlashTimers[lane]);
            this.laneFlashTimers[lane] = setTimeout(() => {
                laneEl.classList.remove('active');
                receptorEl.classList.remove('pressed');
            }, 135);

            if (fromMotion && zoneEl) {
                zoneEl.classList.add('triggered');
                if (this.zoneFlashTimers[lane]) clearTimeout(this.zoneFlashTimers[lane]);
                this.zoneFlashTimers[lane] = setTimeout(() => {
                    zoneEl.classList.remove('triggered');
                }, 175);
            }
        }

        _triggerReceptorShockwave(lane) {
            const rec = this.dom.receptors[lane];
            rec.classList.remove('hit-pulse');
            void rec.offsetWidth;
            rec.classList.add('hit-pulse');
        }

        _showJudgment(type) {
            const el = this.dom.judgmentText;
            const cls = type === 'FEVER' ? 'judge-fever' : 'judge-' + type.toLowerCase();
            el.className = 'judgment-text ' + cls;
            el.textContent = type === 'FEVER' ? 'FEVER +60' : type;
            void el.offsetWidth;
            el.classList.add('show');

            if (this.judgeAnimTimer) clearTimeout(this.judgeAnimTimer);
            this.judgeAnimTimer = setTimeout(() => {
                el.classList.remove('show');
            }, 560);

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

        _updateZoneMeters(energies, bodyEnergy) {
            for (let i = 0; i < 4; i++) {
                const pct = Math.min(100, Math.round((energies[i] || 0) * 100));
                if (this.dom.zoneFills[i]) {
                    this.dom.zoneFills[i].style.width = pct + '%';
                }
            }
            const bodyPct = Math.min(100, Math.round((bodyEnergy || 0) * 100));
            this.bodyActivityPct = bodyPct;
            if (this.dom.bodyActivityPct) {
                this.dom.bodyActivityPct.textContent = bodyPct + '%';
            }
        }

        _calculateAccuracy() {
            const total = this.stats.perfect + this.stats.great + this.stats.good + this.stats.miss;
            if (total === 0) return 100;
            const weighted = this.stats.perfect * 1 + this.stats.great * 0.75 + this.stats.good * 0.45;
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

        _spawnHitParticles(lane, count) {
            const stageRect = this.dom.stage.getBoundingClientRect();
            const recRect = this.dom.receptors[lane].getBoundingClientRect();
            const cx = recRect.left - stageRect.left + recRect.width * 0.5;
            const cy = recRect.top - stageRect.top + recRect.height * 0.5;
            const color = LANE_COLORS[lane];

            for (let i = 0; i < count; i++) {
                const angle = Math.random() * Math.PI * 2;
                const speed = 1.8 + Math.random() * 5.8;
                this.particles.push({
                    x: cx,
                    y: cy,
                    vx: Math.cos(angle) * speed,
                    vy: Math.sin(angle) * speed - (this.direction === 'down' ? 1.2 : -1.2),
                    size: 2.5 + Math.random() * 4.5,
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
        }

        /** 60fps 主繪製、3D 教練領舞同步與音符迴圈 */
        _startRenderLoop() {
            const tick = (nowMs) => {
                this._renderBackgroundAndMotion(nowMs);
                this._updateAndRenderNotes();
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

            const hasCameraFrame = this.detector.processAndRender(ctx, w, h, nowMs);

            if (!hasCameraFrame) {
                const grad = ctx.createLinearGradient(0, 0, 0, h);
                grad.addColorStop(0, 'rgba(13, 18, 46, 0.92)');
                grad.addColorStop(1, 'rgba(7, 9, 22, 0.98)');
                ctx.fillStyle = grad;
                ctx.fillRect(0, 0, w, h);
            }

            // 疊加即時音訊頻譜視覺化柱狀光束
            const freqData = this.audio.getFrequencyData();
            const barCount = 32;
            const barWidth = w / barCount;

            for (let i = 0; i < barCount; i++) {
                let amp = 0.08 + 0.05 * Math.sin(nowMs * 0.004 + i * 0.45);
                if (freqData && this.state === 'playing') {
                    amp = Math.max(amp, freqData[i % freqData.length] / 255);
                }
                const barH = amp * h * 0.34;
                const color = LANE_COLORS[Math.floor((i / barCount) * 4)];

                ctx.fillStyle = color;
                ctx.globalAlpha = hasCameraFrame ? 0.16 : 0.24;
                const yPos = this.direction === 'down' ? (h - barH) : 0;
                ctx.fillRect(i * barWidth + 2, yPos, Math.max(2, barWidth - 4), barH);
            }
            ctx.globalAlpha = 1;
        }

        _updateAndRenderNotes() {
            if (this.state !== 'playing') return;

            const songTime = this.audio.getSongTime();
            const duration = this.currentTrack.duration;
            const progressPct = Math.min(100, (songTime / duration) * 100);
            this.dom.songProgressFill.style.width = progressPct + '%';

            // 檢查是否正處於「全身手舞足蹈狂熱段」
            const nowFreestyle = this.freestyleSections.some((s) => songTime >= s.start - 0.3 && songTime <= s.end);
            if (nowFreestyle !== this.isInFreestyle) {
                this.isInFreestyle = nowFreestyle;
                this.dom.stage.classList.toggle('freestyle-active', nowFreestyle);
                this.dom.freestyleBanner.classList.toggle('hidden', !nowFreestyle);
                if (nowFreestyle) {
                    this.coach.setMove('freestyle');
                    this.lastLeadMoveId = 'freestyle';
                    this._setCoachStatusTag('手舞足蹈狂熱！', true);
                } else {
                    this._setCoachStatusTag('3D 即時領舞', true);
                }
            }

            // 3D 小人教練提前 0.42 秒預告並領跳下一個舞步！
            if (!this.isInFreestyle) {
                let upcomingMove = null;
                for (let i = 0; i < this.notes.length; i++) {
                    const n = this.notes[i];
                    if (n.hit || n.missed) continue;
                    const dt = n.time - songTime;
                    if (dt >= -0.05 && dt <= 0.48) {
                        upcomingMove = n.moveType || window.MotionDanceCoach3D.getMoveByLane(n.lane);
                        break;
                    }
                    if (dt > 0.48) break;
                }
                if (upcomingMove && upcomingMove !== this.lastLeadMoveId) {
                    this.lastLeadMoveId = upcomingMove;
                    this.coach.setMove(upcomingMove);
                }
            }

            const stageH = this.dom.stage.clientHeight;
            const receptorOffset = 55;
            const travelTime = 1.75 / this.speedMultiplier;
            const missThreshold = 0.24;

            const startY = this.direction === 'down' ? -44 : stageH + 44;
            const targetY = this.direction === 'down' ? (stageH - receptorOffset) : receptorOffset;
            const totalDist = targetY - startY;

            for (let i = 0; i < this.notes.length; i++) {
                const note = this.notes[i];
                if (note.hit || note.missed) continue;

                const timeUntilHit = note.time - songTime;

                if (timeUntilHit < -missThreshold) {
                    note.missed = true;
                    const el = this.activeNoteElements.get(note.id);
                    if (el) {
                        el.remove();
                        this.activeNoteElements.delete(note.id);
                    }
                    this.stats.miss++;
                    this.combo = 0;
                    this.groove = Math.max(0, this.groove - 5.5);
                    this.dom.stage.classList.remove('fever-mode');
                    this.audio.playHitSound('MISS');
                    this._showJudgment('MISS');
                    this._updateHud();
                    continue;
                }

                if (timeUntilHit <= travelTime) {
                    let el = this.activeNoteElements.get(note.id);
                    if (!el) {
                        el = document.createElement('div');
                        let cls = 'dance-note';
                        let iconName = LANE_ICONS[note.lane];
                        if (note.isHandsUp) {
                            cls += ' note-handsup';
                            iconName = 'fa-hands-clapping';
                        } else if (note.isFreestyle) {
                            cls += ' note-freestyle';
                            iconName = 'fa-fire-flame-curved';
                        }
                        el.className = cls;
                        el.innerHTML = `<i class="fa-solid ${iconName}"></i>`;
                        this.dom.laneNotes[note.lane].appendChild(el);
                        this.activeNoteElements.set(note.id, el);
                    }

                    const progress = 1 - (timeUntilHit / travelTime);
                    const currentY = startY + progress * totalDist;
                    el.style.transform = `translate3d(0, ${currentY.toFixed(1)}px, 0)`;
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
                p.vy += 0.12;
                p.life -= p.decay;

                if (p.life <= 0) {
                    this.particles.splice(i, 1);
                    continue;
                }

                ctx.save();
                ctx.globalAlpha = p.life;
                ctx.fillStyle = p.color;
                ctx.shadowColor = p.color;
                ctx.shadowBlur = 12;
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
                // 忽略私密瀏覽儲存限制
            }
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
