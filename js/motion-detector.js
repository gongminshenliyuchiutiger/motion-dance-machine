/**
 * Motion Dance Machine — 打地鼠式直觀空間動態偵測引擎
 * 1. 每幀計算低解析度灰階動態差異遮罩（Motion Mask）
 * 2. 提供 getRegionMotionRatio(normX, normY, normRadius)：
 *    可直接精準偵測「畫面上任意一個打地鼠靶點圓區」內，玩家手腳或身體有沒有揮動！
 * 3. 同步計算全身總活力值（Total Body Energy），支援「全身手舞足蹈狂熱時刻」
 * 4. 將玩家移動的部位即時繪製成超直覺的霓虹彩色殘影熱圖。
 */
(function (global) {
    'use strict';

    const PROC_WIDTH = 160;
    const PROC_HEIGHT = 120;

    class MotionDetector {
        constructor(options) {
            this.video = options.video;
            this.onBodyGroove = options.onBodyGroove || function () {};
            this.onEnergyUpdate = options.onEnergyUpdate || function () {};

            this.stream = null;
            this.isActive = false;
            this.mirror = true;
            this.showHeat = true;
            this.sensitivity = 66; // 15 ~ 95

            this.procCanvas = document.createElement('canvas');
            this.procCanvas.width = PROC_WIDTH;
            this.procCanvas.height = PROC_HEIGHT;
            this.procCtx = this.procCanvas.getContext('2d', { willReadFrequently: true });

            this.heatCanvas = document.createElement('canvas');
            this.heatCanvas.width = PROC_WIDTH;
            this.heatCanvas.height = PROC_HEIGHT;
            this.heatCtx = this.heatCanvas.getContext('2d');

            this.prevGray = null;
            this.motionMask = new Uint8Array(PROC_WIDTH * PROC_HEIGHT);
            this.totalBodyEnergy = 0;
            this.lastGrooveTime = 0;
        }

        /** 開啟網路攝影機 */
        async start() {
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                throw new Error('此瀏覽器不支援攝影機存取，您仍可直接用滑鼠或手指點擊發光圓點像打地鼠一樣玩！');
            }

            try {
                this.stream = await navigator.mediaDevices.getUserMedia({
                    video: {
                        facingMode: 'user',
                        width: { ideal: 640 },
                        height: { ideal: 480 }
                    },
                    audio: false
                });
            } catch (err) {
                if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
                    throw new Error('攝影機權限未允許，請在瀏覽器網址列允許權限，或直接點擊螢幕上的發光圓點暢玩！');
                }
                if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
                    throw new Error('偵測不到可用的攝影機，您仍可直接用滑鼠或手指拍擊畫面上的發光圓點！');
                }
                throw new Error('無法啟動攝影機（' + err.message + '），您可直接點擊畫面上的發光圓點暢玩。');
            }

            this.video.srcObject = this.stream;
            await this.video.play();

            this.prevGray = null;
            this.motionMask.fill(0);
            this.totalBodyEnergy = 0;
            this.isActive = true;
            return true;
        }

        /** 關閉攝影機並釋放硬體資源 */
        stop() {
            this.isActive = false;
            this.prevGray = null;
            this.motionMask.fill(0);
            this.totalBodyEnergy = 0;

            if (this.stream) {
                this.stream.getTracks().forEach((track) => track.stop());
                this.stream = null;
            }
            if (this.video) {
                this.video.srcObject = null;
            }
            this.onEnergyUpdate(0);
        }

        setSensitivity(val) {
            this.sensitivity = Math.max(15, Math.min(95, Number(val) || 66));
        }

        setMirror(enabled) {
            this.mirror = Boolean(enabled);
            this.prevGray = null;
        }

        setShowHeat(enabled) {
            this.showHeat = Boolean(enabled);
        }

        /** 取得目前靈敏度下的區域觸發比例門檻（0 ~ 1） */
        getTriggerThreshold() {
            return Math.max(0.045, 0.28 - (this.sensitivity / 100) * 0.22);
        }

        /**
         * 查詢「某個打地鼠圓形靶點區域」內玩家手腳/身體是否有動態活動
         * @param {number} normX 靶點中心 X（0 ~ 1）
         * @param {number} normY 靶點中心 Y（0 ~ 1）
         * @param {number} normRadius 靶點半徑（相對畫面短邊的比例，如 0.12）
         * @returns {number} 該圓區內動態像素比例（0 ~ 1）
         */
        getRegionMotionRatio(normX, normY, normRadius) {
            if (!this.isActive || !this.prevGray) return 0;

            const cx = normX * PROC_WIDTH;
            const cy = normY * PROC_HEIGHT;
            const rx = Math.max(6, normRadius * PROC_WIDTH * 1.15);
            const ry = Math.max(6, normRadius * PROC_HEIGHT * 1.25);

            const x0 = Math.max(0, Math.floor(cx - rx));
            const x1 = Math.min(PROC_WIDTH - 1, Math.ceil(cx + rx));
            const y0 = Math.max(0, Math.floor(cy - ry));
            const y1 = Math.min(PROC_HEIGHT - 1, Math.ceil(cy + ry));

            let active = 0;
            let total = 0;
            const rx2 = rx * rx;
            const ry2 = ry * ry;

            for (let y = y0; y <= y1; y++) {
                const dy = y - cy;
                const dyNorm = (dy * dy) / ry2;
                if (dyNorm > 1) continue;
                const rowOffset = y * PROC_WIDTH;
                for (let x = x0; x <= x1; x++) {
                    const dx = x - cx;
                    if ((dx * dx) / rx2 + dyNorm <= 1) {
                        total++;
                        if (this.motionMask[rowOffset + x] > 0) {
                            active++;
                        }
                    }
                }
            }

            if (total === 0) return 0;
            return active / total;
        }

        /** 每幀進行影格差分、計算全身活力並繪製鏡像視訊與霓虹殘影 */
        processAndRender(targetCtx, stageWidth, stageHeight, nowMs) {
            if (!this.isActive || this.video.readyState < 2) {
                return false;
            }

            this.procCtx.save();
            if (this.mirror) {
                this.procCtx.translate(PROC_WIDTH, 0);
                this.procCtx.scale(-1, 1);
            }
            this.procCtx.drawImage(this.video, 0, 0, PROC_WIDTH, PROC_HEIGHT);
            this.procCtx.restore();

            const frame = this.procCtx.getImageData(0, 0, PROC_WIDTH, PROC_HEIGHT);
            const data = frame.data;
            const totalPixels = PROC_WIDTH * PROC_HEIGHT;
            const gray = new Uint8Array(totalPixels);

            const heatImage = this.heatCtx.createImageData(PROC_WIDTH, PROC_HEIGHT);
            const heatData = heatImage.data;

            // 亮度差異門檻：靈敏度越高，輕微移動就亮起來
            const pixelDiffThreshold = Math.round(42 - (this.sensitivity / 100) * 26);
            let globalActivePixels = 0;

            for (let i = 0; i < totalPixels; i++) {
                const idx = i * 4;
                const lum = (data[idx] * 77 + data[idx + 1] * 150 + data[idx + 2] * 29) >> 8;
                gray[i] = lum;

                if (this.prevGray) {
                    const diff = Math.abs(lum - this.prevGray[i]);
                    if (diff > pixelDiffThreshold) {
                        this.motionMask[i] = 1;
                        globalActivePixels++;

                        // 依位置給予活潑霓虹彩色光暈，讓玩家清楚看見自己手腳在哪裡
                        const xRatio = (i % PROC_WIDTH) / PROC_WIDTH;
                        const yRatio = ((i / PROC_WIDTH) | 0) / PROC_HEIGHT;
                        heatData[idx] = Math.round(255 * (1 - xRatio * 0.65));
                        heatData[idx + 1] = Math.round(120 + 135 * yRatio);
                        heatData[idx + 2] = Math.round(180 + 75 * xRatio);
                        heatData[idx + 3] = Math.min(220, diff * 3.4);
                    } else {
                        this.motionMask[i] = 0;
                    }
                }
            }

            if (this.prevGray) {
                const bodyRatio = globalActivePixels / totalPixels;
                const triggerRatio = this.getTriggerThreshold();
                const targetBodyEnergy = Math.min(1, bodyRatio / Math.max(0.05, triggerRatio * 0.85));
                this.totalBodyEnergy = this.totalBodyEnergy * 0.55 + targetBodyEnergy * 0.45;

                if (this.totalBodyEnergy >= 0.62 && nowMs - this.lastGrooveTime >= 220) {
                    this.lastGrooveTime = nowMs;
                    this.onBodyGroove(this.totalBodyEnergy);
                }

                this.onEnergyUpdate(this.totalBodyEnergy);
                this.heatCtx.putImageData(heatImage, 0, 0);
            }

            this.prevGray = gray;

            // 繪製鏡像滿版攝影機畫面
            targetCtx.save();
            const vw = this.video.videoWidth || 640;
            const vh = this.video.videoHeight || 480;
            const scale = Math.max(stageWidth / vw, stageHeight / vh);
            const drawW = vw * scale;
            const drawH = vh * scale;
            const drawX = (stageWidth - drawW) * 0.5;
            const drawY = (stageHeight - drawH) * 0.5;

            if (this.mirror) {
                targetCtx.translate(stageWidth, 0);
                targetCtx.scale(-1, 1);
            }
            targetCtx.globalAlpha = 0.82;
            targetCtx.drawImage(this.video, drawX, drawY, drawW, drawH);
            targetCtx.restore();

            // 輕微深色遮罩提升霓虹靶點清晰度
            targetCtx.fillStyle = 'rgba(6, 9, 24, 0.28)';
            targetCtx.fillRect(0, 0, stageWidth, stageHeight);

            // 疊加手腳移動霓虹光暈層
            if (this.showHeat) {
                targetCtx.save();
                targetCtx.globalCompositeOperation = 'screen';
                targetCtx.globalAlpha = 0.72;
                targetCtx.drawImage(this.heatCanvas, 0, 0, stageWidth, stageHeight);
                targetCtx.restore();
            }

            return true;
        }
    }

    global.MotionDanceDetector = MotionDetector;
})(window);
