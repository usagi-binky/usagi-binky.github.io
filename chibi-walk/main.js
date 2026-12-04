import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------
const MODEL_URL = './models/chibi_girl.glb';
const FIELD_HALF = 14;      // 歩ける範囲（原点から±）
const MAX_SPEED = 1.5;      // 1秒あたりの移動量（身長=1）
const ACCEL = 10;           // 速度の追従の速さ
const TURN = 12;            // 向きの追従の速さ

// 目のくぼみ（モデル座標。skin メッシュの形状から計測した値）
const EYES = [
  // outer: 目尻がテクスチャのどちら側か（-1 = 左, +1 = 右）
  { pos: [-0.0495, 0.7033, 0.136], normal: [-0.30, -0.10, 0.95], outer: -1 }, // 向かって左
  { pos: [ 0.0793, 0.7245, 0.137], normal: [ 0.30,  0.00, 0.95], outer: 1 },  // 向かって右
];
const EYE_TILT = Math.atan2(0.7245 - 0.7033, 0.0793 + 0.0495); // 顔の傾き（約9°）
const EYE_DECAL_SIZE = 0.08; // くぼみの縁（まつ毛の位置）まで覆う大きさ

// ---------------------------------------------------------------------------
// レンダラー・シーン
// ---------------------------------------------------------------------------
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
app.appendChild(renderer.domElement);

const SKY = new THREE.Color(0xcfe6f2);
const scene = new THREE.Scene();
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, 9, 22);

const camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.05, 60);

const hemi = new THREE.HemisphereLight(0xffffff, 0xe8d8cc, 1.6);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.9);
sun.position.set(-2, 4, 3);
scene.add(sun);

