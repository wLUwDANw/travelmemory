/** 胶囊的**唯一几何来源**（阶段 22 重构版 3.0 §4）。
 *
 * ## 为什么要有这个文件
 *
 * 同一枚胶囊要出现在四处：积木列表（DOM）、效果图（canvas）、演示（canvas）、
 * 视频（canvas 录制）。上一版四处各画各的 —— DOM 是 52×52 圆角矩形、效果图是
 * 裸贴缩略图、演示里干脆只有一个光点，用户看到的是"同一张照片三种长相"。
 *
 * 所以尺寸、圆角、尾巴、命中框全在这里，DOM 的 `Capsule` 组件也读同一份
 * `CAPSULE_METRICS`；canvas 侧只负责"把这些数字画出来"。
 *
 * ## 形状
 *
 * ```text
 *    ┌──────────┐   ← 圆角矩形（body）
 *    │  照片/图标 │
 *    └────┬─────┘   ← tail：从底边中点收成一个尖，**尖顶精确落在站点坐标**
 *         ▼ (x, y)
 * ```
 *
 * 尖顶就是站点坐标：这样"胶囊指哪儿"和"站点在哪儿"永远不会差半格。
 */

import type { VirtualType } from '../core/editorModel';
import { virtualIcon, type VirtualIconDef } from './icons';

export type CapsuleKind = 'photo' | 'virtual';

export interface CapsuleMetric {
  /** 胶囊本体宽（px，1x）。 */
  w: number;
  /** 胶囊本体高（px，1x），不含尾巴。 */
  h: number;
  /** 尾巴高度（px，1x）。 */
  tail: number;
  /** 圆角半径（px，1x）。 */
  radius: number;
}

/**
 * 尺寸表。
 *
 * 虚拟点严格是照片的**一半边长**（面积约 1/4）：26/52、20/40、4/8、5/10。
 * 单测锁住这个比例 —— 上一版是"照片 52、虚拟 26 但高 26"，看着像另一个东西。
 */
export const CAPSULE_METRICS: Record<CapsuleKind, CapsuleMetric> = {
  photo: { w: 52, h: 40, tail: 8, radius: 10 },
  virtual: { w: 26, h: 20, tail: 4, radius: 5 },
};

/** 命中框：**包含尾巴**，这样点在尖上也命中（手指容易落在下面）。 */
export function capsuleHitBox(
  x: number,
  y: number,
  kind: CapsuleKind,
  scale = 1,
): { left: number; top: number; right: number; bottom: number } {
  const metric = CAPSULE_METRICS[kind];
  const halfW = (metric.w * scale) / 2;
  const bodyH = metric.h * scale;
  const tail = metric.tail * scale;
  return {
    left: x - halfW,
    top: y - tail - bodyH,
    right: x + halfW,
    bottom: y,
  };
}

/** 图片的自然尺寸（兼容 HTMLImageElement / canvas / 未知）。 */
function naturalSize(image: CanvasImageSource | null): { width: number; height: number } {
  if (!image) return { width: 4, height: 3 };
  const anyImage = image as { naturalWidth?: number; naturalHeight?: number; width?: number; height?: number };
  const width = anyImage.naturalWidth ?? anyImage.width ?? 0;
  const height = anyImage.naturalHeight ?? anyImage.height ?? 0;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 4, height: 3 };
  }
  return { width, height };
}

/**
 * 按照片**原始宽高比**算胶囊本体矩形（阶段 22 重构版 4.0 §4.1）。
 *
 * 旧版把 body 写死成 52×40 再 `cover` 裁切：竖图被切掉上下、横图被切掉左右，
 * 用户看到的是"预览框里的照片和原图不一样"。
 *
 * 规则：
 * - 目标高度 `40 * scale`，宽度按比例推；
 * - 宽度夹在 `[32, 96] * scale`，超限时**等比缩高度**（不裁边）；
 * - 比例未知回退 4:3，不抛错。
 */
