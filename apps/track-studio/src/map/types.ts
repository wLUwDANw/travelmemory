/** 编辑器地图的**统一控制器形状**（阶段 22.1）。
 *
 * ## 为什么需要这一层
 *
 * 阶段 22 的画布直接调 `analyticProjection` + `stopToScreen` 算像素。那套公式只在
 * "自绘格网"下成立：格网自己就是按这把尺子画的，当然对得上。但嵌入入口从本阶段起
 * 用在线底图（GCJ-02 瓦片），**浏览器里的瓦片由对方排布**，任何自己算出来的像素
 * 都会差几十米 —— 表现是"钉子跟手、落点偏移"。
 *
 * 所以画布不再自己算投影，而是问控制器要像素：
 *
 * ```ts
 * controller.toScreen(lng, lat)   // 屏幕像素（相对地图容器）
 * controller.fromScreen(cx, cy)  // 屏幕点 → 经纬度（WGS84）
 * ```
 *
 * ## 坐标口径（红线）
 *
 * **对外一律 WGS84**：草稿、草稿导出、后端、EXIF 全是 WGS84。
 * GCJ-02 只允许出现在适配层内部（`src/online/tilesMap.ts` 与播放页的省界换算），
 * 换算必须成对、且每个方向只发生一次。
 *
 * 自绘格网没有这个问题：它的平面本来就是 WGS84，`toScreen/fromScreen` 是恒等换算。
 */

export interface LatLng {
  lng: number;
  lat: number;
}

export interface MapView {
  lng: number;
  lat: number;
  zoom: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/**
 * 建地图的工厂。
 *
 * 为什么是注入而不是让 `CanvasEditor` 直接 import：要联网的那条约路（在线瓦片）
 * 只能存在于嵌入入口的构建里。编辑器组件本身**不认识任何厂商**，
 * 只认这个函数签名 —— 独立入口传格网工厂，嵌入入口传瓦片工厂。
 */
export type MapFactory = (
  host: HTMLElement,
  options: {
    center: LatLng;
    zoom: number;
    interactive: boolean;
    palette: 'dark' | 'light';
    outline?: boolean;
    onViewChange?: (view: MapView) => void;
    onProviderChange?: (tiles: boolean) => void;
    /**
     * 轮廓是否已就绪（省界加载完 / 明确关闭）。
     *
     * 小窗用它给容器打 `data-outline="ready|grid"`：用户看不出"轮廓还没到"
     * 和"这里本来就没有轮廓"的区别，证据也靠这个属性断言。
     */
    onOutlineChange?: (ready: boolean) => void;
  },
) => EditorMapController;

/** 地图上的指针事件：WGS84 坐标 + 容器内像素（菜单要贴着指针弹）。 */
export type MapPointerHandler = (lng: number, lat: number, at: ScreenPoint) => void;

export interface FitOptions {
  /** 四周留白（CSS 像素）。默认 48。 */
  padding?: number;
  /** 最多放大到多少级。默认 16（再近就只剩一条街，看不出这是趟旅程）。 */
  maxZoom?: number;
  /** 最少缩到多少级。默认 3。 */
  minZoom?: number;
  /** 只有一个点时用哪一级（不无限放大）。默认 14。 */
  singleZoom?: number;
}

/** 地图种类。`tiles` = 在线瓦片底图（仅嵌入入口，失败时降级为 `grid`）。 */
export type MapKindId = 'grid' | 'tiles';

export interface EditorMapController {
  readonly kind: MapKindId;
  /** 请求的是 `tiles` 但实际跑的是格网（没有 Key / SDK 加载失败）。 */
  readonly fallback: boolean;
  /** 当前视图中心与缩放（WGS84）。 */
  getView(): MapView;
  setCenter(lng: number, lat: number): void;
  setZoom(zoom: number): void;
  /**
   * 把一组点装进视野。
   *
   * `points` 为空时**什么都不做**（不是"飞回中国"）：调用方不该靠 fit 来兜空态，
   * 空态应该由 UI 明确表达（"这些照片还没有坐标"）。
   */
  fit(points: readonly LatLng[], options?: FitOptions): void;
  /** WGS84 → 容器内像素。 */
  toScreen(lng: number, lat: number): ScreenPoint;
  /** 容器内像素（不含容器偏移）→ WGS84。 */
  fromScreen(x: number, y: number): LatLng;
  setInteractive(enabled: boolean): void;
  /** 左键点击（返回 WGS84 与容器内像素）。 */
  onClick(handler: MapPointerHandler): void;
  /** 右键 / 长按（返回 WGS84 与容器内像素）。 */
  onContextMenu(handler: MapPointerHandler): void;
  /**
   * 视图变化。
   *
   * **拖动过程中也要触发**（不是只在 moveend）—— 路线与钉子叠在 DOM 上，
   * 只在松手时更新会出现"地图走了、轨迹还停在原地"的割裂感（用户原话）。
   */
  onViewChange(handler: (view: MapView) => void): void;
  whenReady(): Promise<void>;
  destroy(): void;
}