// トゥーン用の3段階グラデーション
function makeGradientMap(steps) {
  const data = new Uint8Array(steps.map((v) => Math.round(v * 255)));
  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
const gradientMap = makeGradientMap([0.35, 0.7, 1.0]);

// ---------------------------------------------------------------------------
// 地面
// ---------------------------------------------------------------------------
function makeGroundTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#bfe0b4';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#b4d8a8';
  g.fillRect(0, 0, 64, 64);
  g.fillRect(64, 64, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(FIELD_HALF * 2 + 8, FIELD_HALF * 2 + 8).multiplyScalar(1 / 1.6);
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}
const groundSize = FIELD_HALF * 2 + 8;
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(groundSize, groundSize),
  new THREE.MeshToonMaterial({ map: makeGroundTexture(), gradientMap }),
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

// ---------------------------------------------------------------------------
// キャラクター
//   player（位置・向き）
//     ├ shadow（足元の丸い影）
//     └ body（跳ね・揺れ・伸び縮み）
//         └ model（GLB）
// ---------------------------------------------------------------------------
const player = new THREE.Group();
const body = new THREE.Group();
player.add(body);
scene.add(player);

function makeShadow() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(40,60,50,0.45)');
  grd.addColorStop(0.6, 'rgba(40,60,50,0.25)');
  grd.addColorStop(1, 'rgba(40,60,50,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(0.62, 0.5),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.003;
  m.renderOrder = 1;
  return m;
}
const shadow = makeShadow();
player.add(shadow);

// 黒目＋ハイライト＋まつ毛の絵（デカールに貼る）。1px = 1/4000（くぼみの内側の半径が約100px）
function makeEyeTexture(outer) {
  const S = 320;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const cx = S / 2, cy = S / 2;
  const rx = 82, ry = 92; // くぼみ（半径約100px相当）より少し内側

  // 黒目：上が濃く、下に少しだけ茶色を残す
  const iris = g.createLinearGradient(0, cy - ry, 0, cy + ry);
  iris.addColorStop(0, '#0d0809');
  iris.addColorStop(0.55, '#1c1113');
  iris.addColorStop(1, '#4a2b25');
  g.fillStyle = iris;
  g.beginPath();
  g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  g.fill();

  // 瞳孔
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.beginPath();
  g.ellipse(cx, cy + 6, rx * 0.45, ry * 0.5, 0, 0, Math.PI * 2);
  g.fill();

  // 下側のほんのり明るい反射
  g.strokeStyle = 'rgba(160,110,95,0.55)';
  g.lineWidth = 7;
  g.beginPath();
  g.ellipse(cx, cy + 4, rx * 0.72, ry * 0.76, 0, Math.PI * 0.2, Math.PI * 0.8);
  g.stroke();

  // ハイライト（大・小）
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.ellipse(cx - 30, cy - 36, 25, 29, -0.35, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(cx + 30, cy + 38, 11, 0, Math.PI * 2);
  g.fill();

  // まつ毛（上まぶたのライン）：くぼみの上の縁に沿った黒い弧。目尻側を太くしてはねを付ける
  // 目尻が右側にある向きで描き、左目は左右反転する（ハイライトの位置は反転しない）
  g.save();
  if (outer < 0) g.setTransform(-1, 0, 0, 1, S, 0);
  g.fillStyle = '#120c0e';
  g.beginPath();
  g.ellipse(cx + 3, cy + 4, 108, 112, 0, Math.PI * 1.04, Math.PI * 1.98);
  g.ellipse(cx - 2, cy + 14, 92, 92, 0, Math.PI * 1.98, Math.PI * 1.04, true);
  g.closePath();
  g.fill();
  // 目尻のはね
  g.beginPath();
  g.moveTo(cx + 80, cy - 62);
  g.quadraticCurveTo(cx + 116, cy - 64, cx + 136, cy - 86);
  g.quadraticCurveTo(cx + 126, cy - 44, cx + 104, cy - 18);
  g.closePath();
  g.fill();
  // 小さなまつ毛を2本
  for (const [x0, y0, x1, y1, w] of [[66, -84, 92, -112, 9], [36, -100, 52, -128, 8]]) {
    g.beginPath();
    g.moveTo(cx + x0 - w, cy + y0 + 2);
    g.quadraticCurveTo(cx + (x0 + x1) / 2 + w * 0.3, cy + (y0 + y1) / 2, cx + x1, cy + y1);
    g.quadraticCurveTo(cx + (x0 + x1) / 2 + w, cy + (y0 + y1) / 2 + w, cx + x0 + w, cy + y0 + 4);
    g.closePath();
    g.fill();
  }
  g.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

function addEyes(model, skinMesh) {
  model.updateMatrixWorld(true);
  const helper = new THREE.Object3D();
  const size = new THREE.Vector3(EYE_DECAL_SIZE, EYE_DECAL_SIZE, 0.05);
  for (const eye of EYES) {
    const pos = new THREE.Vector3(...eye.pos);
    const n = new THREE.Vector3(...eye.normal).normalize();
    helper.position.copy(pos);
    helper.lookAt(pos.clone().add(n)); // +Z をくぼみの向きに合わせる
    helper.rotateZ(EYE_TILT);          // 顔の傾きに合わせる
    const geo = new DecalGeometry(skinMesh, pos, helper.rotation, size);
    // DecalGeometry はワールド座標で返す。モデルは原点・無回転なので、そのままモデル座標として使える
    const material = new THREE.MeshBasicMaterial({
      map: makeEyeTexture(eye.outer),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const decal = new THREE.Mesh(geo, material);
    decal.name = 'eye';
    decal.renderOrder = 2;
    model.add(decal);
  }
}

function toonify(model) {
  let skin = null;
  model.traverse((o) => {
    if (!o.isMesh) return;
    const old = o.material;
    o.material = new THREE.MeshToonMaterial({
      name: old.name,
      color: old.color.clone(),
      gradientMap,
      side: o.name === 'hair' ? THREE.DoubleSide : THREE.FrontSide,
    });
    old.dispose();
    if (o.name === 'skin') skin = o;
  });
  return skin;
}

const loadingEl = document.getElementById('loading');
let ready = false;
new GLTFLoader().load(
  MODEL_URL,
  (gltf) => {
    const model = gltf.scene;
    const skin = toonify(model);
    if (skin) addEyes(model, skin);
    body.add(model);
    ready = true;
    loadingEl.classList.add('hide');
  },
  undefined,
  (err) => {
    console.error(err);
    loadingEl.textContent = 'モデルを読み込めませんでした';
  },
);

// ---------------------------------------------------------------------------
// 入力：矢印キー / WASD ＋ タッチ（ドラッグした場所にスティックが出る）
// ---------------------------------------------------------------------------
const keys = new Set();
const KEYMAP = {
  ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd',
  ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r',
};
window.addEventListener('keydown', (e) => {
  const k = KEYMAP[e.code];
  if (!k) return;
  keys.add(k);
  e.preventDefault();
  hideHint();
});
window.addEventListener('keyup', (e) => {
  const k = KEYMAP[e.code];
  if (k) keys.delete(k);
});
window.addEventListener('blur', () => keys.clear());

const STICK_R = 56;
const stickEl = document.getElementById('stick');
const knobEl = stickEl.querySelector('i');
const touch = { id: null, ox: 0, oy: 0, x: 0, y: 0 }; // x,y は -1..1

function setKnob(dx, dy) {
  knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
}
app.addEventListener('pointerdown', (e) => {
  if (touch.id !== null) return;
  touch.id = e.pointerId;
  touch.ox = e.clientX;
  touch.oy = e.clientY;
  touch.x = touch.y = 0;
  stickEl.style.left = `${e.clientX}px`;
  stickEl.style.top = `${e.clientY}px`;
  setKnob(0, 0);
  stickEl.classList.add('on');
  app.setPointerCapture(e.pointerId);
  hideHint();
});
app.addEventListener('pointermove', (e) => {
  if (e.pointerId !== touch.id) return;
  let dx = e.clientX - touch.ox;
  let dy = e.clientY - touch.oy;
  const len = Math.hypot(dx, dy);
  if (len > STICK_R) {
    dx *= STICK_R / len;
    dy *= STICK_R / len;
  }
  setKnob(dx, dy);
  // 少しの指ブレは無視して、そこから先はなめらかに速くする
  const dead = 6;
  const m = Math.max(0, Math.min(len, STICK_R) - dead) / (STICK_R - dead);
  const l = Math.hypot(dx, dy) || 1;
  touch.x = (dx / l) * m;
  touch.y = (dy / l) * m;
});
function endTouch(e) {
  if (e.pointerId !== touch.id) return;
  touch.id = null;
  touch.x = touch.y = 0;
  stickEl.classList.remove('on');
}
app.addEventListener('pointerup', endTouch);
app.addEventListener('pointercancel', endTouch);
app.addEventListener('contextmenu', (e) => e.preventDefault());

const hintEl = document.getElementById('hint');
let hintHidden = false;
function hideHint() {
  if (hintHidden) return;
  hintHidden = true;
  hintEl.classList.add('hide');
}

// 入力を地面上の向き（x, z）にする。カメラは常に -Z 方向を向いているので、画面の上 = -Z
const inputDir = new THREE.Vector2();
function readInput() {
  let x = (keys.has('r') ? 1 : 0) - (keys.has('l') ? 1 : 0);
  let z = (keys.has('d') ? 1 : 0) - (keys.has('u') ? 1 : 0);
  const kl = Math.hypot(x, z);
  if (kl > 0) {
    x /= kl;
    z /= kl;
  } else {
    x = touch.x;
    z = touch.y;
  }
  return inputDir.set(x, z);
}

// ---------------------------------------------------------------------------
// 動き
// ---------------------------------------------------------------------------
const velocity = new THREE.Vector2();
let yaw = 0;          // 0 = +Z（カメラ側）を向く
let walkPhase = 0;
let walkWeight = 0;   // 0 = 待機, 1 = 歩き
let time = 0;

function damp(current, target, rate, dt) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}
function angleDelta(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function updatePlayer(dt) {
  const dir = readInput();
  const targetVX = dir.x * MAX_SPEED;
  const targetVZ = dir.y * MAX_SPEED;
  velocity.x = damp(velocity.x, targetVX, ACCEL, dt);
  velocity.y = damp(velocity.y, targetVZ, ACCEL, dt);

  player.position.x = THREE.MathUtils.clamp(player.position.x + velocity.x * dt, -FIELD_HALF, FIELD_HALF);
  player.position.z = THREE.MathUtils.clamp(player.position.z + velocity.y * dt, -FIELD_HALF, FIELD_HALF);

  const speed = velocity.length();
  const speedRatio = Math.min(1, speed / MAX_SPEED);

  // 進む方向に体を向ける（入力がある間だけ）
  if (dir.lengthSq() > 0.0025) {
    const targetYaw = Math.atan2(dir.x, dir.y);
    yaw += angleDelta(yaw, targetYaw) * (1 - Math.exp(-TURN * dt));
  }
  player.rotation.y = yaw;

  // 歩き/待機のブレンド
  walkWeight = damp(walkWeight, speedRatio > 0.08 ? 1 : 0, 8, dt);

  // 歩き：1歩ごとに小さく跳ねて、左右交互に傾く
  //   sin の半周期 = 1歩。|sin| で跳ね、sin の符号で左右が入れ替わる
  walkPhase += dt * Math.PI * (2.6 + 2.2 * speedRatio);
  const s = Math.sin(walkPhase);
  const hop = Math.abs(s);
  const hopY = hop * 0.055 * walkWeight;
  const roll = s * 0.11 * walkWeight;
  const lean = 0.07 * walkWeight * speedRatio;
  // 着地の瞬間だけ少しつぶれる
  const land = Math.pow(1 - hop, 6) * 0.05 * walkWeight;

  // 待機：ゆっくり上下（足は地面につけたまま、体が伸び縮み）
  const breath = Math.sin(time * 2.4);
  const idle = 1 - walkWeight;
  const idleStretch = breath * 0.022 * idle;
  const idleRoll = Math.sin(time * 1.2) * 0.02 * idle;

  body.position.y = hopY;
  body.rotation.set(lean, 0, roll + idleRoll);
  const sy = 1 + idleStretch - land;
  const sxz = 1 - idleStretch * 0.5 + land * 0.6;
  body.scale.set(sxz, sy, sxz);

  // 影は跳ねると少し小さく薄く
  const shadowScale = 1 - hopY * 2.5;
  shadow.scale.setScalar(shadowScale);
  shadow.material.opacity = 0.9 - hopY * 4;
}

// ---------------------------------------------------------------------------
// カメラ（後ろ上からゆったり追いかける）
// ---------------------------------------------------------------------------
const camTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();
function cameraOffset() {
  // 縦長の画面では少し引いて全身が入るようにする
  const aspect = window.innerWidth / window.innerHeight;
  const dist = aspect < 1 ? 3.0 + (1 - aspect) * 1.1 : 3.0;
  return new THREE.Vector3(0, dist * 0.4, dist);
}
let offset = cameraOffset();
function updateCamera(dt, snap = false) {
  camTarget.set(player.position.x, 0.48, player.position.z);
  const desired = camPos.copy(camTarget).add(offset);
  if (snap) camera.position.copy(desired);
  else camera.position.lerp(desired, 1 - Math.exp(-6 * dt));
  camera.lookAt(camera.position.x - offset.x, 0.48, camera.position.z - offset.z);
}

function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  offset = cameraOffset();
}
window.addEventListener('resize', onResize);

// ---------------------------------------------------------------------------
// ループ
// ---------------------------------------------------------------------------
// 確認用（ブラウザのコンソールから触れる）
const debug = { freezeCamera: false, player, body, camera };
window.__game = debug;

updateCamera(0, true);
const timer = new THREE.Timer();
timer.connect(document);
renderer.setAnimationLoop((timestamp) => {
  timer.update(timestamp);
  const dt = Math.min(timer.getDelta(), 1 / 20);
  time += dt;
  if (ready) updatePlayer(dt);
  if (!debug.freezeCamera) updateCamera(dt);
  renderer.render(scene, camera);
});

