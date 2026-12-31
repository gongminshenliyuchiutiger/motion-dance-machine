/**
 * Motion Dance Machine — 舞臺合成拍照與錄影模組（Media Studio）
 * 將底層攝影機/舞臺背景、場上打地鼠霓虹靶點、粒子特效、
 * 以及「Motion Dance Machine」標誌與即時分數／連擊浮水印合成至高畫質畫布，
 * 支援一鍵拍照（PNG 下載）與一鍵錄影（WebM / MP4 影片錄製與預覽下載）。
 */
(function (global) {
    'use strict';

    class MediaStudio {
        constructor(options) {
            this.stageEl = options.stageEl;
            this.cameraCanvas = options.cameraCanvas;
            this.fxCanvas = options.fxCanvas;
            this.getHudState = options.getHudState || function () { return {}; };
            this.getTargetsSnapshot = options.getTargetsSnapshot || function () { return []; };
            this.onMediaAdded = options.onMediaAdded || function () {};
            this.onRecordStateChange = options.onRecordStateChange || function () {};

            this.compCanvas = document.createElement('canvas');
            this.compCtx = this.compCanvas.getContext('2d');

            this.mediaRecorder = null;
            this.recordedChunks = [];
            this.isRecording = false;
            this.recordStartTime = 0;
            this.recordRafId = null;
            this.recordTimerInterval = null;
            this.capturedItems = []; // { id, type: 'photo'|'video', url, filename, timestamp, score, combo }
            this.nextItemId = 1;
            this.watermarkOptions = {
                showFb: true,
                showCopyright: true
            };
        }

        /** 分開設定照片與影片是否顯示 FB 粉絲專頁與 Copyright 浮水印 */
        setWatermarkOptions(opts) {
            if (!opts) return;
            if (typeof opts.showFb === 'boolean') {
                this.watermarkOptions.showFb = opts.showFb;
            }
            if (typeof opts.showCopyright === 'boolean') {
                this.watermarkOptions.showCopyright = opts.showCopyright;
            }
        }

        getWatermarkOptions() {
            return { ...this.watermarkOptions };
        }

        /** 檢查瀏覽器是否支援 Canvas 錄影 */
        isRecordingSupported() {
            return (
                typeof this.compCanvas.captureStream === 'function' &&
                typeof global.MediaRecorder !== 'undefined'
            );
        }

        /** 挑選瀏覽器最合適的錄影 MIME 類型 */
        _pickMimeType() {
            if (typeof global.MediaRecorder === 'undefined') return '';
            const candidates = [
                'video/webm;codecs=vp9',
                'video/webm;codecs=vp8',
                'video/webm',
                'video/mp4'
            ];
            for (let i = 0; i < candidates.length; i++) {
                if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(candidates[i])) {
                    return candidates[i];
                }
            }
            return '';
        }

        /** 將當前舞臺（鏡頭背景 + 靶點 + 粒子 + 分數浮水印）繪製到合成畫布 */
        renderCompositeFrame() {
            const w = Math.max(480, this.cameraCanvas.width || this.stageEl.clientWidth || 720);
            const h = Math.max(360, this.cameraCanvas.height || this.stageEl.clientHeight || 540);
            if (this.compCanvas.width !== w || this.compCanvas.height !== h) {
                this.compCanvas.width = w;
                this.compCanvas.height = h;
            }

            const ctx = this.compCtx;
            ctx.clearRect(0, 0, w, h);

            // 1. 深色霓虹基底 + 攝影機/頻譜畫布
            ctx.fillStyle = '#070a1d';
            ctx.fillRect(0, 0, w, h);
            if (this.cameraCanvas.width > 0 && this.cameraCanvas.height > 0) {
                ctx.drawImage(this.cameraCanvas, 0, 0, w, h);
            }

            // 2. 繪製場上所有打地鼠式發光圓形靶點（含文字與圖示代表光環）
            const targets = this.getTargetsSnapshot();
            targets.forEach((t) => {
                const cx = t.x * w;
                const cy = t.y * h;
                const r = Math.max(26, Math.min(62, Math.min(w, h) * (t.radius || 0.115) * 0.92));

                ctx.save();
                // 縮圈倒數外環
                if (t.ringScale && t.ringScale > 0.9) {
                    ctx.beginPath();
                    ctx.arc(cx, cy, r * t.ringScale, 0, Math.PI * 2);
                    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
                    ctx.lineWidth = 3;
                    ctx.stroke();
                }

                // 靶點發光本體
                const grad = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.25, r * 0.1, cx, cy, r);
                grad.addColorStop(0, 'rgba(255,255,255,0.92)');
                grad.addColorStop(0.38, t.color || '#00f0ff');
                grad.addColorStop(1, 'rgba(8,12,30,0.88)');
                ctx.beginPath();
                ctx.arc(cx, cy, r, 0, Math.PI * 2);
                ctx.fillStyle = grad;
                ctx.shadowColor = t.color || '#00f0ff';
                ctx.shadowBlur = 22;
                ctx.fill();
                ctx.lineWidth = 3.5;
                ctx.strokeStyle = t.color || '#00f0ff';
                ctx.stroke();

                // 靶點位置標籤文字
                ctx.shadowBlur = 8;
                ctx.shadowColor = 'rgba(0,0,0,0.9)';
                ctx.fillStyle = '#ffffff';
                ctx.font = `900 ${Math.round(r * 0.34)}px "Noto Sans TC", sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(t.label || '拍!', cx, cy);
                ctx.restore();
            });

            // 3. 疊加粒子爆裂特效畫布
            if (this.fxCanvas.width > 0 && this.fxCanvas.height > 0) {
                ctx.drawImage(this.fxCanvas, 0, 0, w, h);
            }

            // 4. 霓虹外框與角落街機裝飾線
            ctx.save();
            ctx.strokeStyle = 'rgba(0, 240, 255, 0.55)';
            ctx.lineWidth = 4;
            ctx.strokeRect(2, 2, w - 4, h - 4);
            ctx.restore();

            // 5. 頂部浮水印標籤（品牌名 + 曲目 + 分數 + 連擊）
            const state = this.getHudState();
            ctx.save();
            const pad = 16;
            const barH = 42;
            const gradBar = ctx.createLinearGradient(0, 0, w, 0);
            gradBar.addColorStop(0, 'rgba(8, 12, 32, 0.8)');
            gradBar.addColorStop(1, 'rgba(22, 12, 46, 0.55)');
            ctx.fillStyle = gradBar;
            ctx.fillRect(0, 0, w, barH);

            ctx.font = '900 15px "Orbitron", "Noto Sans TC", sans-serif';
            ctx.fillStyle = '#00f0ff';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText('Motion Dance Machine', pad, barH / 2);

            ctx.font = '700 13px "Orbitron", "Noto Sans TC", sans-serif';
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'right';
            const scoreStr = String(state.score || 0).padStart(6, '0');
            const comboStr = state.combo ? `  |  ${state.combo} COMBO` : '';
            ctx.fillText(`SCORE ${scoreStr}${comboStr}`, w - pad, barH / 2);
            ctx.restore();

            // 6. 底部獨立可開關浮水印（FB 快樂鯉魚秋老虎 / Copyright © Liyuchiutiger Gongminshen）
            const showFb = this.watermarkOptions.showFb;
            const showCopyright = this.watermarkOptions.showCopyright;

            if (showFb || showCopyright) {
                ctx.save();
                const footerH = 38;
                const fy = h - footerH;
                const gradFoot = ctx.createLinearGradient(0, fy, 0, h);
                gradFoot.addColorStop(0, 'rgba(6, 9, 24, 0)');
                gradFoot.addColorStop(1, 'rgba(6, 9, 24, 0.78)');
                ctx.fillStyle = gradFoot;
                ctx.fillRect(0, fy - 12, w, footerH + 12);
                ctx.restore();
            }

            if (showFb) {
                ctx.save();
                const badgeX = 14;
                const badgeY = h - 18;
                // 繪製經典 Facebook 圓形藍底 f 圖示
                ctx.beginPath();
                ctx.arc(badgeX + 10, badgeY, 10, 0, Math.PI * 2);
                ctx.fillStyle = '#1877f2';
                ctx.shadowColor = 'rgba(24, 119, 242, 0.8)';
                ctx.shadowBlur = 10;
                ctx.fill();

                ctx.shadowBlur = 0;
                ctx.fillStyle = '#ffffff';
                ctx.font = '900 14px Arial, sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText('f', badgeX + 10.5, badgeY + 1);

                ctx.fillStyle = 'rgba(240, 247, 255, 0.94)';
                ctx.font = '700 13px "Noto Sans TC", sans-serif';
                ctx.textAlign = 'left';
                ctx.textBaseline = 'middle';
                ctx.fillText('快樂鯉魚秋老虎', badgeX + 26, badgeY + 0.5);
                ctx.restore();
            }

            if (showCopyright) {
                ctx.save();
                ctx.font = '600 12px "Noto Sans TC", sans-serif';
                ctx.fillStyle = 'rgba(226, 238, 255, 0.88)';
                ctx.textAlign = 'right';
                ctx.textBaseline = 'middle';
                ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
                ctx.shadowBlur = 6;
                ctx.fillText('Copyright © Liyuchiutiger Gongminshen', w - 14, h - 17.5);
                ctx.restore();
            }
        }

        /** 一鍵拍照（回傳建立的相片物件） */
        capturePhoto() {
            this.renderCompositeFrame();
            const url = this.compCanvas.toDataURL('image/png');
            const state = this.getHudState();
            const now = new Date();
            const stamp = this._formatStamp(now);
            const item = {
                id: this.nextItemId++,
                type: 'photo',
                url,
                filename: `MotionDance_${stamp}.png`,
                timeText: this._formatTimeText(now),
                score: state.score || 0,
                combo: state.combo || 0,
                songName: state.songName || 'Neon Pulse'
            };
            this.capturedItems.unshift(item);
            this.onMediaAdded(item, this.capturedItems);
            return item;
        }

        /** 開始錄影（可選是否嘗試合併麥克風/音訊） */
        startRecording() {
            if (this.isRecording) return false;
            if (!this.isRecordingSupported()) {
                throw new Error('此瀏覽器目前不支援畫布錄影功能，您仍可隨時使用「拍照」留念！');
            }

            this.renderCompositeFrame();
            const stream = this.compCanvas.captureStream(30);
            const mimeType = this._pickMimeType();
            const options = mimeType ? { mimeType, videoBitsPerSecond: 2800000 } : undefined;

            this.recordedChunks = [];
            this.mediaRecorder = new MediaRecorder(stream, options);

            this.mediaRecorder.ondataavailable = (event) => {
                if (event.data && event.data.size > 0) {
                    this.recordedChunks.push(event.data);
                }
            };

            this.mediaRecorder.onstop = () => {
                const actualMime = (this.mediaRecorder && this.mediaRecorder.mimeType) || mimeType || 'video/webm';
                const ext = actualMime.includes('mp4') ? 'mp4' : 'webm';
                const blob = new Blob(this.recordedChunks, { type: actualMime });
                const url = URL.createObjectURL(blob);
                const state = this.getHudState();
                const now = new Date();
                const stamp = this._formatStamp(now);
                const durationSec = Math.max(1, Math.round((Date.now() - this.recordStartTime) / 1000));

                const item = {
                    id: this.nextItemId++,
                    type: 'video',
                    url,
                    filename: `MotionDance_${stamp}.${ext}`,
                    timeText: this._formatTimeText(now),
                    durationText: this._formatDuration(durationSec),
                    score: state.score || 0,
                    combo: state.combo || 0,
                    songName: state.songName || 'Neon Pulse'
                };
                this.capturedItems.unshift(item);
                this.onMediaAdded(item, this.capturedItems);
            };

            this.mediaRecorder.start(250);
            this.isRecording = true;
            this.recordStartTime = Date.now();

            // 持續將最新舞臺畫面繪製進合成畫布供錄影擷取
            const pumpFrame = () => {
                if (!this.isRecording) return;
                this.renderCompositeFrame();
                this.recordRafId = requestAnimationFrame(pumpFrame);
            };
            pumpFrame();

            this.onRecordStateChange(true, '00:00');
            this.recordTimerInterval = setInterval(() => {
                if (!this.isRecording) return;
                const sec = Math.floor((Date.now() - this.recordStartTime) / 1000);
                this.onRecordStateChange(true, this._formatDuration(sec));
            }, 500);

            return true;
        }

        /** 停止錄影並觸發產出影片 */
        stopRecording() {
            if (!this.isRecording) return;
            this.isRecording = false;

            if (this.recordRafId) {
                cancelAnimationFrame(this.recordRafId);
                this.recordRafId = null;
            }
            if (this.recordTimerInterval) {
                clearInterval(this.recordTimerInterval);
                this.recordTimerInterval = null;
            }
            if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
                this.mediaRecorder.stop();
            }
            this.onRecordStateChange(false, '00:00');
        }

        getItems() {
            return this.capturedItems;
        }

        removeItem(id) {
            const idx = this.capturedItems.findIndex((x) => x.id === id);
            if (idx >= 0) {
                const item = this.capturedItems[idx];
                if (item.type === 'video' && item.url.startsWith('blob:')) {
                    URL.revokeObjectURL(item.url);
                }
                this.capturedItems.splice(idx, 1);
            }
            return this.capturedItems;
        }

        clearAll() {
            this.capturedItems.forEach((item) => {
                if (item.type === 'video' && item.url.startsWith('blob:')) {
                    URL.revokeObjectURL(item.url);
                }
            });
            this.capturedItems = [];
            return this.capturedItems;
        }

        _formatStamp(d) {
            const pad = (n) => String(n).padStart(2, '0');
            return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
        }

        _formatTimeText(d) {
            const pad = (n) => String(n).padStart(2, '0');
            return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        }

        _formatDuration(totalSec) {
            const m = Math.floor(totalSec / 60);
            const s = totalSec % 60;
            return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        }
    }

    global.MotionDanceMediaStudio = MediaStudio;
})(window);
