/** 单文件演示网页（阶段 22 重构版 6.0）。
 *
 * 打开即效果图式静帧；点播放后光点沿**完整轨迹**按弧长连续移动；可拖进度条；
 * 默认全景、可切跟随；hover 照片/虚拟点/轨迹弹卡；全程离线。
 *
 * ## 为什么 payload 变大了
 *
 * 5.0 只嵌了点位与直线，播放只能"点位跳变" —— 用户看到的就是"点了不动/一闪而过"。
 * 6.0 把**轨迹采样**、弧长、省界、hover 文案、相机默认值一起嵌进去：
 * 播放按 `meters` 插值，不再按数组下标跳。
 *
 * ## 安全
 *
 * - 用户文本 `escapeHtml`；JSON 里 `<` → `\u003c`，`\u2028/\u2029` 去掉；
 * - CSP 只允许 inline 与 data:，`connect-src 'none'`；
 * - 不含 `Date.now()` / `Math.random()`：同输入逐字节一致；
 * - 只嵌缩略图，8MB 警告、15MB 拒绝。
 */

import type { EditableJourney } from '../core/editorModel';
import type { InspectCard } from './inspect';
import { CAPSULE_METRICS } from './capsule';

export interface SharePointPayload {
  id: string;
  kind: 'place' | 'virtual';
  virtualType?: string;
  name: string;
  note?: string;
  lat: number;
  lng: number;
  thumb: string;
  multi: boolean;
  /** 在轨迹上的弧长位置（米）。 */
  arcPosition: number;
  card: InspectCard;
}

export interface ShareRoutePayload {
  from: string;
  to: string;
  mode: string;
  color: string;
  dash: number[];
  distance: number;
  startMeters: number;
  endMeters: number;
  card: InspectCard;
}

export interface ShareOutlineRing {
  /** [lng, lat] 序列（已抽稀）。 */
  points: [number, number][];
}

export interface HtmlShareInput {
  draft: EditableJourney;
  points: readonly SharePointPayload[];
  routes: readonly ShareRoutePayload[];
  track: readonly { lat: number; lng: number; meters: number }[];
  totalMeters: number;
  durationMs: number;
  outline: readonly ShareOutlineRing[];
}

export interface HtmlShareResult {
  html: string;
  size: number;
  warnings: string[];
}

export const HTML_SHARE_TARGET_BYTES = 8 * 1024 * 1024;
export const HTML_SHARE_MAX_BYTES = 15 * 1024 * 1024;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '')
    .replace(/\u2029/g, '');
}

export function safeFileName(title: string): string {
  const base = (title || '旅程演示').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 40);
  return `${base || '旅程演示'}.html`;
}