export function photoCapsuleRectForImage(
  image: CanvasImageSource | null,
  scale: number,
  anchor: { x: number; y: number },
): CapsuleRect {
  const metric = CAPSULE_METRICS.photo;
  const { width: iw, height: ih } = naturalSize(image);
  const ratio = iw / ih;
  let height = metric.h * scale;
  let width = height * ratio;
  const minW = 32 * scale;
  const maxW = 96 * scale;
  if (width < minW) {
    width = minW;
    height = width / ratio;
  } else if (width > maxW) {
    width = maxW;
    height = width / ratio;
  }
  return {
    left: anchor.x - width / 2,
    top: anchor.y - metric.tail * scale - height,
    width,
    height,
  };
}

/** 命中测试：点在胶囊（含尾巴）里？ */
export function hitCapsule(
  point: { x: number; y: number },
  anchor: { x: number; y: number },
  kind: CapsuleKind,
  scale = 1,
): boolean {
  const box = capsuleHitBox(anchor.x, anchor.y, kind, scale);
  return point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;
}

/** 圆角矩形路径（不依赖 `roundRect`，老浏览器与假 ctx 都能走）。 */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, Math.min(width, height) / 2));
  ctx.beginPath();
  ctx.moveTo(left + r, top);
  ctx.lineTo(left + width - r, top);
  ctx.arcTo(left + width, top, left + width, top + r, r);
  ctx.lineTo(left + width, top + height - r);
  ctx.arcTo(left + width, top + height, left + width - r, top + height, r);
  ctx.lineTo(left + r, top + height);
  ctx.arcTo(left, top + height, left, top + height - r, r);
  ctx.lineTo(left, top + r);
  ctx.arcTo(left, top, left + r, top, r);
  ctx.closePath();
}

/** 胶囊 + 尾巴的完整路径（尾巴尖 = `anchor`）。 */
export function capsulePath(
  ctx: CanvasRenderingContext2D,
  anchor: { x: number; y: number },
  kind: CapsuleKind,
  scale = 1,
): void {
  const metric = CAPSULE_METRICS[kind];
  const w = metric.w * scale;
  const h = metric.h * scale;
  const tail = metric.tail * scale;
  const left = anchor.x - w / 2;
  const top = anchor.y - tail - h;
  const tailHalf = Math.max(2, w * 0.14);

  roundRectPath(ctx, left, top, w, h, metric.radius * scale);
  // 尾巴：从底边中点两侧收成一个尖，尖顶就是站点坐标
  ctx.beginPath();
  ctx.moveTo(anchor.x - tailHalf, top + h - 1);
  ctx.lineTo(anchor.x, anchor.y);
  ctx.lineTo(anchor.x + tailHalf, top + h - 1);
  ctx.closePath();
}

/** 胶囊矩形（本体，不含尾巴）。 */
export interface CapsuleRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * 底盘：尾巴 + 本体。
 *
 * `tailTo` 是尾巴尖的落点 —— 通常就是站点坐标；导出时胶囊为了避让会平移，
 * 但**尖必须指回原坐标**，所以这里把"本体位置"与"尖的落点"分开。
 */
