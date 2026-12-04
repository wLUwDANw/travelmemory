/** 照片坐标的**同步分流**（阶段 22.3）。
 *
 * ## 它解决的是哪一句话
 *
 * 用户看到的原始报错是：
 *
 * ```text
 * 保存照片坐标失败：坐标补标失败：照片不存在，或后端尚未启用照片导入能力
 * ```
 *
 * 这句话把两件完全不同的事揉成了一件：
 *
 * ```text
 * A. 小应用草稿里的坐标有没有写进去      —— 几乎总是成功
 * B. 主应用照片库里那条记录有没有更新    —— 本机照片 / 演示照片根本不该更新
 * ```
 *
 * 于是用户以为"坐标没存上"，其实草稿是对的；再点一次，多出一条历史记录。
 *
 * ## 三类照片，三条路
 *
 * | 来源 | 能回写主应用吗 | 协调方式 |
 * | --- | --- | --- |
 * | `main-library` | 能 | 发 `photo-location`，宿主 PATCH 后端 |
 * | `local-import` | **不能** | 只留在草稿/本机，不发任何请求 |
 * | `demo` | **不能** | 只影响当前演示 |
 *
 * 缺省（旧数据没有 `syncKind`）一律按 `local-import` 处理：宁可少同步一次，
 * 也不要拿一个不属于主库的 id 去 PATCH —— 那只会换来一条红字报错，
 * 而用户真正在意的"我点的位置有没有记住"其实早就满足了。
 *
 * ## 为什么是纯函数
 *
 * 这条分流被两个入口、四个调用点（补坐标、移动照片、托盘定点、右键放照片）共用。
 * 写成 hook 就得在每处再判一次 `isEmbedded`；写成纯函数则两个 App 只差
 * "有没有 `libraryIds`"这一件事，测试也能逐格断言。
 */

/** 一张照片的坐标去向。 */
export type PhotoSyncKind = 'main-library' | 'local-import' | 'demo';

/** 分流需要的照片字段（结构性类型：`EditablePhoto` / `SystemPhoto` 都能传）。 */
export interface SyncablePhoto {
  id: string;
  syncKind?: PhotoSyncKind;
  backendPhotoId?: string;
  /** 阶段 22.1 的旧标记；没有 `syncKind` 时用它兜底。 */
  sourceKind?: 'user' | 'demo';
}

export interface PhotoSyncPlan {
  kind: PhotoSyncKind;
  /** 要不要真的把坐标发回主应用。 */
  shouldSend: boolean;
  /**
   * 发回时用的后端 id。`shouldSend` 为 `true` 时一定有值。
   *
   * **绝不能直接用 `photo.id`**：本机导入的 id 形如 `p_1a2b3c…`，和主库 id 长得一样，
   * 但那是两张不同的照片。
   */
  backendPhotoId?: string;
  /** 给用户看的一句话（只陈述草稿侧的事实，不承诺后端结果）。 */
  message: string;
  tone: 'ok' | 'info';
}

/**
 * 坐标保存的状态机（§7.4）。
 *
 * 只实现子应用**自己知道**的那几个状态：`syncing` 之后的结果由宿主决定，
 * 子应用不猜（没有应答通道，猜就等于撒谎）。
 */
export type CoordinateSaveState =
  | { status: 'idle' }
  | { status: 'syncing'; photoId: string; backendPhotoId: string }
  | { status: 'draft-only'; photoId: string; reason: 'local-import' | 'demo' | 'no-backend-id' };

/**
 * 决定这张照片的坐标怎么走。
 *
 * @param photo 目标照片（找不到就别调这个函数）
 * @param libraryIds 主应用**这次**注入过的照片 id 集合。独立入口传空集 ——
 *   没有宿主就没有"主应用照片库"这个概念。
 */
export function resolvePhotoSync(
  photo: SyncablePhoto,
  libraryIds: ReadonlySet<string> = new Set<string>(),
): PhotoSyncPlan {
  const kind: PhotoSyncKind =
    photo.syncKind ??
    (photo.sourceKind === 'demo' ? 'demo' : libraryIds.has(photo.id) ? 'main-library' : 'local-import');

  if (kind === 'demo') {
    return {
      kind,
      shouldSend: false,
      message: '演示照片坐标已保存在当前演示中，不会写入照片库。',
      tone: 'info',
    };
  }

  if (kind === 'main-library') {
    // 只有 `main-library` 才有资格进 PATCH，而且必须有后端 id。
    const backendPhotoId = photo.backendPhotoId ?? (libraryIds.has(photo.id) ? photo.id : undefined);
    if (backendPhotoId) {
      return {
        kind,
        shouldSend: true,
        backendPhotoId,
        message: '草稿坐标已保存，正在同步到主应用照片库…',
        tone: 'ok',
      };
    }
    return {
      kind,
      shouldSend: false,
      message: '草稿坐标已保存；这张照片缺少主应用照片编号，本次没有同步。',
      tone: 'info',
    };
  }

  return {
    kind: 'local-import',
    shouldSend: false,
    message: '草稿坐标已保存；这是本机导入照片，不会写入主应用照片库。',
    tone: 'info',
  };
}

/** 分流结果 → 状态机初值（草稿此时**已经**写完，所以没有"失败"分支）。 */
export function coordinateStateFor(plan: PhotoSyncPlan, photoId: string): CoordinateSaveState {
  if (plan.shouldSend && plan.backendPhotoId) {
    return { status: 'syncing', photoId, backendPhotoId: plan.backendPhotoId };
  }
  if (plan.kind === 'demo') return { status: 'draft-only', photoId, reason: 'demo' };
  if (plan.kind === 'main-library') {
    return { status: 'draft-only', photoId, reason: 'no-backend-id' };
  }
  return { status: 'draft-only', photoId, reason: 'local-import' };
}

/** 状态 → 文案（渲染层只调这一个，保证两个入口说的是同一句话）。 */
export function coordinateSaveMessage(state: CoordinateSaveState, plan?: PhotoSyncPlan): string | null {
  if (state.status === 'idle') return null;
  if (plan) return plan.message;
  if (state.status === 'syncing') return '草稿坐标已保存，正在同步到主应用照片库…';
  if (state.reason === 'demo') return '演示照片坐标已保存在当前演示中，不会写入照片库。';
  if (state.reason === 'no-backend-id') {
    return '草稿坐标已保存；这张照片缺少主应用照片编号，本次没有同步。';
  }
  return '草稿坐标已保存；这是本机导入照片，不会写入主应用照片库。';
}
