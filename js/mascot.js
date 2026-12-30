/**
 * Motion Dance Machine — 左下角吉祥物互動與全域自由拖曳控制器
 * 支援滑鼠與觸控自由移動至視窗任何位置、邊界保護、雙擊返回左下角與興奮動畫觸發。
 */
(function (global) {
    'use strict';

    class MascotController {
        constructor(element) {
            this.el = element;
            if (!this.el) return;

            this.isDragging = false;
            this.hasMovedCustom = false;
            this.pointerId = null;
            this.startX = 0;
            this.startY = 0;
            this.originLeft = 0;
            this.originTop = 0;
            this.dragThresholdPassed = false;
            this.exciteTimer = null;

            this._bindEvents();
        }

        _bindEvents() {
            this.el.addEventListener('pointerdown', (e) => this._onPointerDown(e));
            window.addEventListener('pointermove', (e) => this._onPointerMove(e));
            window.addEventListener('pointerup', (e) => this._onPointerUp(e));
            window.addEventListener('pointercancel', (e) => this._onPointerUp(e));

            // 雙擊吉祥物回到初始左下角
            this.el.addEventListener('dblclick', (e) => {
                e.preventDefault();
                this.resetToBottomLeft();
            });

            // 視窗縮放時確保吉祥物維持在可視範圍內
            window.addEventListener('resize', () => {
                if (this.hasMovedCustom) {
                    this._clampToViewport();
                }
            });

            // 鍵盤無障礙支援：聚焦後可用方向鍵移動，按下 R 復位
            this.el.addEventListener('keydown', (e) => {
                const step = 20;
                if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
                    e.preventDefault();
                    const rect = this.el.getBoundingClientRect();
                    this._switchToAbsolute(rect.left, rect.top);
                    let nextLeft = rect.left;
                    let nextTop = rect.top;
                    if (e.key === 'ArrowLeft') nextLeft -= step;
                    if (e.key === 'ArrowRight') nextLeft += step;
                    if (e.key === 'ArrowUp') nextTop -= step;
                    if (e.key === 'ArrowDown') nextTop += step;
                    this._setPosition(nextLeft, nextTop);
                } else if (e.key.toLowerCase() === 'r') {
                    this.resetToBottomLeft();
                }
            });
        }

        _onPointerDown(e) {
            if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') {
                return;
            }
            this.pointerId = e.pointerId;
            this.isDragging = true;
            this.dragThresholdPassed = false;
            this.startX = e.clientX;
            this.startY = e.clientY;

            const rect = this.el.getBoundingClientRect();
            this.originLeft = rect.left;
            this.originTop = rect.top;

            try {
                this.el.setPointerCapture(e.pointerId);
            } catch (_) {
                // 部分瀏覽器不支援時忽略
            }
        }

        _onPointerMove(e) {
            if (!this.isDragging || e.pointerId !== this.pointerId) return;

            const dx = e.clientX - this.startX;
            const dy = e.clientY - this.startY;

            if (!this.dragThresholdPassed && Math.hypot(dx, dy) > 4) {
                this.dragThresholdPassed = true;
                this.el.classList.add('is-dragging');
                this._switchToAbsolute(this.originLeft, this.originTop);
            }

            if (this.dragThresholdPassed) {
                e.preventDefault();
                this._setPosition(this.originLeft + dx, this.originTop + dy);
            }
        }

        _onPointerUp(e) {
            if (!this.isDragging || e.pointerId !== this.pointerId) return;

            this.isDragging = false;
            this.el.classList.remove('is-dragging');

            try {
                this.el.releasePointerCapture(e.pointerId);
            } catch (_) {
                // 忽略釋放例外
            }

            // 若只是點擊沒有拖曳，觸發一次短暫霓虹彩色抖動回饋
            if (!this.dragThresholdPassed) {
                this.triggerExcitement(900);
            }
            this.pointerId = null;
        }

        _switchToAbsolute(left, top) {
            this.hasMovedCustom = true;
            this.el.style.bottom = 'auto';
            this.el.style.right = 'auto';
            this._setPosition(left, top);
        }

        _setPosition(left, top) {
            const rect = this.el.getBoundingClientRect();
            const pad = 8;
            const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
            const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
            const clampedLeft = Math.max(pad, Math.min(maxLeft, left));
            const clampedTop = Math.max(pad, Math.min(maxTop, top));

            this.el.style.left = clampedLeft + 'px';
            this.el.style.top = clampedTop + 'px';
        }

        _clampToViewport() {
            const rect = this.el.getBoundingClientRect();
            this._setPosition(rect.left, rect.top);
        }

        /** 恢復到預設網頁左下角位置 */
        resetToBottomLeft() {
            this.hasMovedCustom = false;
            this.el.style.top = '';
            this.el.style.left = '';
            this.el.style.right = '';
            this.el.style.bottom = '';
            this.triggerExcitement(1000);
        }

        /** 讓吉祥物暫時進入霓虹彩色發光抖動慶祝狀態 */
        triggerExcitement(durationMs) {
            if (!this.el) return;
            this.el.classList.add('mascot-excited');
            if (this.exciteTimer) {
                clearTimeout(this.exciteTimer);
            }
            this.exciteTimer = setTimeout(() => {
                this.el.classList.remove('mascot-excited');
            }, durationMs || 1200);
        }
    }

    global.MotionDanceMascot = MascotController;
})(window);
