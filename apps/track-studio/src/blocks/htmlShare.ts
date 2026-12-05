/** 单文件演示网页（阶段 22 重构版 5.0 §4）。
 *
 * ## 它是什么
 *
 * 一个**离线** HTML：双击打开就能看静帧、点播放能看光点沿轨迹走、hover 有信息卡、
 * 能切跟随/全景。没有 CDN、没有远程图片、没有运行时 fetch、没有 `eval`。
 *
 * ## 为什么在 TS 里拼字符串
 *
 * 复用 `CAPSULE_METRICS` 与 `buildHoverCards` 的**结果**（尺寸常量与文案），
 * 而不是让 HTML 里再写一套"看起来差不多"的渲染。凡是能在构建期算好的
 * （投影、卡片文案、时间轴），都不放进运行时。
 *
 * ## 安全
 *
 * - 所有用户文本走 `escapeHtml`；JSON payload 里 `<` 转成 `\u003c`，防止提前闭合 `<script>`；
 * - 只嵌缩略图 dataURL（不嵌原图），CSP 只允许 inline 与 data: 图片；
 * - 体积超阈值给 warning / 直接拒绝，不生成"半个文件"。
 */

import type { EditableJourney } from '../core/editorModel';
import type { InspectCard } from './inspect';
import { CAPSULE_METRICS } from './capsule';

export interface HtmlSharePhoto {
  id: string;
  /** 缩略图 dataURL（可空：虚拟点没有）。 */
  thumb: string;
  kind: 'place' | 'virtual';
  virtualType?: string;
  /** 命中卡片（与 App 内逐字一致）。 */
  card: InspectCard;
  lat: number;
  lng: number;
}

export interface HtmlShareRoute {
  fromId: string;
  toId: string;
  mode: string;
  card: InspectCard;
}

export interface HtmlShareInput {
  draft: EditableJourney;
  photos: readonly HtmlSharePhoto[];
  routes: readonly HtmlShareRoute[];
}

export interface HtmlShareResult {
  html: string;
  size: number;
  warnings: string[];
}

/** 8MB 目标，15MB 硬上限（§4.3）。 */
export const HTML_SHARE_TARGET_BYTES = 8 * 1024 * 1024;
export const HTML_SHARE_MAX_BYTES = 15 * 1024 * 1024;

/** HTML 文本转义：用户输入只以纯文本出现。 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** JSON 进 `<script>` 前把 `<` 转义，避免 `</script>` 提前闭合。 */
function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '');
}

/** 文件名安全化：去掉路径分隔符与控制字符。 */
export function safeFileName(title: string): string {
  const base = (title || '旅程演示').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 40);
  return `${base || '旅程演示'}.html`;
}

/**
 * 生成单文件 HTML。
 *
 * 纯函数：同一份输入每次产出逐字节相同（不含时间戳、不含随机数）。
 */