function paintShell(
  ctx: CanvasRenderingContext2D,
  rect: CapsuleRect,
  tailTo: { x: number; y: number },
  radius: number,
  shell: {
    fill: string;
    stroke: string;
    lineWidth: number;
    glow?: { blur: number; color: string };
  },
): void {
  ctx.save();
  const bottom = rect.top + rect.height;
  const tailHalf = Math.max(2, rect.width * 0.14);
  // 尖顶若在本体之外（导出避让），尾巴会变成一条斜边 —— 仍然指回原坐标
  const baseY = Math.min(bottom - 1, Math.max(rect.top + 2, tailTo.y - 1));

  ctx.fillStyle = shell.fill;
  ctx.strokeStyle = shell.stroke;
  ctx.lineWidth = shell.lineWidth;
  if (shell.glow) {
    ctx.shadowBlur = shell.glow.blur;
    ctx.shadowColor = shell.glow.color;
  }
  ctx.beginPath();
  ctx.moveTo(tailTo.x - tailHalf, baseY);
  ctx.lineTo(tailTo.x, tailTo.y);
  ctx.lineTo(tailTo.x + tailHalf, baseY);
  ctx.closePath();
  ctx.fill();

  roundRectPath(ctx, rect.left, rect.top, rect.width, rect.height, radius);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export interface CapsulePaintOptions {
  scale?: number;
  lineWidth?: number;
  glow?: { blur: number; color: string } | null;
  /** 尾巴尖落点（默认 = anchor；导出避让时传站点原坐标）。 */
  tailTo?: { x: number; y: number };
  /** 右上角小圆点（多张照片）。 */
  multi?: boolean;
  /** 虚拟点图标的描边色。 */
  accent?: string;
  /** 底盘颜色。 */
  shellFill?: string;
  shellStroke?: string;
}

/**
 * 画照片胶囊。
 *
 * `image` 为空时画一个虚线占位（"这块有照片但还没解码出来"），
 * 不画白框 —— 白框在深色图上像坏掉的图片。
 */
export function drawPhotoCapsule(
  ctx: CanvasRenderingContext2D,
  anchor: { x: number; y: number },
  image: CanvasImageSource | null,
  options: CapsulePaintOptions = {},
): void {
  const scale = options.scale ?? 1;
  const rect = photoCapsuleRectForImage(image, scale, anchor);
  drawPhotoCapsuleInRect(ctx, rect, options.tailTo ?? anchor, image, {
    ...options,
    scale,
    radius: CAPSULE_METRICS.photo.radius * scale,
  });
}

/** 底层：给定本体矩形与尾巴尖，画照片胶囊（导出/演示共用）。 */
export function drawPhotoCapsuleInRect(
  ctx: CanvasRenderingContext2D,
  rect: CapsuleRect,
  tailTo: { x: number; y: number },
  image: CanvasImageSource | null,
  options: CapsulePaintOptions & { radius?: number } = {},
): void {
  const scale = options.scale ?? 1;
  const w = rect.width;
  const h = rect.height;
  const left = rect.left;
  const top = rect.top;

  paintShell(ctx, rect, tailTo, options.radius ?? CAPSULE_METRICS.photo.radius * scale, {
    fill: options.shellFill ?? 'rgba(8,18,31,0.92)',
    // 4.0 恢复自由沙盒时期的"细描边 + 微发光"：深色底上一根白描边看起来像卡片，
    // 不是"贴在地图上的照片"
    stroke: options.shellStroke ?? '#38bdf8',
    lineWidth: options.lineWidth ?? Math.max(1, 1.2 * scale),
    glow: options.glow ?? { blur: 5, color: 'rgba(56,189,248,0.45)' },
  });

  ctx.save();
  roundRectPath(ctx, left, top, w, h, options.radius ?? CAPSULE_METRICS.photo.radius * scale);
  ctx.clip();
  if (image) {
    // contain：完整显示，空白处留深色底。**绝不裁边**（4.0 修的就是这个）
    const iw = naturalSize(image).width;
    const ih = naturalSize(image).height;
    const ratio = Math.min(w / iw, h / ih);
    const dw = iw * ratio;
    const dh = ih * ratio;
    ctx.drawImage(image, left + (w - dw) / 2, top + (h - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(left, top, w, h);
  }
  ctx.restore();

  if (options.multi) {
    const r = Math.max(2.5, 3.5 * scale);
    ctx.save();
    ctx.beginPath();
    ctx.fillStyle = options.accent ?? '#38bdf8';
    ctx.arc(left + w - r, top + r, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = options.shellFill ?? 'rgba(8,18,31,0.92)';
    ctx.lineWidth = Math.max(1, 1.5 * scale);
    ctx.stroke();
    ctx.restore();
  }
}

/** 画虚拟点胶囊（半尺寸图标 + 尾巴，无文字）。 */
export function drawVirtualCapsule(
  ctx: CanvasRenderingContext2D,
  anchor: { x: number; y: number },
  icon: VirtualIconDef,
  options: CapsulePaintOptions = {},
): void {
  const scale = options.scale ?? 1;
  const metric = CAPSULE_METRICS.virtual;
  const w = metric.w * scale;
  const h = metric.h * scale;
  const tail = metric.tail * scale;
  const accent = options.accent ?? '#7dd3fc';

  paintShell(
    ctx,
    { left: anchor.x - w / 2, top: anchor.y - tail - h, width: w, height: h },
    options.tailTo ?? anchor,
    metric.radius * scale,
    {
      fill: options.shellFill ?? 'rgba(8,18,31,0.92)',
      stroke: options.shellStroke ?? 'rgba(125,211,252,0.55)',
      lineWidth: Math.max(1, 1.2 * scale),
    },
  );

  // 图标按 24×24 viewBox 缩放到胶囊内侧（留 4px 内边距）
  const pad = 3 * scale;
  const size = Math.max(6, Math.min(w, h) - pad * 2);
  ctx.save();
  ctx.translate(anchor.x - size / 2, anchor.y - tail - h + (h - size) / 2);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = accent;
  ctx.fillStyle = accent;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const strokePaths = new Set(icon.strokePaths ?? []);
  const canPath = typeof Path2D === 'function';
  for (const d of icon.paths) {
    if (canPath) {
      const path = new Path2D(d);
      if (strokePaths.has(d)) ctx.stroke(path);
      else ctx.fill(path);
    }
  }
  ctx.restore();
}

/** 便利函数：按虚拟类型画（调用方不用自己查注册表）。 */
export function drawVirtualCapsuleOf(
  ctx: CanvasRenderingContext2D,
  anchor: { x: number; y: number },
  type: VirtualType | undefined,
  options: CapsulePaintOptions = {},
): void {
  drawVirtualCapsule(ctx, anchor, virtualIcon(type), options);
}

/** 场景里的胶囊需要的外部信息（由 App 提供，避免 trail 包反向依赖）。 */
export interface SceneCapsuleMeta {
  kind: CapsuleKind;
  virtualType?: VirtualType;
  /** 这一站一共几张照片（>1 才画小圆点）。 */
  multi?: boolean;
}

export interface SceneCapsuleInput {
  /** 与 `scene.photoMX` 同序的 id 列表（= `journey.photos.map(p => p.id)`）。 */
  ids: readonly string[];
  /** id → 已解码的封面图（虚拟点没有）。 */
  images: ReadonlyMap<string, CanvasImageSource>;
  /** id → 类型信息；缺省按照片处理。 */
  meta?: ReadonlyMap<string, SceneCapsuleMeta>;
}

/**
 * 在演示 / 视频的画布上画胶囊（跟随与全景共用）。
 *
 * 位置**每帧从 `proj` 现算**：所以相机移动、缩放、切全景时胶囊都贴着地图走，
 * 不会出现"照片卡在屏幕原位"。
 */
export function drawSceneCapsules(
  ctx: CanvasRenderingContext2D,
  scene: { photoMX: Float32Array; photoMY: Float32Array; photoCount: number },
  proj: { ox: number; oy: number; cx: number; cy: number; scaleX: number; scaleY: number },
  input: SceneCapsuleInput,
  scale = 1,
): void {
  for (let index = 0; index < scene.photoCount; index += 1) {
    const id = input.ids[index];
    if (!id) continue;
    const x = proj.ox + (scene.photoMX[index] - proj.cx) * proj.scaleX;
    const y = proj.oy + (scene.photoMY[index] - proj.cy) * proj.scaleY;
    // 屏幕外的胶囊不画（长轨迹时省一大半绘制）
    if (x < -120 || y < -120 || x > proj.ox * 2 + 120 || y > proj.oy * 2 + 120) continue;

    const meta = input.meta?.get(id);
    if (meta?.kind === 'virtual') {
      drawVirtualCapsuleOf(ctx, { x, y }, meta.virtualType, { scale });
      continue;
    }
    drawPhotoCapsule(ctx, { x, y }, input.images.get(id) ?? null, {
      scale,
      multi: meta?.multi ?? false,
    });
  }
}

/**
 * 演示照片没有缩略图，只有 `gradient`（`linear-gradient(135deg,#0f2027,#203a43)`）。
 * 这里把它画进一张 64×64 的离屏 canvas，胶囊里就能显示"那张图"的配色，
 * 而不是一个空壳。解析失败返回 `null`（胶囊退化成占位，不抛错）。
 */
export function gradientCapsuleImage(gradient: string): CanvasImageSource | null {
  if (typeof document === 'undefined') return null;
  const colors = Array.from(gradient.matchAll(/#[0-9a-fA-F]{3,8}/g)).map((match) => match[0]);
  if (colors.length === 0) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const linear = ctx.createLinearGradient(0, 0, 64, 64);
  linear.addColorStop(0, colors[0]);
  linear.addColorStop(1, colors[colors.length - 1]);
  ctx.fillStyle = linear;
  ctx.fillRect(0, 0, 64, 64);
  return canvas;
}

/** 命中结果：与 §5 约定一致。 */
export interface SceneHit {
  kind: 'place' | 'virtual' | 'route';
  id: string;
}

/** 点到线段距离（px）。 */
function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  if (len === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * 演示画布的命中测试（阶段 22 重构版 5.0 §5）。
 *
 * 顺序：**先胶囊、后轨迹**。胶囊是用户最可能想点开的东西，
 * 轨迹的命中区（14px）比胶囊窄，先判胶囊可以避免"点照片却弹了路段"。
 *
 * 轨迹用相邻两点的**直线**近似：画面上是样条，但命中只是"我指的是哪一段"，
 * 差半个像素不影响信息卡说的是哪条路。
 */
export function hitTestScene(
  point: { x: number; y: number },
  scene: { photoMX: Float32Array; photoMY: Float32Array; photoCount: number },
  proj: { ox: number; oy: number; cx: number; cy: number; scaleX: number; scaleY: number },
  input: { ids: readonly string[]; meta?: ReadonlyMap<string, SceneCapsuleMeta> },
  scale = 1,
): SceneHit | null {
  const screen: Array<{ x: number; y: number; id: string }> = [];
  for (let index = 0; index < scene.photoCount; index += 1) {
    const id = input.ids[index];
    if (!id) continue;
    const x = proj.ox + (scene.photoMX[index] - proj.cx) * proj.scaleX;
    const y = proj.oy + (scene.photoMY[index] - proj.cy) * proj.scaleY;
    screen.push({ x, y, id });
  }

  // 倒序：后画的盖在上面，命中也要"上层的先赢"
  for (let index = screen.length - 1; index >= 0; index -= 1) {
    const item = screen[index];
    const kind = input.meta?.get(item.id)?.kind ?? 'photo';
    if (hitCapsule(point, { x: item.x, y: item.y }, kind, scale)) {
      return { kind: kind === 'virtual' ? 'virtual' : 'place', id: item.id };
    }
  }

  // 轨迹：14px 命中带（与 §8 的"透明 14px 描边"同一口径）
  for (let index = 0; index < screen.length - 1; index += 1) {
    const from = screen[index];
    const to = screen[index + 1];
    if (distanceToSegment(point.x, point.y, from.x, from.y, to.x, to.y) <= 7) {
      return { kind: 'route', id: `route:${from.id}->${to.id}` };
    }
  }

  return null;
}
