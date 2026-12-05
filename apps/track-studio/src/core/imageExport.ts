/** 行程导览图导出（阶段 18 / W18-5）。
 *
 * ## 为什么不用 `html2canvas` / 截图
 *
 * 卡片是 DOM、底图是 canvas，截图只能拿到其中一层；而且新依赖违反任务书
 * "不新增 npm 依赖"。所以这里**手画**：景点圆点、连线、缩略图、标题，
 * 全部用原生 canvas 2D API。
 *
 * ## 为什么拆成 `plan` 与 `render`
 *
 * `planJourneyImage` 是纯函数：草稿 → 一张"画什么、画在哪"的指令表。
 * `renderJourneyImage` 只负责把指令表翻译成 ctx 调用。
 *
 * 这样测试可以分两层：
 *   - 纯 Node 里断言几何（点是否落在画布内、虚线是否跟着交通方式）；
 *   - 用一个记录调用的 mock ctx 断言"确实画了缩略图与连线"。
 * 不需要装 `canvas` 这个原生包，也不需要真机截图才能验证。
 *
 * ## 省界由调用方注入
 *
 * `core/` 不该 import `theme-dark/`（那是 UI 层）。所以省界不是在这里画的，
 * 而是调用方传一个 `drawOutline(ctx, projection)` —— 生产环境就是
 * `renderChinaOutline(ctx, proj, collection, { frame: 'wgs84' })`。
 * 好处是导出模块对"省界从哪来"一无所知，也就不会偷偷发网络请求。
 */

import { mercX, mercY } from '@travelmemory/geo';
import {
  DEFAULT_TRANSPORT,
  TRANSPORT_STYLE,
  type Projection,
  type TransportMode,
} from '@travelmemory/trail';

import { stopCoordinate, type EditableJourney, type VirtualType } from './editorModel';
import { virtualIcon } from '../blocks/icons';

export const EXPORT_WIDTH = 1600;
export const EXPORT_HEIGHT = 1000;
const PADDING = 96;
const HEADER = 132;
/** 底部留给站点标签的高度（否则最后一排地名会被裁掉）。 */
const LABEL_RESERVE = 84;
const THUMB_W = 132;
const THUMB_H = 96;

export interface ExportLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  dash: readonly number[];
  transport: TransportMode;
}

export interface ExportStop {
  id: string;
  x: number;
  y: number;
  index: number;
  label: string;
  /** 地点积木还是虚拟点（虚拟点画图标，不画圆点）。 */
  kind?: 'place' | 'virtual';
  /** 虚拟点的图标 key。 */
  virtualType?: VirtualType;
}

export interface ExportThumb {
  x: number;
  y: number;
  w: number;
  h: number;
  dataUrl: string;
}

export interface ExportPlan {
  width: number;
  height: number;
  projection: Projection;
  title: string;
  subtitle: string;
  lines: ExportLine[];
  stops: ExportStop[];
  thumbs: ExportThumb[];
  /** 没有坐标、没画进来的照片数（画在副标题里，诚实告知）。 */
  skipped: number;
}

export interface PlanOptions {
  width?: number;
  height?: number;
  title?: string;
}

/**
 * 草稿 → 绘制指令表。**没有任何 DOM / canvas 依赖**。
 *
 * 视口按全部有坐标站点的包围盒取景，留 `PADDING`；标题占顶部 `HEADER`。
 * 一站都没有坐标时返回 `null`（调用方据此禁用按钮，而不是导出一张空白图）。
 */