export function buildHtmlShare(input: HtmlShareInput): HtmlShareResult {
  const warnings: string[] = [];
  const title = input.draft.title || '我的旅程';
  const points = input.photos.map((photo) => ({
    id: photo.id,
    x: photo.lng,
    y: photo.lat,
    kind: photo.kind,
    virtualType: photo.virtualType ?? null,
    thumb: photo.thumb,
    card: photo.card,
  }));

  const payload = {
    title,
    points,
    routes: input.routes.map((route) => ({
      from: route.fromId,
      to: route.toId,
      mode: route.mode,
      card: route.card,
    })),
    metrics: CAPSULE_METRICS,
  };

  const json = safeJson(payload);
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" />
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: dark; }
  html, body { margin: 0; height: 100%; background: #070d16; color: #e2e8f0;
    font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; }
  #stage { position: fixed; inset: 0; }
  canvas { display: block; width: 100%; height: 100%; }
  .bar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%);
    display: flex; align-items: center; gap: 8px; padding: 8px 10px;
    background: rgba(8,18,31,.86); border: 1px solid rgba(148,163,184,.28);
    border-radius: 14px; backdrop-filter: blur(10px); }
  button { font: inherit; font-size: 12px; color: #e2e8f0; background: transparent;
    border: 1px solid rgba(148,163,184,.35); border-radius: 999px; padding: 6px 12px; cursor: pointer; }
  button:hover { border-color: #38bdf8; }
  button.on { background: #38bdf8; color: #04121f; border-color: #38bdf8; }
  input[type=range] { width: 180px; accent-color: #38bdf8; }
  .title { position: fixed; left: 20px; top: 16px; font-size: 14px; font-weight: 600;
    text-shadow: 0 2px 8px rgba(0,0,0,.6); }
  .hint { position: fixed; right: 20px; top: 18px; font-size: 11px; color: #94a3b8; }
  .card { position: fixed; z-index: 5; width: 220px; padding: 8px 10px;
    background: rgba(8,18,31,.94); border: 1px solid rgba(148,163,184,.3);
    border-radius: 12px; pointer-events: none; box-shadow: 0 10px 28px rgba(0,0,0,.45); }
  .card p { margin: 0; }
  .card .t { font-size: 12px; font-weight: 600; }
  .card .s { margin-top: 2px; font-size: 11px; color: #94a3b8; }
  .card .d { margin-top: 4px; font-size: 10px; color: #94a3b8;
    font-family: ui-monospace, Menlo, Consolas, monospace; }
</style>
</head>
<body>
<div id="stage"><canvas id="cv"></canvas></div>
<p class="title">${escapeHtml(title)}</p>
<p class="hint">点击播放 · hover 看信息</p>
<div class="bar">
  <button id="play">播放</button>
  <input id="seek" type="range" min="0" max="1000" value="0" aria-label="进度" />
  <button id="follow" class="on">跟随</button>
  <button id="panorama">全景</button>
</div>
<div id="card" class="card" hidden><p class="t"></p><p class="s"></p><p class="d"></p></div>
<script>
const DATA = ${json};
(function () {
  const cv = document.getElementById('cv');
  const ctx = cv.getContext('2d');
  const card = document.getElementById('card');
  const seek = document.getElementById('seek');
  const btnPlay = document.getElementById('play');
  const btnFollow = document.getElementById('follow');
  const btnPano = document.getElementById('panorama');
  const MET = DATA.metrics;
  let mode = 'follow';
  let playing = false;
  let progress = 0;
  let last = 0;
  let dpr = 1, W = 0, H = 0;

  function mercX(lng) { return (lng + 180) / 360; }
  function mercY(lat) {
    const s = Math.sin((lat * Math.PI) / 180);
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  }
  const PTS = DATA.points.map((p) => ({ ...p, mx: mercX(p.x), my: mercY(p.y) }));

  function bounds() {
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const p of PTS) { minX = Math.min(minX, p.mx); maxX = Math.max(maxX, p.mx);
      minY = Math.min(minY, p.my); maxY = Math.max(maxY, p.my); }
    return { minX, maxX, minY, maxY };
  }
  const B = bounds();

  function fitScale() {
    const spanX = Math.max(B.maxX - B.minX, 1e-6);
    const spanY = Math.max(B.maxY - B.minY, 1e-6);
    return Math.min((W - 120) / spanX, (H - 160) / spanY);
  }

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function project() {
    const scale = mode === 'panorama' ? fitScale() : fitScale() * 1.9;
    const cx = mode === 'panorama' ? (B.minX + B.maxX) / 2 : PTS[Math.min(PTS.length - 1, Math.floor(progress * (PTS.length - 1)))].mx;
    const cy = mode === 'panorama' ? (B.minY + B.maxY) / 2 : PTS[Math.min(PTS.length - 1, Math.floor(progress * (PTS.length - 1)))].my;
    return { scale, ox: W / 2, oy: H / 2, cx, cy };
  }

  function toScreen(p, pr) {
    return { x: pr.ox + (p.mx - pr.cx) * pr.scale, y: pr.oy + (p.my - pr.cy) * pr.scale };
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }

  function capsule(p, pr, s) {
    const m = p.kind === 'virtual' ? MET.virtual : MET.photo;
    const w = m.w * s, h = m.h * s, tail = m.tail * s;
    const x = p.sx - w / 2, y = p.sy - tail - h;
    ctx.save();
    ctx.shadowBlur = 5; ctx.shadowColor = 'rgba(56,189,248,0.45)';
    ctx.fillStyle = 'rgba(8,18,31,0.94)';
    ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.2;
    roundRect(x, y, w, h, m.radius * s); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(p.sx - Math.max(2, w * 0.14), y + h - 1);
    ctx.lineTo(p.sx, p.sy);
    ctx.lineTo(p.sx + Math.max(2, w * 0.14), y + h - 1);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    if (p.img) {
      ctx.save(); roundRect(x, y, w, h, m.radius * s); ctx.clip();
      const iw = p.img.width || w, ih = p.img.height || h;
      const k = Math.min(w / iw, h / ih);
      ctx.drawImage(p.img, x + (w - iw * k) / 2, y + (h - ih * k) / 2, iw * k, ih * k);
      ctx.restore();
    }
    p.box = { left: x, top: y, right: x + w, bottom: p.sy };
  }

  function draw() {
    if (!W) return;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#070d16'; ctx.fillRect(0, 0, W, H);
    const pr = project();
    PTS.forEach((p) => { const s = toScreen(p, pr); p.sx = s.x; p.sy = s.y; });

    // 轨迹
    ctx.strokeStyle = 'rgba(125,211,252,0.55)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    PTS.forEach((p, i) => (i ? ctx.lineTo(p.sx, p.sy) : ctx.moveTo(p.sx, p.sy)));
    ctx.stroke();

    // 已走的部分
    const cut = Math.max(1, Math.round(progress * (PTS.length - 1)));
    ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let i = 0; i <= cut && i < PTS.length; i += 1) {
      if (i === 0) ctx.moveTo(PTS[0].sx, PTS[0].sy); else ctx.lineTo(PTS[i].sx, PTS[i].sy);
    }
    ctx.stroke();

    PTS.forEach((p) => capsule(p, pr, 1));

    // 光点
    const head = PTS[Math.min(PTS.length - 1, cut)];
    if (head) {
      ctx.beginPath(); ctx.fillStyle = '#38bdf8';
      ctx.arc(head.sx, head.sy, 4.5, 0, Math.PI * 2); ctx.fill();
    }
  }

  function hit(x, y) {
    for (let i = PTS.length - 1; i >= 0; i -= 1) {
      const b = PTS[i].box;
      if (b && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return PTS[i];
    }
    return null;
  }

  function showCard(p, cx, cy) {
    if (!p) { card.hidden = true; return; }
    const c = p.card;
    card.querySelector('.t').textContent = c.title;
    const s = card.querySelector('.s'); s.textContent = c.subtitle || ''; s.hidden = !c.subtitle;
    const d = card.querySelector('.d'); d.textContent = c.detail || ''; d.hidden = !c.detail;
    card.hidden = false;
    card.style.left = Math.min(window.innerWidth - 236, cx + 12) + 'px';
    card.style.top = Math.min(window.innerHeight - 90, cy + 12) + 'px';
  }

  cv.addEventListener('pointermove', (event) => {
    const rect = cv.getBoundingClientRect();
    showCard(hit(event.clientX - rect.left, event.clientY - rect.top), event.clientX, event.clientY);
  });
  cv.addEventListener('pointerleave', () => { card.hidden = true; });

  btnPlay.addEventListener('click', () => {
    playing = !playing; btnPlay.textContent = playing ? '暂停' : '播放';
    if (playing) { last = performance.now(); requestAnimationFrame(tick); }
  });
  seek.addEventListener('input', () => { progress = Number(seek.value) / 1000; draw(); });
  btnFollow.addEventListener('click', () => { mode = 'follow'; btnFollow.classList.add('on'); btnPano.classList.remove('on'); draw(); });
  btnPano.addEventListener('click', () => { mode = 'panorama'; btnPano.classList.add('on'); btnFollow.classList.remove('on'); draw(); });

  function tick(now) {
    if (!playing) return;
    const dt = Math.min(50, now - last); last = now;
    progress = Math.min(1, progress + dt / 6000);
    seek.value = String(Math.round(progress * 1000));
    draw();
    if (progress >= 1) { playing = false; btnPlay.textContent = '播放'; return; }
    requestAnimationFrame(tick);
  }

  // 缩略图预解码（dataURL，不联网）
  let pending = PTS.filter((p) => p.thumb).length;
  if (pending === 0) resize();
  PTS.forEach((p) => {
    if (!p.thumb) return;
    const img = new Image();
    img.onload = () => { p.img = img; pending -= 1; if (pending === 0) resize(); };
    img.onerror = () => { pending -= 1; if (pending === 0) resize(); };
    img.src = p.thumb;
  });
  window.addEventListener('resize', resize);
  resize();
})();
</script>
</body>
</html>`;

  const size = new TextEncoder().encode(html).length;
  if (size > HTML_SHARE_MAX_BYTES) {
    throw new Error(
      `演示网页 ${(size / 1024 / 1024).toFixed(1)}MB 超过 15MB 上限：请减少照片或降低缩略图质量。`,
    );
  }
  if (size > HTML_SHARE_TARGET_BYTES) {
    warnings.push(`文件 ${(size / 1024 / 1024).toFixed(1)}MB 偏大（目标 < 8MB），发给别人可能加载较慢。`);
  }
  return { html, size, warnings };
}
