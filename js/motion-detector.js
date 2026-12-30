/**
 * Motion Dance Machine — 即時網路攝影機全身手舞足蹈體感偵測模組
 * 使用低解析度離屏影格差分演算法（Frame Differencing），
 * 預設採「四肢方位四角感應（左上左手高舉、左下左滑步、右下右滑步、右上右手高舉）」，
 * 並同步計算全身活動活力值（Body Activity）支援「雙手高舉」與「全身手舞足蹈狂熱」模式！
 */
(function (global) {
    'use strict';

    const PROC_WIDTH = 160;
    const PROC_HEIGHT = 120;
    const LANE_COLORS_RGB = [
        [255, 46, 147],  // 軌道 0：左手高舉（桃紅）
        [0, 240, 255],   // 軌道 1：左滑舞步（電青）
        [57, 255, 20],   // 軌道 2：右滑舞步（雷射綠）
        [255, 190, 11]   // 軌道 3：右手高舉（電金）
    ];

    class MotionDetector {
        constructor(options) {
            this.video = options.video;
            this.onLaneTrigger = options.onLaneTrigger || function () {};
            this.onBodyGroove = options.onBodyGroove || function () {};
            this.onEnergyUpdate = options.onEnergyUpdate || function () {};

            this.stream = null;
            this.isActive = false;
            this.mirror = true;
            // 預設採用「corners（四肢方位四角感應）」，讓玩家站在鏡頭前自然舉雙手與左右揮擺「手舞足蹈」
            this.layoutMode = 'corners';
            this.direction = 'down';
            this.sensitivity = 64;

            this.procCanvas = document.createElement('canvas');
            this.procCanvas.width = PROC_WIDTH;
            this.procCanvas.height = PROC_HEIGHT;
            this.procCtx = this.procCanvas.getContext('2d', { willReadFrequently: true });

            this.heatCanvas = document.createElement('canvas');
            this.heatCanvas.width = PROC_WIDTH;
            this.heatCanvas.height = PROC_HEIGHT;
            this.heatCtx = this.heatCanvas.getContext('2d');

            this.prevGray = null;
            this.energies = [0, 0, 0, 0];
            this.totalBodyEnergy = 0;
            this.lastTriggerTime = [0, 0, 0, 0];
            this.lastGrooveTime = 0;
            this.wasAboveThreshold = [false, false, false, false];
            this.cooldownMs = 185;
        }

        /** 開啟網路攝影機 */
        async start() {
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                throw new Error('此瀏覽器不支援攝影機存取，您仍可使用鍵盤或點擊下方箭頭暢玩！');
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
                    throw new Error('攝影機權限遭到拒絕，請於瀏覽器網址列允許權限，或直接使用鍵盤 / 觸控模式遊玩。');
                }
                if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
                    throw new Error('偵測不到可用的攝影機裝置，已為您保留鍵盤與觸控操作模式！');
                }
                throw new Error('無法啟動攝影機（' + err.message + '），您可使用鍵盤與觸控模式遊玩。');
            }

            this.video.srcObject = this.stream;
            await this.video.play();

            this.prevGray = null;
            this.energies = [0, 0, 0, 0];
            this.totalBodyEnergy = 0;
            this.wasAboveThreshold = [false, false, false, false];
            this.isActive = true;
            return true;
        }

        /** 關閉攝影機並釋放硬體資源 */
        stop() {
            this.isActive = false;
            this.prevGray = null;
            this.energies = [0, 0, 0, 0];
            this.totalBodyEnergy = 0;

            if (this.stream) {
                this.stream.getTracks().forEach((track) => track.stop());
                this.stream = null;
            }
            if (this.video) {
                this.video.srcObject = null;
            }
            this.onEnergyUpdate(this.energies, 0);
        }

        setSensitivity(val) {
            this.sensitivity = Math.max(15, Math.min(95, Number(val) || 64));
        }

        setMirror(enabled) {
            this.mirror = Boolean(enabled);
            this.prevGray = null;
        }

        setLayoutMode(mode) {
            this.layoutMode = mode === 'lanes' ? 'lanes' : 'corners';
        }

        setDirection(dir) {
            this.direction = dir === 'up' ? 'up' : 'down';
        }

        /**
         * 計算四個感應區座標（160x120）：
         * corners 四肢方位佈局：
         *   0: 左上（左手高舉）
         *   1: 左下（左滑舞步）
         *   2: 右下（右滑舞步）
         *   3: 右上（右手高舉）
         */
        _getZoneRects() {
            const W = PROC_WIDTH;
            const H = PROC_HEIGHT;

            if (this.layoutMode === 'corners') {
                const zw = Math.floor(W * 0.36);
                const zh = Math.floor(H * 0.40);
                if (this.direction === 'up') {
                    return [
                        { x: 0, y: Math.floor(H * 0.16), w: zw, h: zh },     // 0: 左上（左手高舉）
                        { x: 0, y: H - zh, w: zw, h: zh },                    // 1: 左下（左滑舞步）
                        { x: W - zw, y: H - zh, w: zw, h: zh },               // 2: 右下（右滑舞步）
                        { x: W - zw, y: Math.floor(H * 0.16), w: zw, h: zh }  // 3: 右上（右手高舉）
                    ];
                }
                return [
                    { x: 0, y: 0, w: zw, h: zh },                             // 0: 左上（左手高舉）
                    { x: 0, y: Math.floor(H * 0.44), w: zw, h: zh },          // 1: 左下（左滑舞步）
                    { x: W - zw, y: Math.floor(H * 0.44), w: zw, h: zh },     // 2: 右下（右滑舞步）
                    { x: W - zw, y: 0, w: zw, h: zh }                         // 3: 右上（右手高舉）
                ];
            }

            // 四軌橫排模式
            const laneW = Math.floor(W / 4);
            const zoneH = Math.floor(H * 0.42);
            const zoneY = this.direction === 'up' ? (H - zoneH) : 0;
            return [
                { x: 0, y: zoneY, w: laneW, h: zoneH },
                { x: laneW, y: zoneY, w: laneW, h: zoneH },
                { x: laneW * 2, y: zoneY, w: laneW, h: zoneH },
                { x: laneW * 3, y: zoneY, w: W - laneW * 3, h: zoneH }
            ];
        }

        /** 每一幀進行動作差分偵測、全身活力計算並渲染視訊與霓虹熱點 */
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

            const pixelDiffThreshold = Math.round(44 - (this.sensitivity / 100) * 26);
            let globalActivePixels = 0;

            for (let i = 0; i < totalPixels; i++) {
                const idx = i * 4;
                const lum = (data[idx] * 77 + data[idx + 1] * 150 + data[idx + 2] * 29) >> 8;
                gray[i] = lum;

                if (this.prevGray) {
                    const diff = Math.abs(lum - this.prevGray[i]);
                    if (diff > pixelDiffThreshold) {
                        globalActivePixels++;
                        const x = i % PROC_WIDTH;
                        const y = (i / PROC_WIDTH) | 0;
                        let colorIdx;
                        if (this.layoutMode === 'corners') {
                            const isRight = x >= PROC_WIDTH * 0.5;
                            const isLower = y >= PROC_HEIGHT * 0.45;
                            if (!isRight && !isLower) colorIdx = 0;
                            else if (!isRight && isLower) colorIdx = 1;
                            else if (isRight && isLower) colorIdx = 2;
                            else colorIdx = 3;
                        } else {
                            colorIdx = Math.min(3, Math.floor((x / PROC_WIDTH) * 4));
                        }
                        const rgb = LANE_COLORS_RGB[colorIdx];
                        heatData[idx] = rgb[0];
                        heatData[idx + 1] = rgb[1];
                        heatData[idx + 2] = rgb[2];
                        heatData[idx + 3] = Math.min(230, diff * 3.2);
                    }
                }
            }

            if (this.prevGray) {
                const zones = this._getZoneRects();
                const triggerRatio = Math.max(0.032, 0.23 - (this.sensitivity / 100) * 0.185);

                for (let lane = 0; lane < 4; lane++) {
                    const z = zones[lane];
                    let activeCount = 0;
                    const area = Math.max(1, z.w * z.h);

                    for (let y = z.y; y < z.y + z.h; y++) {
                        const rowOffset = y * PROC_WIDTH;
                        for (let x = z.x; x < z.x + z.w; x++) {
                            const p = rowOffset + x;
                            if (Math.abs(gray[p] - this.prevGray[p]) > pixelDiffThreshold) {
                                activeCount++;
                            }
                        }
                    }

                    const ratio = activeCount / area;
                    const normalizedEnergy = Math.min(1, ratio / triggerRatio);
                    this.energies[lane] = this.energies[lane] * 0.42 + normalizedEnergy * 0.58;

                    const isAbove = ratio >= triggerRatio;
                    if (isAbove && !this.wasAboveThreshold[lane]) {
                        if (nowMs - this.lastTriggerTime[lane] >= this.cooldownMs) {
                            this.lastTriggerTime[lane] = nowMs;
                            this.onLaneTrigger(lane, normalizedEnergy);
                        }
                    }
                    this.wasAboveThreshold[lane] = isAbove;
                }

                // 計算全身「手舞足蹈」總活力能量（0 ~ 1）
                const bodyRatio = globalActivePixels / totalPixels;
                const targetBodyEnergy = Math.min(1, bodyRatio / Math.max(0.05, triggerRatio * 0.95));
                this.totalBodyEnergy = this.totalBodyEnergy * 0.55 + targetBodyEnergy * 0.45;

                if (this.totalBodyEnergy >= 0.65 && nowMs - this.lastGrooveTime >= 220) {
                    this.lastGrooveTime = nowMs;
                    this.onBodyGroove(this.totalBodyEnergy);
                }

                this.onEnergyUpdate(this.energies, this.totalBodyEnergy);
                this.heatCtx.putImageData(heatImage, 0, 0);
            }

            this.prevGray = gray;

            // 渲染鏡像視訊畫面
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
            targetCtx.globalAlpha = 0.72;
            targetCtx.drawImage(this.video, drawX, drawY, drawW, drawH);
            targetCtx.restore();

            targetCtx.fillStyle = 'rgba(7, 10, 26, 0.34)';
            targetCtx.fillRect(0, 0, stageWidth, stageHeight);

            targetCtx.save();
            targetCtx.globalCompositeOperation = 'screen';
            targetCtx.globalAlpha = 0.78;
            targetCtx.drawImage(this.heatCanvas, 0, 0, stageWidth, stageHeight);
            targetCtx.restore();

            return true;
        }
    }

    global.MotionDanceDetector = MotionDetector;
})(window);