export function planJourneyImage(
  draft: EditableJourney,
  options: PlanOptions = {},
): ExportPlan | null {
  const width = options.width ?? EXPORT_WIDTH;
  const height = options.height ?? EXPORT_HEIGHT;

  const placed = draft.stops
    .map((stop) => ({ stop, point: stopCoordinate(stop) }))
    .filter((item): item is { stop: (typeof draft.stops)[number]; point: { lat: number; lng: number } } =>
      item.point !== null,
    );
  if (placed.length === 0) return null;

  let minLng = placed[0].point.lng;
  let maxLng = placed[0].point.lng;
  let minLat = placed[0].point.lat;
  let maxLat = placed[0].point.lat;
  for (const { point } of placed) {
    minLng = Math.min(minLng, point.lng);
    maxLng = Math.max(maxLng, point.lng);
    minLat = Math.min(minLat, point.lat);
    maxLat = Math.max(maxLat, point.lat);
  }

  const cx = (mercX(minLng) + mercX(maxLng)) / 2;
  const cy = (mercY(minLat) + mercY(maxLat)) / 2;
  const spanX = mercX(maxLng) - mercX(minLng);
  // `mercY` 是**屏幕向下**的（纬度越高 y 越小），所以这里取绝对值
  const spanY = Math.abs(mercY(maxLat) - mercY(minLat));
  const usableW = Math.max(80, width - PADDING * 2);
  const usableH = Math.max(80, height - HEADER - PADDING - LABEL_RESERVE);
  // 一个点（span=0）时给一个固定比例，避免除零
  const scale = Math.min(
    spanX > 0 ? usableW / spanX : Number.POSITIVE_INFINITY,
    spanY > 0 ? usableH / spanY : Number.POSITIVE_INFINITY,
  );
  const safeScale = Number.isFinite(scale) ? scale : 200000;

  const projection: Projection = {
    ox: width / 2,
    oy: HEADER + (height - HEADER - LABEL_RESERVE) / 2,
    cx,
    cy,
    scaleX: safeScale,
    scaleY: safeScale,
  };

  const screen = (lng: number, lat: number): { x: number; y: number } => ({
    x: projection.ox + (mercX(lng) - cx) * safeScale,
    y: projection.oy + (mercY(lat) - cy) * safeScale,
  });

  const stops: ExportStop[] = placed.map(({ stop, point }, index) => {
    const at = screen(point.lng, point.lat);
    const virtual = stop.blockKind === 'virtual';
    return {
      id: stop.id,
      x: at.x,
      y: at.y,
      index: index + 1,
      label: virtual ? virtualIcon(stop.virtualType).label : stop.name,
      kind: virtual ? 'virtual' : 'place',
      ...(virtual ? { virtualType: stop.virtualType } : {}),
    };
  });

  const lines: ExportLine[] = [];
  for (let i = 0; i < placed.length - 1; i += 1) {
    const from = stops[i];
    const to = stops[i + 1];
    // `null` = 缺一段轨迹；静态图不画"缺的线"会留下一个说不清的断层，
    // 所以退回默认样式（校验会在生成前拦住这种草稿）。
    const mode = placed[i].stop.transportToNext ?? DEFAULT_TRANSPORT;
    const style = TRANSPORT_STYLE[mode];
    lines.push({
      x1: from.x,
      y1: from.y,
      x2: to.x,
      y2: to.y,
      color: style.color,
      dash: style.dash,
      transport: mode,
    });
  }

  // 每站一张缩略图（第一张有 dataURL 的）。位置在站点上方，夹进画布。
  const thumbs: ExportThumb[] = [];
  placed.forEach(({ stop }, index) => {
    const cover = stop.photos.find((photo) => photo.thumbnailDataUrl.length > 0);
    if (!cover) return;
    const at = stops[index];
    // 相邻站点可能只差几十像素，缩略图（132 宽）会完全叠住。
    // 按序号做**确定性**错位：横向 ±36、纵向隔一张抬 34 —— 纯函数，同一份草稿每次一样。
    const dx = ((index % 3) - 1) * 36;
    const dy = (index % 2) * 34;
    thumbs.push({
      x: Math.max(
        PADDING / 2,
        Math.min(width - THUMB_W - PADDING / 2, at.x - THUMB_W / 2 + dx),
      ),
      // 上下都要夹：只夹上边时，靠近画布底部的站会把缩略图推出画外
      // （用户看到的就是"效果图下边被砍掉"）。
      y: Math.max(
        HEADER,
        Math.min(height - THUMB_H - 24, at.y - THUMB_H - 26 - dy),
      ),
      w: THUMB_W,
      h: THUMB_H,
      dataUrl: cover.thumbnailDataUrl,
    });
  });

  const photos = draft.stops.reduce((sum, stop) => sum + stop.photos.length, 0);
  return {
    width,
    height,
    projection,
    title: options.title ?? draft.title,
    subtitle: `${placed.length} 站 · ${photos} 张照片`,
    lines,
    stops,
    thumbs,
    skipped: draft.stops.length - placed.length,
  };
}

/**
 * 在 `(cx, cy)` 画一枚虚拟点图标（边长 `size`，即"半尺寸胶囊"的视觉口径）。
 *
 * 用 `Path2D` 直接吃图标注册表里的 SVG path —— 只在这一处，不另写一套图形。
 * `Path2D` 不存在时（老浏览器 / 假 ctx）退化成一个小方框，图仍然可辨。
 */
function drawVirtualIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  type: VirtualType | undefined,
): void {
  const icon = virtualIcon(type);
  const half = size / 2;
  ctx.save();
  // 底盘：让图标在深色轨迹线上也有对比
  ctx.beginPath();
  ctx.fillStyle = 'rgba(8,18,31,0.86)';
  ctx.arc(cx, cy, half + 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(125,211,252,0.7)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.translate(cx - half, cy - half);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = '#7dd3fc';
  ctx.fillStyle = '#7dd3fc';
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
      continue;
    }
    ctx.strokeRect(4, 4, 16, 16);
    break;
  }
  ctx.restore();
}