/** 生成单文件 HTML（纯函数：同输入逐字节一致）。 */
export function buildHtmlShare(input: HtmlShareInput): HtmlShareResult {
  const warnings: string[] = [];
  const title = input.draft.title || '我的旅程';

  const payload = {
    version: 2,
    title,
    theme: 'dark' as const,
    defaultCamera: 'panorama' as const,
    availableCameras: ['panorama', 'follow'] as const,
    metrics: CAPSULE_METRICS,
    points: input.points,
    routes: input.routes,
    track: input.track,
    outline: input.outline,
    totalMeters: input.totalMeters,
    durationMs: input.durationMs,
  };

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'" />
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: dark; }
  html, body { margin: 0; height: 100%; background: #070d16; color: #e2e8f0;
    font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; overflow: hidden; }
  #cv { display: block; width: 100vw; height: 100vh; }
  .head { position: fixed; left: 24px; top: 20px; pointer-events: none; }
  .head h1 { margin: 0; font-size: clamp(18px, 2.4vw, 30px); font-weight: 700;
    letter-spacing: .01em; text-shadow: 0 2px 12px rgba(0,0,0,.7); }
  .head p { margin: 6px 0 0; font-size: 12px; color: #94a3b8; }
  .start { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%);
    display: flex; align-items: center; gap: 10px; padding: 14px 22px; font-size: 15px;
    color: #04121f; background: #38bdf8; border: 0; border-radius: 999px;
    box-shadow: 0 16px 40px rgba(56,189,248,.35); cursor: pointer; }
  .start[hidden] { display: none; }
  .bar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%);
    display: flex; align-items: center; gap: 8px; padding: 8px 10px; max-width: calc(100vw - 24px);
    background: rgba(8,18,31,.9); border: 1px solid rgba(148,163,184,.28);
    border-radius: 14px; backdrop-filter: blur(10px); }
  button { font: inherit; font-size: 12px; color: #e2e8f0; background: transparent;
    border: 1px solid rgba(148,163,184,.35); border-radius: 999px; padding: 6px 12px; cursor: pointer; }
  button:hover { border-color: #38bdf8; }
  button.on { background: #38bdf8; color: #04121f; border-color: #38bdf8; }
  input[type=range] { width: min(240px, 32vw); accent-color: #38bdf8; }
  .card { position: fixed; z-index: 5; width: 220px; padding: 8px 10px;
    background: rgba(8,18,31,.95); border: 1px solid rgba(148,163,184,.3);
    border-radius: 12px; pointer-events: none; box-shadow: 0 10px 28px rgba(0,0,0,.45); }
  .card[hidden] { display: none; }
  .card p { margin: 0; }
  .card .t { font-size: 12px; font-weight: 600; }
  .card .s { margin-top: 2px; font-size: 11px; color: #94a3b8; }
  .card .d { margin-top: 4px; font-size: 10px; color: #94a3b8;
    font-family: ui-monospace, Menlo, Consolas, monospace; }
  @media (max-width: 520px) { .head { left: 14px; top: 12px; } input[type=range] { width: 30vw; } }
</style>
</head>
<body>
<canvas id="cv"></canvas>
<div class="head"><h1>${escapeHtml(title)}</h1><p>离线演示 · 拖动进度条可回看</p></div>
<button class="start" id="start">▶ 播放演示</button>
<div class="bar">
  <button id="play">播放</button>
  <input id="seek" type="range" min="0" max="1000" value="0" aria-label="进度" />
  <button id="pano" class="on">全景</button>
  <button id="follow">跟随</button>
</div>
<div id="card" class="card" hidden><p class="t"></p><p class="s"></p><p class="d"></p></div>
<script>
const DATA = ${safeJson(payload)};
(function () {
  const cv = document.getElementById('cv');
  const ctx = cv.getContext('2d');
  const cardEl = document.getElementById('card');
  const seek = document.getElementById('seek');
  const btnPlay = document.getElementById('play');
  const btnPano = document.getElementById('pano');
  const btnFollow = document.getElementById('follow');
  const btnStart = document.getElementById('start');

  const PTS = DATA.points;
  const TRACK = DATA.track;
  const TOTAL = DATA.totalMeters || 0;
  const DURATION = DATA.durationMs || 12000;
  const MET = DATA.metrics;

  let mode = DATA.defaultCamera === 'follow' ? 'follow' : 'panorama';
  let playing = false;
  let progress = 0;
  let dragging = false;
  let raf = 0;
  let lastMs = 0;
  let W = 0, H = 0, dpr = 1;
  let view = null;
  let screenPts = [];
  let screenTrack = [];

  function currentMeters() { return Math.max(0, Math.min(1, progress)) * TOTAL; }

  function pointAt(meters) {
    if (!TRACK.length) return null;
    if (meters <= TRACK[0].meters) return TRACK[0];
    const last = TRACK[TRACK.length - 1];
    if (meters >= last.meters) return last;
    let lo = 0, hi = TRACK.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (TRACK[mid].meters <= meters) lo = mid; else hi = mid;
    }
    const a = TRACK[lo], b = TRACK[hi];
    const span = b.meters - a.meters;
    const t = span > 0 ? (meters - a.meters) / span : 0;
    return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t, meters };
  }

  function until(meters) {
    const out = [];
    for (const s of TRACK) { if (s.meters > meters) break; out.push(s); }
    const head = pointAt(meters);
    if (head && (!out.length || out[out.length - 1].meters < meters)) out.push(head);
    return out;
  }

  function panoView() {
    if (!PTS.length) return { centerLat: 35, centerLng: 105, spanLat: 20, spanLng: 30 };
    let minLat = PTS[0].lat, maxLat = PTS[0].lat, minLng = PTS[0].lng, maxLng = PTS[0].lng;
    for (const p of PTS) {
      minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat);
      minLng = Math.min(minLng, p.lng); maxLng = Math.max(maxLng, p.lng);
    }
    const aspect = W > 0 && H > 0 ? W / H : 1.6;
    const pad = 0.18;
    const spanLatRaw = Math.max(maxLat - minLat, 0.02);
    const spanLngRaw = Math.max(maxLng - minLng, 0.02 * Math.max(aspect, 0.5));
    let spanLat = spanLatRaw * (1 + pad * 2);
    let spanLng = spanLngRaw * (1 + pad * 2);
    if (spanLng / spanLat < aspect) spanLng = spanLat * aspect; else spanLat = spanLng / aspect;
    return { centerLat: (minLat + maxLat) / 2, centerLng: (minLng + maxLng) / 2, spanLat, spanLng };
  }

  function followView(center, pano) {
    return {
      centerLat: center.lat,
      centerLng: center.lng,
      spanLat: Math.max(pano.spanLat * 0.45, 0.02),
      spanLng: Math.max(pano.spanLng * 0.45, 0.02),
    };
  }

  function toScreen(lat, lng) {
    return {
      x: W / 2 + ((lng - view.centerLng) / view.spanLng) * W,
      y: H / 2 - ((lat - view.centerLat) / view.spanLat) * H,
    };
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }

  function grid() {
    const step = niceStep(view.spanLng / 6);
    ctx.save();
    ctx.strokeStyle = 'rgba(148,163,184,0.10)';
    ctx.lineWidth = 1;
    const startLng = Math.ceil((view.centerLng - view.spanLng / 2) / step) * step;
    for (let lng = startLng; lng <= view.centerLng + view.spanLng / 2; lng += step) {
      const x = toScreen(view.centerLat, lng).x;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    const startLat = Math.ceil((view.centerLat - view.spanLat / 2) / step) * step;
    for (let lat = startLat; lat <= view.centerLat + view.spanLat / 2; lat += step) {
      const y = toScreen(lat, view.centerLng).y;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.restore();
  }

  function niceStep(raw) {
    const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-6))));
    const norm = raw / pow;
    const mult = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10;
    return mult * pow;
  }

  function outline() {
    if (!DATA.outline || !DATA.outline.length) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(148,163,184,0.34)';
    ctx.lineWidth = 1;
    for (const ring of DATA.outline) {
      ctx.beginPath();
      ring.points.forEach((pair, index) => {
        const p = toScreen(pair[1], pair[0]);
        if (index === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
    }
    ctx.restore();
  }

  function routeSegments() {
    // 每段：从 from.arcPosition 到 to.arcPosition 的轨迹切片
    DATA.routes.forEach((route) => {
      const from = PTS.find((p) => p.id === route.from);
      const to = PTS.find((p) => p.id === route.to);
      if (!from || !to) return;
      const a = Math.min(from.arcPosition, to.arcPosition);
      const b = Math.max(from.arcPosition, to.arcPosition);
      const slice = TRACK.filter((s) => s.meters >= a && s.meters <= b);
      ctx.save();
      ctx.setLineDash(route.dash && route.dash.length ? route.dash : []);
      ctx.strokeStyle = route.color || 'rgba(125,211,252,0.5)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      slice.forEach((s, i) => {
        const p = toScreen(s.lat, s.lng);
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.restore();
    });
  }

  function walked() {
    const meters = currentMeters();
    const slice = until(meters);
    if (slice.length < 2) return;
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    slice.forEach((s, i) => {
      const p = toScreen(s.lat, s.lng);
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
    ctx.restore();
  }

  function capsule(point, screen) {
    const m = point.kind === 'virtual' ? MET.virtual : MET.photo;
    const w = m.w, h = m.h, tail = m.tail;
    const x = screen.x - w / 2, y = screen.y - tail - h;
    ctx.save();
    ctx.shadowBlur = 5; ctx.shadowColor = 'rgba(56,189,248,0.45)';
    ctx.fillStyle = 'rgba(8,18,31,0.94)';
    ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.2;
    roundRect(x, y, w, h, m.radius); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(screen.x - Math.max(2, w * 0.14), y + h - 1);
    ctx.lineTo(screen.x, screen.y);
    ctx.lineTo(screen.x + Math.max(2, w * 0.14), y + h - 1);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    if (point.img) {
      ctx.save(); roundRect(x, y, w, h, m.radius); ctx.clip();
      const iw = point.img.width || w, ih = point.img.height || h;
      const k = Math.min(w / iw, h / ih);
      ctx.drawImage(point.img, x + (w - iw * k) / 2, y + (h - ih * k) / 2, iw * k, ih * k);
      ctx.restore();
    }
    if (point.multi) {
      ctx.save(); ctx.beginPath(); ctx.fillStyle = '#38bdf8';
      ctx.arc(x + w - 4, y + 4, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(8,18,31,0.94)'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.restore();
    }
    screen.w = w; screen.h = h + tail;
  }

  function draw() {
    if (!W) return;
    const meters = currentMeters();
    const head = pointAt(meters);
    const pano = panoView();
    view = mode === 'follow' && head ? followView(head, pano) : pano;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#070d16'; ctx.fillRect(0, 0, W, H);

    grid();
    outline();
    routeSegments();
    walked();

    screenPts = PTS.map((p) => {
      const s = toScreen(p.lat, p.lng);
      s.id = p.id; s.kind = p.kind;
      return s;
    });
    screenPts.forEach((s, index) => capsule(PTS[index], s));

    if (head) {
      const p = toScreen(head.lat, head.lng);
      ctx.beginPath(); ctx.fillStyle = '#e0f2fe';
      ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(56,189,248,0.9)'; ctx.lineWidth = 2; ctx.stroke();
    }
    screenTrack = TRACK.map((s) => toScreen(s.lat, s.lng));
  }

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    draw();
  }

  function setPlaying(next) {
    playing = next;
    btnPlay.textContent = progress >= 1 ? '重播' : playing ? '暂停' : '播放';
    btnStart.hidden = progress > 0 || playing;
    if (playing) {
      if (progress >= 1) progress = 0;
      lastMs = 0;
      raf = requestAnimationFrame(tick);
    } else if (raf) {
      cancelAnimationFrame(raf); raf = 0;
    }
  }

  function tick(now) {
    if (!playing) return;
    if (!lastMs) lastMs = now;
    const delta = Math.min(64, now - lastMs);
    lastMs = now;
    progress = Math.min(1, progress + delta / DURATION);
    seek.value = String(Math.round(progress * 1000));
    draw();
    if (progress >= 1) { setPlaying(false); return; }
    raf = requestAnimationFrame(tick);
  }

  function seekTo(value) {
    progress = Math.max(0, Math.min(1, value / 1000));
    draw();
    btnPlay.textContent = progress >= 1 ? '重播' : playing ? '暂停' : '播放';
    btnStart.hidden = progress > 0 || playing;
  }

  seek.addEventListener('pointerdown', () => { dragging = true; if (playing) setPlaying(false); });
  seek.addEventListener('input', () => seekTo(Number(seek.value)));
  seek.addEventListener('change', () => { dragging = false; });
  window.addEventListener('pointerup', () => { dragging = false; });

  btnPlay.addEventListener('click', () => setPlaying(!playing));
  btnStart.addEventListener('click', () => { progress = 0; setPlaying(true); });
  btnPano.addEventListener('click', () => { mode = 'panorama'; btnPano.classList.add('on'); btnFollow.classList.remove('on'); draw(); });
  btnFollow.addEventListener('click', () => { mode = 'follow'; btnFollow.classList.add('on'); btnPano.classList.remove('on'); draw(); });

  cv.addEventListener('pointermove', (event) => {
    const rect = cv.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    let found = null;
    for (let i = screenPts.length - 1; i >= 0; i -= 1) {
      const p = screenPts[i];
      if (x >= p.x - p.w / 2 && x <= p.x + p.w / 2 && y >= p.y - p.h && y <= p.y) { found = { kind: p.kind, id: p.id }; break; }
    }
    if (!found) {
      for (let i = 0; i < screenTrack.length - 1; i += 1) {
        const a = screenTrack[i], b = screenTrack[i + 1];
        const dx = b.x - a.x, dy = b.y - a.y;
        const len = dx * dx + dy * dy;
        let t = len ? ((x - a.x) * dx + (y - a.y) * dy) / len : 0;
        t = Math.max(0, Math.min(1, t));
        if (Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t)) <= 7) { found = { kind: 'route', id: i }; break; }
      }
    }
    if (!found) { cardEl.hidden = true; return; }
    let card = null;
    if (found.kind === 'route') {
      const route = DATA.routes[Math.min(found.id, DATA.routes.length - 1)];
      card = route && route.card;
    } else {
      const point = PTS.find((p) => p.id === found.id);
      card = point && point.card;
    }
    if (!card) { cardEl.hidden = true; return; }
    cardEl.querySelector('.t').textContent = card.title;
    const s = cardEl.querySelector('.s'); s.textContent = card.subtitle || ''; s.hidden = !card.subtitle;
    const d = cardEl.querySelector('.d'); d.textContent = card.detail || ''; d.hidden = !card.detail;
    cardEl.hidden = false;
    cardEl.style.left = Math.min(window.innerWidth - 236, event.clientX + 12) + 'px';
    cardEl.style.top = Math.min(window.innerHeight - 96, event.clientY + 12) + 'px';
  });
  cv.addEventListener('pointerleave', () => { cardEl.hidden = true; });

  let pending = PTS.filter((p) => p.thumb).length;
  if (!pending) { resize(); }
  PTS.forEach((p) => {
    if (!p.thumb) return;
    const img = new Image();
    img.onload = () => { p.img = img; pending -= 1; if (!pending) resize(); };
    img.onerror = () => { pending -= 1; if (!pending) resize(); };
    img.src = p.thumb;
  });
  // 只读调试钩子：供自动化验证"真的在动 / 命中在哪"，不改变任何行为
  window.__shareDebug = {
    progress: () => progress,
    meters: () => currentMeters(),
    total: TOTAL,
    screenPoints: () => screenPts.map((p) => ({ id: p.id, kind: p.kind, x: p.x, y: p.y, w: p.w, h: p.h })),
    screenTrack: () => screenTrack.map((p) => ({ x: p.x, y: p.y })),
    mode: () => mode,
  };
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => { if (document.hidden && playing) setPlaying(false); });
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
