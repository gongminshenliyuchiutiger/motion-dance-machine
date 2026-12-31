/**
 * Motion Dance Machine — 3D 霓虹小人舞蹈教練引擎（Three.js）
 * 程序化打造全身關節可動的賽博未來感 3D 舞者小人，
 * 支援 7 大手舞足蹈全身舞步即時領舞、慢動作分解教學、360 度視角觀察與音樂節拍同步。
 * 若環境不支援 WebGL，自動降級為內建 2.5D 透視立體小人渲染器確保永不黑屏。
 */
(function (global) {
    'use strict';

    /** 舞步動作資料庫（供 3D 小人示範與教學口訣顯示） */
    const DANCE_MOVES = {
        idle: {
            id: 'idle',
            name: '節拍暖身律動',
            shortName: '準備律動',
            cue: '雙腳微開，雙膝跟著鼓點輕鬆上下彈跳，準備手舞足蹈！',
            icon: 'fa-child-reaching',
            color: 0x00f0ff,
            hex: '#00f0ff',
            targetZones: []
        },
        leftHigh: {
            id: 'leftHigh',
            name: '左手高舉揮舞',
            shortName: '左手高舉',
            cue: '左手高高舉起朝左上方大方揮動，右手叉腰、身體微向右傾！',
            icon: 'fa-arrow-left',
            color: 0xff2e93,
            hex: '#ff2e93',
            targetZones: [0]
        },
        leftLow: {
            id: 'leftLow',
            name: '向左側滑伸展',
            shortName: '左滑舞步',
            cue: '雙膝微彎重心往左移，雙手往左下方帥氣掃出帶出律動！',
            icon: 'fa-arrow-down',
            color: 0x00f0ff,
            hex: '#00f0ff',
            targetZones: [1]
        },
        rightLow: {
            id: 'rightLow',
            name: '向右側滑伸展',
            shortName: '右滑舞步',
            cue: '重心俐落切往右側，雙手朝右下方揮擺，踩出俐落舞步！',
            icon: 'fa-arrow-up',
            color: 0x39ff14,
            hex: '#39ff14',
            targetZones: [2]
        },
        rightHigh: {
            id: 'rightHigh',
            name: '右手高舉揮舞',
            shortName: '右手高舉',
            cue: '右手高舉向右上角綻放揮舞，左手帥氣叉腰、享受聚光燈！',
            icon: 'fa-arrow-right',
            color: 0xffbe0b,
            hex: '#ffbe0b',
            targetZones: [3]
        },
        handsUp: {
            id: 'handsUp',
            name: '雙手舉高狂歡跳！',
            shortName: '雙手舉高',
            cue: '雙手同時高舉過頭比出大大的 Y 字，拍擊正上方發光大靶點！',
            icon: 'fa-hands-clapping',
            color: 0xd946ef,
            hex: '#d946ef',
            targetZones: [0, 3]
        },
        midLeft: {
            id: 'midLeft',
            name: '左側平揮伸展',
            shortName: '左側揮手',
            cue: '左手往畫面正左側大方平伸揮動，碰到左側閃亮圓圈！',
            icon: 'fa-hand-point-left',
            color: 0x38bdf8,
            hex: '#38bdf8',
            targetZones: [0, 1]
        },
        midRight: {
            id: 'midRight',
            name: '右側平揮伸展',
            shortName: '右側揮手',
            cue: '右手往畫面正右側大方平伸揮動，碰到右側閃亮圓圈！',
            icon: 'fa-hand-point-right',
            color: 0xfb923c,
            hex: '#fb923c',
            targetZones: [2, 3]
        },
        crouch: {
            id: 'crouch',
            name: '蹲低踩點蓄力！',
            shortName: '蹲下踩點',
            cue: '雙膝微蹲降低重心，雙手往下拍向正下方發光目標！',
            icon: 'fa-arrows-down-to-line',
            color: 0x2dd4bf,
            hex: '#2dd4bf',
            targetZones: [1, 2]
        },
        freestyle: {
            id: 'freestyle',
            name: '全身手舞足蹈狂熱！',
            shortName: '手舞足蹈',
            cue: '放開跳！哪裡亮就拍哪裡，雙手揮舞扭腰狂刷超高分！',
            icon: 'fa-fire-flame-curved',
            color: 0xff5e7e,
            hex: '#ff5e7e',
            targetZones: [0, 1, 2, 3]
        }
    };

    const MOVE_BY_LANE = ['leftHigh', 'leftLow', 'rightLow', 'rightHigh'];

    function lerp(a, b, t) {
        return a + (b - a) * t;
    }

    /** 建立空骨架旋轉目標物件 */
    function createPose() {
        return {
            rootY: 0,
            rootX: 0,
            rootRotY: 0,
            hipsRotZ: 0,
            hipsRotY: 0,
            torsoRotX: 0,
            torsoRotZ: 0,
            torsoRotY: 0,
            headRotX: 0,
            headRotY: 0,
            headRotZ: 0,
            lArmX: 0, lArmZ: 0.22, lForeX: -0.25,
            rArmX: 0, rArmZ: -0.22, rForeX: -0.25,
            lThighX: 0, lThighZ: 0.08, lShinX: 0.06,
            rThighX: 0, rThighZ: -0.08, rShinX: 0.06
        };
    }

    /** 根據舞步名稱與節拍相位計算 3D 骨架目標姿態 */
    function computeTargetPose(moveId, phase, spinExtra) {
        const p = createPose();
        const beat = Math.sin(phase * Math.PI * 2);
        const halfBeat = Math.sin(phase * Math.PI);
        const bounce = Math.abs(Math.sin(phase * Math.PI * 2));
        const waveFast = Math.sin(phase * Math.PI * 4);

        switch (moveId) {
            case 'leftHigh':
                // 鏡像視角：玩家舉左手 => 小人畫面左側手臂（角色自身右手 rArm）高舉揮舞，讓玩家照鏡子完全直覺！
                p.rootY = bounce * 0.14;
                p.rootX = -0.16;
                p.hipsRotZ = 0.12;
                p.torsoRotZ = -0.16;
                p.torsoRotY = 0.15;
                p.headRotZ = 0.12;
                p.headRotX = -0.08 + bounce * 0.08;
                // 畫面左側手臂（角色 rArm，位於 -X 側）高舉揮舞
                p.rArmZ = -2.65 + waveFast * 0.32;
                p.rArmX = -0.22;
                p.rForeX = -0.45 + waveFast * 0.25;
                // 另一手帥氣叉腰
                p.lArmZ = 0.85;
                p.lArmX = 0.15;
                p.lForeX = -1.35;
                // 腳步輕點節拍
                p.rThighX = -0.25 * bounce;
                p.rShinX = 0.45 * bounce;
                p.lThighX = 0.12;
                p.lShinX = 0.18;
                break;

            case 'rightHigh':
                // 鏡像視角：玩家舉右手 => 畫面右側手臂（角色自身左手 lArm，位於 +X 側）高舉揮舞！
                p.rootY = bounce * 0.14;
                p.rootX = 0.16;
                p.hipsRotZ = -0.12;
                p.torsoRotZ = 0.16;
                p.torsoRotY = -0.15;
                p.headRotZ = -0.12;
                p.headRotX = -0.08 + bounce * 0.08;
                p.lArmZ = 2.65 - waveFast * 0.32;
                p.lArmX = -0.22;
                p.lForeX = -0.45 + waveFast * 0.25;
                p.rArmZ = -0.85;
                p.rArmX = 0.15;
                p.rForeX = -1.35;
                p.lThighX = -0.25 * bounce;
                p.lShinX = 0.45 * bounce;
                p.rThighX = 0.12;
                p.rShinX = 0.18;
                break;

            case 'leftLow':
                // 向畫面左側帥氣滑步與雙手下擺伸展
                p.rootY = -0.12 + bounce * 0.1;
                p.rootX = -0.26;
                p.hipsRotZ = 0.18;
                p.torsoRotX = 0.2;
                p.torsoRotZ = -0.18;
                p.torsoRotY = -0.28;
                p.headRotY = 0.22;
                p.rArmZ = -1.25 + beat * 0.28;
                p.rArmX = -0.55;
                p.rForeX = -0.35;
                p.lArmZ = -0.55 + beat * 0.2;
                p.lArmX = -0.85;
                p.lForeX = -0.5;
                p.rThighX = -0.45;
                p.rThighZ = -0.28;
                p.rShinX = 0.72;
                p.lThighX = -0.22;
                p.lThighZ = 0.26;
                p.lShinX = 0.35;
                break;

            case 'rightLow':
                // 向畫面右側帥氣滑步與雙手下擺伸展
                p.rootY = -0.12 + bounce * 0.1;
                p.rootX = 0.26;
                p.hipsRotZ = -0.18;
                p.torsoRotX = 0.2;
                p.torsoRotZ = 0.18;
                p.torsoRotY = 0.28;
                p.headRotY = -0.22;
                p.lArmZ = 1.25 - beat * 0.28;
                p.lArmX = -0.55;
                p.lForeX = -0.35;
                p.rArmZ = 0.55 - beat * 0.2;
                p.rArmX = -0.85;
                p.rForeX = -0.5;
                p.lThighX = -0.45;
                p.lThighZ = 0.28;
                p.lShinX = 0.72;
                p.rThighX = -0.22;
                p.rThighZ = -0.26;
                p.rShinX = 0.35;
                break;

            case 'handsUp':
                // 雙手舉高 Y 字狂歡大跳躍！
                p.rootY = 0.08 + Math.pow(bounce, 0.7) * 0.36;
                p.rootX = beat * 0.08;
                p.torsoRotX = -0.12;
                p.headRotX = -0.18;
                p.lArmZ = 2.68 - waveFast * 0.26;
                p.lArmX = -0.15;
                p.lForeX = -0.22;
                p.rArmZ = -2.68 + waveFast * 0.26;
                p.rArmX = -0.15;
                p.rForeX = -0.22;
                // 空中開腿跳耀姿態
                p.lThighZ = 0.24 + bounce * 0.22;
                p.rThighZ = -0.24 - bounce * 0.22;
                p.lThighX = -0.18 * bounce;
                p.rThighX = -0.18 * bounce;
                p.lShinX = 0.38 * bounce;
                p.rShinX = 0.38 * bounce;
                break;

            case 'midLeft':
                // 鏡像左側平揮伸展：畫面左側手臂（角色 rArm）水平大方伸出揮動
                p.rootY = bounce * 0.09;
                p.rootX = -0.24;
                p.hipsRotZ = 0.1;
                p.torsoRotZ = -0.12;
                p.torsoRotY = 0.22;
                p.headRotY = -0.16;
                p.rArmZ = -1.62 + waveFast * 0.22;
                p.rArmX = -0.12;
                p.rForeX = -0.18;
                p.lArmZ = 0.65;
                p.lArmX = 0.1;
                p.lForeX = -1.15;
                p.rThighZ = -0.22;
                p.rThighX = -0.18 * bounce;
                p.rShinX = 0.35 * bounce;
                break;

            case 'midRight':
                // 鏡像右側平揮伸展：畫面右側手臂（角色 lArm）水平大方伸出揮動
                p.rootY = bounce * 0.09;
                p.rootX = 0.24;
                p.hipsRotZ = -0.1;
                p.torsoRotZ = 0.12;
                p.torsoRotY = -0.22;
                p.headRotY = 0.16;
                p.lArmZ = 1.62 - waveFast * 0.22;
                p.lArmX = -0.12;
                p.lForeX = -0.18;
                p.rArmZ = -0.65;
                p.rArmX = 0.1;
                p.rForeX = -1.15;
                p.lThighZ = 0.22;
                p.lThighX = -0.18 * bounce;
                p.lShinX = 0.35 * bounce;
                break;

            case 'crouch':
                // 蹲低蓄力踩點
                p.rootY = -0.34 + bounce * 0.08;
                p.torsoRotX = 0.32;
                p.headRotX = -0.24;
                p.lArmZ = 0.55;
                p.lArmX = -0.95;
                p.lForeX = -0.35;
                p.rArmZ = -0.55;
                p.rArmX = -0.95;
                p.rForeX = -0.35;
                p.lThighX = -0.78;
                p.lThighZ = 0.22;
                p.lShinX = 1.12;
                p.rThighX = -0.78;
                p.rThighZ = -0.22;
                p.rShinX = 1.12;
                break;

            case 'freestyle':
                // 全身手舞足蹈狂熱連舞：左右輪流甩手、扭腰、開合大跳！
                p.rootY = 0.04 + bounce * 0.26;
                p.rootX = beat * 0.28;
                p.hipsRotY = beat * 0.45;
                p.hipsRotZ = beat * 0.2;
                p.torsoRotY = -beat * 0.35;
                p.torsoRotZ = -beat * 0.22;
                p.headRotZ = beat * 0.22;
                p.headRotY = -beat * 0.25;
                // 雙臂大幅交替上下甩動狂舞
                p.lArmZ = 1.65 + beat * 1.1;
                p.lArmX = -0.4 + halfBeat * 0.5;
                p.lForeX = -0.65 - waveFast * 0.35;
                p.rArmZ = -1.65 + beat * 1.1;
                p.rArmX = -0.4 - halfBeat * 0.5;
                p.rForeX = -0.65 + waveFast * 0.35;
                // 雙腿活潑開合交替抬腿
                p.lThighX = Math.max(-0.65, -beat * 0.6);
                p.lThighZ = 0.22 + Math.abs(beat) * 0.2;
                p.lShinX = Math.max(0.1, beat * 0.8 + 0.3);
                p.rThighX = Math.max(-0.65, beat * 0.6);
                p.rThighZ = -0.22 - Math.abs(beat) * 0.2;
                p.rShinX = Math.max(0.1, -beat * 0.8 + 0.3);
                break;

            case 'idle':
            default:
                // 輕鬆有律動的待機 Groove 彈跳
                p.rootY = -0.05 + bounce * 0.08;
                p.hipsRotY = beat * 0.14;
                p.hipsRotZ = beat * 0.07;
                p.torsoRotZ = -beat * 0.06;
                p.headRotX = bounce * 0.12 - 0.04;
                p.headRotZ = beat * 0.08;
                p.lArmZ = 0.38 + bounce * 0.18;
                p.lArmX = -0.28 + beat * 0.24;
                p.lForeX = -0.85 + bounce * 0.18;
                p.rArmZ = -0.38 - bounce * 0.18;
                p.rArmX = -0.28 - beat * 0.24;
                p.rForeX = -0.85 + bounce * 0.18;
                p.lThighX = -0.1 * bounce;
                p.lShinX = 0.22 * bounce;
                p.rThighX = -0.1 * (1 - bounce);
                p.rShinX = 0.22 * (1 - bounce);
                break;
        }

        p.rootRotY = spinExtra;
        return p;
    }

    class DanceCoach3D {
        constructor(options) {
            this.container = options.container;
            this.onMoveChange = options.onMoveChange || function () {};

            this.currentMove = 'idle';
            this.bpm = 110;
            this.tempoScale = 1.0; // 教學速度（0.6 慢動作 / 1.0 標準）
            this.orbitMode = false; // 是否自動 360° 旋轉展示視角
            this.tutorialMode = false;
            this.autoDemoTimer = null;

            this.phase = 0;
            this.lastTime = performance.now();
            this.currentPose = createPose();
            this.spinVelocity = 0;
            this.spinAngle = 0;
            this.celebratePulse = 0;

            // 使用者手動滑鼠拖曳旋轉視角
            this.userYaw = 0;
            this.isDraggingOrbit = false;
            this.dragStartX = 0;
            this.dragStartYaw = 0;

            this.useWebGL = false;
            this.renderer = null;
            this.scene = null;
            this.camera = null;
            this.rig = null;
            this.fallbackCanvas = null;
            this.fallbackCtx = null;

            this._initRenderer();
            this._bindOrbitControls();
            this._observeContainerResize();
            this._startLoop();
        }

        /** 使用 ResizeObserver 即時感應響應式斷點切換與容器縮放，確保 3D 比例永不變形且無回饋迴圈 */
        _observeContainerResize() {
            this._lastObservedW = 0;
            this._lastObservedH = 0;
            this._resizeRaf = null;
            if (typeof ResizeObserver !== 'undefined' && this.container) {
                this.resizeObserver = new ResizeObserver(() => {
                    if (this._resizeRaf) cancelAnimationFrame(this._resizeRaf);
                    this._resizeRaf = requestAnimationFrame(() => {
                        this.resize();
                    });
                });
                this.resizeObserver.observe(this.container);
            }
        }

        static getMoves() {
            return DANCE_MOVES;
        }

        static getMoveByLane(lane) {
            return MOVE_BY_LANE[lane] || 'idle';
        }

        _initRenderer() {
            if (typeof window.THREE !== 'undefined') {
                try {
                    const width = Math.max(200, this.container.clientWidth || 320);
                    const height = Math.max(220, this.container.clientHeight || 420);

                    this.renderer = new window.THREE.WebGLRenderer({
                        antialias: true,
                        alpha: true,
                        powerPreference: 'high-performance'
                    });
                    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
                    this.renderer.setSize(width, height);
                    this.renderer.domElement.className = 'coach-3d-canvas';
                    this.container.appendChild(this.renderer.domElement);

                    this._buildThreeScene(width, height);
                    this.useWebGL = true;
                    return;
                } catch (err) {
                    console.warn('WebGL 初始化降級至 2.5D 透視引擎：', err);
                }
            }

            // 降級方案：自建 2.5D 透視立體小人渲染器，保證任何瀏覽器都能流暢看見立體小人
            this.fallbackCanvas = document.createElement('canvas');
            this.fallbackCanvas.className = 'coach-3d-canvas';
            this.container.appendChild(this.fallbackCanvas);
            this.fallbackCtx = this.fallbackCanvas.getContext('2d');
            this.resize();
        }

        _buildThreeScene(width, height) {
            const THREE = window.THREE;
            this.scene = new THREE.Scene();

            this.camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 60);
            this.camera.position.set(0, 1.55, 4.75);
            this.camera.lookAt(0, 1.18, 0);

            // 舞池多色霓虹打光系統
            const ambient = new THREE.AmbientLight(0xb8c8ff, 0.72);
            this.scene.add(ambient);

            const keyLight = new THREE.DirectionalLight(0xffffff, 1.05);
            keyLight.position.set(2.5, 5.2, 4.2);
            this.scene.add(keyLight);

            this.accentLightLeft = new THREE.PointLight(0xff2e93, 2.2, 12);
            this.accentLightLeft.position.set(-2.6, 2.4, 1.8);
            this.scene.add(this.accentLightLeft);

            this.accentLightRight = new THREE.PointLight(0x00f0ff, 2.2, 12);
            this.accentLightRight.position.set(2.6, 2.4, 1.8);
            this.scene.add(this.accentLightRight);

            this.moodLight = new THREE.PointLight(0x00f0ff, 2.6, 9);
            this.moodLight.position.set(0, 0.35, 1.5);
            this.scene.add(this.moodLight);

            // 3D 發光霓虹圓形舞池底座
            const stageGroup = new THREE.Group();
            const padGeo = new THREE.CylinderGeometry(1.38, 1.52, 0.14, 40);
            const padMat = new THREE.MeshStandardMaterial({
                color: 0x101736,
                metalness: 0.72,
                roughness: 0.28
            });
            const padMesh = new THREE.Mesh(padGeo, padMat);
            padMesh.position.y = -0.07;
            stageGroup.add(padMesh);

            // 舞池外圍發光光環
            const ringGeo = new THREE.TorusGeometry(1.42, 0.036, 16, 64);
            this.stageRingMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
            this.stageRing = new THREE.Mesh(ringGeo, this.stageRingMat);
            this.stageRing.rotation.x = Math.PI / 2;
            this.stageRing.position.y = 0.01;
            stageGroup.add(this.stageRing);

            // 舞池內圈旋轉裝飾光環
            const innerRingGeo = new THREE.TorusGeometry(0.92, 0.02, 12, 48);
            this.innerRingMat = new THREE.MeshBasicMaterial({ color: 0xff2e93 });
            this.innerRing = new THREE.Mesh(innerRingGeo, this.innerRingMat);
            this.innerRing.rotation.x = Math.PI / 2;
            this.innerRing.position.y = 0.015;
            stageGroup.add(this.innerRing);

            // 浮動 3D 節拍小光球（環繞舞臺氣氛）
            this.orbitOrbs = [];
            const orbColors = [0xff2e93, 0x00f0ff, 0x39ff14, 0xffbe0b];
            for (let i = 0; i < 8; i++) {
                const orb = new THREE.Mesh(
                    new THREE.OctahedronGeometry(0.055, 0),
                    new THREE.MeshBasicMaterial({ color: orbColors[i % 4] })
                );
                orb.userData = {
                    angle: (i / 8) * Math.PI * 2,
                    radius: 1.48 + (i % 2) * 0.26,
                    baseY: 0.45 + (i % 4) * 0.45
                };
                stageGroup.add(orb);
                this.orbitOrbs.push(orb);
            }
            this.scene.add(stageGroup);

            // 建立全身關節 3D 賽博霓虹小人教練
            this.rig = this._buildCyberDancerRig(THREE);
            this.scene.add(this.rig.root);
        }

        /** 打造精細的 3D 霓虹舞者小人骨架與外觀 */
        _buildCyberDancerRig(THREE) {
            const bodyMat = new THREE.MeshStandardMaterial({
                color: 0xe6f0ff,
                metalness: 0.42,
                roughness: 0.28
            });
            const armorMat = new THREE.MeshStandardMaterial({
                color: 0x1b2550,
                metalness: 0.65,
                roughness: 0.25
            });
            this.neonMat = new THREE.MeshStandardMaterial({
                color: 0x00f0ff,
                emissive: 0x00f0ff,
                emissiveIntensity: 0.9,
                roughness: 0.2
            });
            const pinkNeonMat = new THREE.MeshStandardMaterial({
                color: 0xff2e93,
                emissive: 0xff2e93,
                emissiveIntensity: 0.85,
                roughness: 0.2
            });
            const visorMat = new THREE.MeshStandardMaterial({
                color: 0x09132e,
                emissive: 0x00f0ff,
                emissiveIntensity: 0.65,
                metalness: 0.9,
                roughness: 0.1
            });
            this.visorMat = visorMat;

            const root = new THREE.Group();

            // 骨盆樞紐（離地高度 1.02）
            const hips = new THREE.Group();
            hips.position.y = 1.02;
            root.add(hips);

            const pelvisMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.16, 0.18, 16), armorMat);
            hips.add(pelvisMesh);

            // 霓虹腰帶環
            const beltMesh = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.024, 10, 24), this.neonMat);
            beltMesh.rotation.x = Math.PI / 2;
            beltMesh.position.y = 0.07;
            hips.add(beltMesh);

            // 上半身軀幹
            const torso = new THREE.Group();
            torso.position.y = 0.1;
            hips.add(torso);

            const chestMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 0.52, 16), bodyMat);
            chestMesh.position.y = 0.26;
            torso.add(chestMesh);

            // 胸口發光能量核心（菱形徽章）
            const coreMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), this.neonMat);
            coreMesh.position.set(0, 0.34, 0.21);
            coreMesh.scale.set(1, 1.25, 0.5);
            torso.add(coreMesh);

            // 雙肩裝飾護甲
            const shoulderGeo = new THREE.SphereGeometry(0.11, 14, 14);
            const lShoulderCap = new THREE.Mesh(shoulderGeo, armorMat);
            lShoulderCap.position.set(0.3, 0.48, 0);
            torso.add(lShoulderCap);
            const rShoulderCap = new THREE.Mesh(shoulderGeo, armorMat);
            rShoulderCap.position.set(-0.3, 0.48, 0);
            torso.add(rShoulderCap);

            // 頭部 + 炫酷霓虹護目鏡 + 發光耳機
            const head = new THREE.Group();
            head.position.y = 0.56;
            torso.add(head);

            const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.1, 12), armorMat);
            neckMesh.position.y = 0.03;
            head.add(neckMesh);

            const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.21, 22, 22), bodyMat);
            headMesh.position.y = 0.22;
            head.add(headMesh);

            // 賽博發光護目鏡 Visor
            const visorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.105, 0.12), visorMat);
            visorMesh.position.set(0, 0.24, 0.155);
            head.add(visorMesh);

            // 可愛微笑光條
            const smileMesh = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.011, 8, 16, Math.PI), pinkNeonMat);
            smileMesh.rotation.z = Math.PI;
            smileMesh.position.set(0, 0.15, 0.195);
            head.add(smileMesh);

            // 發光 DJ 耳機組
            const headband = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.025, 10, 24, Math.PI), armorMat);
            headband.position.y = 0.23;
            head.add(headband);

            const earCupGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.06, 16);
            const lEar = new THREE.Mesh(earCupGeo, pinkNeonMat);
            lEar.rotation.z = Math.PI / 2;
            lEar.position.set(0.225, 0.22, 0);
            head.add(lEar);

            const rEar = new THREE.Mesh(earCupGeo, pinkNeonMat);
            rEar.rotation.z = Math.PI / 2;
            rEar.position.set(-0.225, 0.22, 0);
            head.add(rEar);

            // 建立手臂工廠函數（side: +1 左臂, -1 右臂）
            const buildArm = (side) => {
                const upperPivot = new THREE.Group();
                upperPivot.position.set(side * 0.31, 0.47, 0);
                torso.add(upperPivot);

                const upperMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.06, 0.34, 12), bodyMat);
                upperMesh.position.y = -0.17;
                upperPivot.add(upperMesh);

                const elbowSphere = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 12), armorMat);
                elbowSphere.position.y = -0.34;
                upperPivot.add(elbowSphere);

                const forePivot = new THREE.Group();
                forePivot.position.y = -0.34;
                upperPivot.add(forePivot);

                const foreMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.048, 0.31, 12), armorMat);
                foreMesh.position.y = -0.155;
                forePivot.add(foreMesh);

                // 霓虹手環 + 發光手掌（方便玩家看清楚揮手軌跡！）
                const wristRing = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.018, 8, 18), this.neonMat);
                wristRing.rotation.x = Math.PI / 2;
                wristRing.position.y = -0.28;
                forePivot.add(wristRing);

                const handMesh = new THREE.Mesh(new THREE.SphereGeometry(0.076, 14, 14), pinkNeonMat);
                handMesh.position.y = -0.34;
                forePivot.add(handMesh);

                return { upper: upperPivot, fore: forePivot };
            };

            const leftArm = buildArm(1);
            const rightArm = buildArm(-1);

            // 建立雙腿工廠函數（side: +1 左腿, -1 右腿）
            const buildLeg = (side) => {
                const thighPivot = new THREE.Group();
                thighPivot.position.set(side * 0.135, -0.05, 0);
                hips.add(thighPivot);

                const thighMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.074, 0.44, 12), armorMat);
                thighMesh.position.y = -0.22;
                thighPivot.add(thighMesh);

                const kneeMesh = new THREE.Mesh(new THREE.SphereGeometry(0.076, 12, 12), this.neonMat);
                kneeMesh.position.y = -0.44;
                thighPivot.add(kneeMesh);

                const shinPivot = new THREE.Group();
                shinPivot.position.y = -0.44;
                thighPivot.add(shinPivot);

                const shinMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.056, 0.43, 12), bodyMat);
                shinMesh.position.y = -0.215;
                shinPivot.add(shinMesh);

                // 霓虹發光舞鞋
                const shoeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.095, 0.25), armorMat);
                shoeMesh.position.set(0, -0.46, 0.05);
                shinPivot.add(shoeMesh);

                const soleMesh = new THREE.Mesh(new THREE.BoxGeometry(0.148, 0.032, 0.26), this.neonMat);
                soleMesh.position.set(0, -0.505, 0.05);
                shinPivot.add(soleMesh);

                return { thigh: thighPivot, shin: shinPivot };
            };

            const leftLeg = buildLeg(1);
            const rightLeg = buildLeg(-1);

            return {
                root,
                hips,
                torso,
                head,
                leftArm,
                rightArm,
                leftLeg,
                rightLeg
            };
        }

        _bindOrbitControls() {
            this.container.addEventListener('pointerdown', (e) => {
                this.isDraggingOrbit = true;
                this.dragStartX = e.clientX;
                this.dragStartYaw = this.userYaw;
            });
            window.addEventListener('pointermove', (e) => {
                if (!this.isDraggingOrbit) return;
                const dx = e.clientX - this.dragStartX;
                this.userYaw = this.dragStartYaw + dx * 0.012;
            });
            window.addEventListener('pointerup', () => {
                this.isDraggingOrbit = false;
            });
        }

        /** 設定目前要示範的舞步 */
        setMove(moveId, options) {
            const move = DANCE_MOVES[moveId] || DANCE_MOVES.idle;
            const opts = options || {};
            this.currentMove = move.id;

            // 更新 3D 霓虹主題色光
            if (this.useWebGL && this.neonMat) {
                this.neonMat.color.setHex(move.color);
                this.neonMat.emissive.setHex(move.color);
                this.stageRingMat.color.setHex(move.color);
                this.moodLight.color.setHex(move.color);
                this.visorMat.emissive.setHex(move.color);
            }

            if (!opts.silent) {
                this.onMoveChange(move);
            }
        }

        setBpm(bpm) {
            this.bpm = Math.max(70, Math.min(180, Number(bpm) || 110));
        }

        /** 設定教學速度倍率（0.6 慢動作教學 / 1.0 原速） */
        setTempoScale(scale) {
            this.tempoScale = Math.max(0.4, Math.min(1.5, Number(scale) || 1.0));
        }

        /** 切換 360 度環繞展示鏡頭 */
        setOrbitMode(enabled) {
            this.orbitMode = Boolean(enabled);
            if (!this.orbitMode) {
                this.userYaw = 0;
            }
        }

        /** 觸發高連擊或 Perfect 時的 360° 炫酷轉圈與跳躍慶祝 */
        triggerCelebration(doSpin) {
            this.celebratePulse = 1.0;
            if (doSpin) {
                this.spinVelocity = Math.PI * 3.8;
            }
        }

        /** 開始自動連續舞步教學秀（依序示範所有手舞足蹈招式） */
        startAutoDemo() {
            this.stopAutoDemo();
            const sequence = ['leftHigh', 'rightHigh', 'leftLow', 'rightLow', 'handsUp', 'freestyle'];
            let idx = 0;
            this.setMove(sequence[0]);
            this.autoDemoTimer = setInterval(() => {
                idx = (idx + 1) % sequence.length;
                this.setMove(sequence[idx]);
            }, 3400);
        }

        stopAutoDemo() {
            if (this.autoDemoTimer) {
                clearInterval(this.autoDemoTimer);
                this.autoDemoTimer = null;
            }
        }

        isAutoDemoRunning() {
            return Boolean(this.autoDemoTimer);
        }

        resize() {
            if (!this.container) return;
            const width = Math.max(140, Math.floor(this.container.clientWidth));
            const height = Math.max(150, Math.floor(this.container.clientHeight));

            if (Math.abs(width - (this._lastObservedW || 0)) <= 1 && Math.abs(height - (this._lastObservedH || 0)) <= 1) {
                return;
            }
            this._lastObservedW = width;
            this._lastObservedH = height;

            if (this.useWebGL && this.renderer && this.camera) {
                this.camera.aspect = width / height;
                this.camera.updateProjectionMatrix();
                this.renderer.setSize(width, height, false);
            } else if (this.fallbackCanvas) {
                this.fallbackCanvas.width = width;
                this.fallbackCanvas.height = height;
            }
        }

        _startLoop() {
            const loop = (now) => {
                const dt = Math.min(0.05, (now - this.lastTime) / 1000);
                this.lastTime = now;
                this._update(dt, now * 0.001);
                this._render();
                requestAnimationFrame(loop);
            };
            requestAnimationFrame(loop);
        }

        _update(dt, timeSec) {
            // 依照曲目 BPM 與教學速度推進節拍相位
            const beatsPerSec = (this.bpm / 60) * this.tempoScale;
            this.phase += dt * beatsPerSec * 0.5;

            // 處理慶祝 360 旋轉衰減
            if (Math.abs(this.spinVelocity) > 0.05) {
                this.spinAngle += this.spinVelocity * dt;
                this.spinVelocity *= Math.pow(0.08, dt);
            } else if (Math.abs(this.spinAngle) > 0.001) {
                // 平滑回正正面朝向玩家
                const wrapped = ((this.spinAngle + Math.PI) % (Math.PI * 2)) - Math.PI;
                this.spinAngle = lerp(wrapped, 0, Math.min(1, dt * 8));
            }

            if (this.celebratePulse > 0) {
                this.celebratePulse = Math.max(0, this.celebratePulse - dt * 2.2);
            }

            const target = computeTargetPose(this.currentMove, this.phase, this.spinAngle);
            const smooth = Math.min(1, dt * 13);
            const cur = this.currentPose;

            Object.keys(cur).forEach((k) => {
                cur[k] = lerp(cur[k], target[k], smooth);
            });

            if (this.useWebGL && this.rig) {
                const r = this.rig;
                r.root.position.y = cur.rootY + this.celebratePulse * 0.14;
                r.root.position.x = cur.rootX;
                r.root.rotation.y = cur.rootRotY;

                r.hips.rotation.z = cur.hipsRotZ;
                r.hips.rotation.y = cur.hipsRotY;

                r.torso.rotation.x = cur.torsoRotX;
                r.torso.rotation.z = cur.torsoRotZ;
                r.torso.rotation.y = cur.torsoRotY;

                r.head.rotation.x = cur.headRotX;
                r.head.rotation.y = cur.headRotY;
                r.head.rotation.z = cur.headRotZ;

                r.leftArm.upper.rotation.x = cur.lArmX;
                r.leftArm.upper.rotation.z = cur.lArmZ;
                r.leftArm.fore.rotation.x = cur.lForeX;

                r.rightArm.upper.rotation.x = cur.rArmX;
                r.rightArm.upper.rotation.z = cur.rArmZ;
                r.rightArm.fore.rotation.x = cur.rForeX;

                r.leftLeg.thigh.rotation.x = cur.lThighX;
                r.leftLeg.thigh.rotation.z = cur.lThighZ;
                r.leftLeg.shin.rotation.x = cur.lShinX;

                r.rightLeg.thigh.rotation.x = cur.rThighX;
                r.rightLeg.thigh.rotation.z = cur.rThighZ;
                r.rightLeg.shin.rotation.x = cur.rShinX;

                // 舞臺光環與浮動 3D 光球律動
                const ringPulse = 1 + Math.sin(this.phase * Math.PI * 2) * 0.045 + this.celebratePulse * 0.08;
                this.stageRing.scale.set(ringPulse, ringPulse, 1);
                this.innerRing.rotation.z = timeSec * 1.4;

                this.orbitOrbs.forEach((orb, i) => {
                    const a = orb.userData.angle + timeSec * (0.7 + (i % 3) * 0.25);
                    orb.position.set(
                        Math.cos(a) * orb.userData.radius,
                        orb.userData.baseY + Math.sin(timeSec * 3 + i) * 0.16,
                        Math.sin(a) * orb.userData.radius
                    );
                    orb.rotation.y = timeSec * 2;
                    orb.rotation.x = timeSec * 1.5;
                });

                // 鏡頭平滑視角（預設微幅電影感搖擺，開啟環繞時 360° 旋轉）
                const camYaw = this.orbitMode
                    ? timeSec * 0.85 + this.userYaw
                    : Math.sin(timeSec * 0.6) * 0.16 + this.userYaw;
                const camRadius = 4.65;
                this.camera.position.x = Math.sin(camYaw) * camRadius;
                this.camera.position.z = Math.cos(camYaw) * camRadius;
                this.camera.position.y = 1.56 + Math.sin(timeSec * 1.1) * 0.07;
                this.camera.lookAt(0, 1.16, 0);
            }
        }

        _render() {
            if (this.useWebGL && this.renderer) {
                this.renderer.render(this.scene, this.camera);
            } else if (this.fallbackCtx) {
                this._renderFallback25D();
            }
        }

        /** 無 WebGL 環境的 2.5D 霓虹立體小人備援繪製 */
        _renderFallback25D() {
            const ctx = this.fallbackCtx;
            const w = this.fallbackCanvas.width;
            const h = this.fallbackCanvas.height;
            const move = DANCE_MOVES[this.currentMove] || DANCE_MOVES.idle;
            const cur = this.currentPose;

            ctx.clearRect(0, 0, w, h);

            const cx = w * 0.5 + cur.rootX * 85;
            const baseY = h * 0.82 - cur.rootY * 75;
            const scale = Math.min(w, h) / 290;

            // 發光舞池橢圓
            ctx.save();
            ctx.strokeStyle = move.hex;
            ctx.lineWidth = 3;
            ctx.shadowColor = move.hex;
            ctx.shadowBlur = 18;
            ctx.beginPath();
            ctx.ellipse(w * 0.5, h * 0.86, 84 * scale, 22 * scale, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();

            // 簡潔霓虹立體骨架小人
            const hipX = cx;
            const hipY = baseY - 68 * scale;
            const shoulderX = hipX + Math.sin(cur.torsoRotZ) * 44 * scale;
            const shoulderY = hipY - Math.cos(cur.torsoRotZ) * 46 * scale;
            const headX = shoulderX + Math.sin(cur.headRotZ) * 20 * scale;
            const headY = shoulderY - 24 * scale;

            ctx.save();
            ctx.lineCap = 'round';
            ctx.shadowColor = move.hex;
            ctx.shadowBlur = 14;

            const drawLimb = (x1, y1, x2, y2, color, lw) => {
                ctx.strokeStyle = color;
                ctx.lineWidth = lw * scale;
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
                ctx.stroke();
            };

            // 軀幹
            drawLimb(hipX, hipY, shoulderX, shoulderY, '#e8f4ff', 14);
            // 左臂（畫面右）
            const lElbowX = shoulderX + 18 * scale + Math.sin(cur.lArmZ) * 32 * scale;
            const lElbowY = shoulderY + Math.cos(cur.lArmZ) * 32 * scale;
            const lHandX = lElbowX + Math.sin(cur.lArmZ - cur.lForeX * 0.5) * 28 * scale;
            const lHandY = lElbowY + Math.cos(cur.lArmZ - cur.lForeX * 0.5) * 28 * scale;
            drawLimb(shoulderX + 14 * scale, shoulderY, lElbowX, lElbowY, '#d8ecff', 9);
            drawLimb(lElbowX, lElbowY, lHandX, lHandY, move.hex, 8);

            // 右臂（畫面左）
            const rElbowX = shoulderX - 18 * scale + Math.sin(cur.rArmZ) * 32 * scale;
            const rElbowY = shoulderY + Math.cos(cur.rArmZ) * 32 * scale;
            const rHandX = rElbowX + Math.sin(cur.rArmZ + cur.rForeX * 0.5) * 28 * scale;
            const rHandY = rElbowY + Math.cos(cur.rArmZ + cur.rForeX * 0.5) * 28 * scale;
            drawLimb(shoulderX - 14 * scale, shoulderY, rElbowX, rElbowY, '#d8ecff', 9);
            drawLimb(rElbowX, rElbowY, rHandX, rHandY, move.hex, 8);

            // 雙腿
            drawLimb(hipX - 10 * scale, hipY, hipX - (18 + cur.rThighZ * 40) * scale, baseY, '#b6d0ff', 10);
            drawLimb(hipX + 10 * scale, hipY, hipX + (18 + cur.lThighZ * 40) * scale, baseY, '#b6d0ff', 10);

            // 頭部與發光護目鏡
            ctx.fillStyle = '#f2f7ff';
            ctx.beginPath();
            ctx.arc(headX, headY, 17 * scale, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = move.hex;
            ctx.fillRect(headX - 11 * scale, headY - 4 * scale, 22 * scale, 7 * scale);
            ctx.restore();
        }
    }

    global.MotionDanceCoach3D = DanceCoach3D;
})(window);