/** `renderJourneyImage` 需要的外部能力（便于测试注入）。 */
export interface RenderHooks {
  /** 画省界（生产环境传 `renderChinaOutline` 的包装）。 */
  drawOutline?: (ctx: CanvasRenderingContext2D, projection: Projection) => void;
  /** 已经解码好的缩略图；key = dataUrl。 */
  images?: ReadonlyMap<string, CanvasImageSource>;
}

/**
 * 指令表 → ctx 调用。调用顺序固定：底色 → 省界 → 连线 → 缩略图 → 站点 → 文字。
 *
 * 顺序就是图层顺序：缩略图压住连线、站点圆点压住缩略图边缘，保证站点永远可见。
 */
export function renderJourneyImage(
  plan: ExportPlan,
  ctx: CanvasRenderingContext2D,
  hooks: RenderHooks = {},
): void {
  ctx.save();

  // 底色
  ctx.fillStyle = '#070d16';
  ctx.fillRect(0, 0, plan.width, plan.height);

  // 省界（可选：没有数据就只画底色与轨迹，不阻塞导出）
  hooks.drawOutline?.(ctx, plan.projection);

  // 连线
  for (const line of plan.lines) {
    ctx.beginPath();
    ctx.setLineDash([...line.dash]);
    ctx.strokeStyle = line.color;
    ctx.lineWidth = 2.4;
    ctx.moveTo(line.x1, line.y1);
    ctx.lineTo(line.x2, line.y2);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // 缩略图（没解码成功的跳过，不画白框）
  for (const thumb of plan.thumbs) {
    const image = hooks.images?.get(thumb.dataUrl);
    if (!image) continue;
    ctx.drawImage(image, thumb.x, thumb.y, thumb.w, thumb.h);
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 2;
    ctx.strokeRect(thumb.x, thumb.y, thumb.w, thumb.h);
  }

  // 站点：**虚拟点画图标**（半尺寸），照片地点画圆点。
  // 图标复用的是 `blocks/icons.ts` 里那份 paths —— 与积木卡、地图胶囊同一份几何，
  // 不存在"图上是个房子、列表里是张床"。
  for (const stop of plan.stops) {
    if (stop.kind === 'virtual') {
      drawVirtualIcon(ctx, stop.x, stop.y, 13, stop.virtualType);
      continue;
    }
    ctx.beginPath();
    ctx.fillStyle = '#7dd3fc';
    ctx.arc(stop.x, stop.y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#04121f';
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  // 文字
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 44px system-ui, sans-serif';
  ctx.fillText(plan.title, PADDING / 2, 76);
  ctx.fillStyle = 'rgba(226,232,240,0.62)';
  ctx.font = '400 22px system-ui, sans-serif';
  ctx.fillText(plan.subtitle, PADDING / 2, 112);

  ctx.textAlign = 'center';
  ctx.font = '500 20px system-ui, sans-serif';
  for (const stop of plan.stops) {
    ctx.fillStyle = '#e2e8f0';
    // 标签基线也要夹进画布：贴着底边的站名否则会被切掉半行
    const baseline = Math.min(plan.height - 8, stop.y + 38);
    ctx.fillText(stop.label, stop.x, baseline);
  }

  ctx.restore();
}

export interface ExportPngOptions {
  width?: number;
  height?: number;
  drawOutline?: RenderHooks['drawOutline'];
  /** 覆盖 `toBlob`/图片解码，测试用。 */
  createCanvas?: () => HTMLCanvasElement | null;
}

/**
 * 端到端导出：建离屏 canvas → 解码缩略图 → 画 → `toBlob('image/png')`。
 *
 * 返回 `Blob | null`：`null` = 没有可画的东西，或环境不支持（jsdom / 老浏览器）。
 * **调用方负责落盘**（`downloadBlob`），这里不碰 DOM 下载，便于单测。
 */
export async function exportJourneyPng(
  draft: EditableJourney,
  options: ExportPngOptions = {},
): Promise<{ blob: Blob; filename: string } | null> {
  const plan = planJourneyImage(draft, { width: options.width, height: options.height });
  if (!plan) return null;

  const canvas =
    options.createCanvas?.() ??
    (typeof document !== 'undefined' ? document.createElement('canvas') : null);
  if (!canvas) return null;
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const images = new Map<string, CanvasImageSource>();
  await Promise.all(
    plan.thumbs.map(async (thumb) => {
      const image = await loadImage(thumb.dataUrl);
      if (image) images.set(thumb.dataUrl, image);
    }),
  );

  renderJourneyImage(plan, ctx, { drawOutline: options.drawOutline, images });

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((value) => resolve(value), 'image/png');
  });
  if (!blob) return null;
  return { blob, filename: 'journey-guide.png' };
}

/** dataURL → 已解码的图片；失败返回 null（不抛，导出缺一张图也要继续）。 */
function loadImage(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
}
