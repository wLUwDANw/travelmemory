/** 浅色（嵌入版）界面主体 —— **主应用打开「轨迹演示」时看到的就是这一套**。
 *
 * ## 阶段 20 为什么重写这一段
 *
 * 用户报的原始问题：「主应用点演示轨迹进去，跟小应用的界面不一样；
 * 只能加一张照片，找不到添加照片的地方；点进去也没有画布。」
 *
 * 根因是阶段 13 把 UI 分叉成了两套：`theme-light` 只有「照片列表 + 交通下拉」，
 * 编辑器（列表 / 画布）只存在于 `theme-dark`。于是嵌入版天生缺一半能力。
 *
 * 现在的结构：
 *
 *   - **草稿（`EditableJourney`）是唯一真相**，和深色独立版读同一套 `core/editorModel`；
 *   - 编辑器组件来自 `src/editor/`（**只有一份**），主题差异只体现在颜色上（`tone="light"`）；
 *   - 进入即地图版（`editorView` 初始 `'canvas'`），不再停在首页；
 *   - 「＋ 照片」两个视图都有，来源可以是主应用相册（注入）或本机文件。
 *
 * `Landing` / `EditPanel` 两个组件**留在仓库里但不再被引用**：它们是阶段 9~14 的
 * 嵌入版界面，删掉会丢掉那段交互的证据（比如"从主应用相册选"的置灰理由）。
 *
 * ## 页面流转
 *
 * ```
 * edit(画布 ⇄ 列表)  →  location(补坐标)  →  play  →  done
 *   ↑___________________|                    |        |
 *   └────────────────────────────────────────┴────────┘
 * ```
 *
 * 每一页的「← 返回」都回上一级；编辑页是顶层，在嵌入模式下它退化成
 * 「请宿主关掉这一层」（`requestClose`），用户不会被困在里面。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildJourney, type Journey } from '@travelmemory/trail';
import {
  createLibrarySource,
  pickFromSystem,
  setInjectedPhotos,
  type SystemPhoto,
} from '@travelmemory/photo-source';

import { initBridge, isEmbedded, parseBridgePhotos, requestClose, sendToParent } from './bridge';
import { loadIdentity, setInjectedIdentity } from '../core/identity';
import { bundleToJson, downloadBlob } from '../core/journeyBuild';
import {
  appendPhotos,
  createEmptyDraft,
  draftFromSystemPhotos,
  draftToBundle,
  draftToTrailPhotos,
  setPhotoLocation,
  unplacedPhotoIds,
  type EditableJourney,
} from '../core/editorModel';
import {
  canRedo,
  canUndo,
  commit,
  createHistory,
  historyIntent,
  redo,
  replace,
  undo,
  type HistoryState,
} from '../core/editorHistory';
import { CanvasEditor } from '../editor/CanvasEditor';
import { ListEditor } from '../editor/ListEditor';
import { setScopeOverride, type ScopeChoice } from '../core/viewScope';
import { LocationEditor } from './pages/LocationEditor';
import { DonePanel } from './ui/DonePanel';
import { EmbedGuidance } from './ui/EmbedGuidance';
import { PlayStage } from './ui/PlayStage';
import './styles.css';

/** `location` 是补全照片位置页：从编辑页进，补完/跳过都回编辑页。 */
type Mode = 'edit' | 'location' | 'play' | 'done';

/** 导出/播放时用的旅程标题。track-studio 不采集标题（那是 TrailShare 的事）。 */
const JOURNEY_TITLE = '我的旅程';

/** 编辑器两个视图。嵌入版进入即地图版（用户要求"点演示轨迹就直接进画布"）。 */
type EditorView = 'list' | 'canvas';

/**
 * 浅色（嵌入版）界面主体。
 *
 * 阶段 13：本文件从 `src/App.tsx` 迁到 `src/theme-light/`。
 * 阶段 20：状态从「照片数组」换成「草稿 + 撤销栈」，编辑器换成 `src/editor/` 的共享组件。
 */
export default function App(): JSX.Element {
  return (
    <div className="theme-light">
      <ThemeLightApp />
    </div>
  );
}

function ThemeLightApp(): JSX.Element {
  const [mode, setMode] = useState<Mode>('edit');
  const [history, setHistory] = useState<HistoryState<EditableJourney>>(() =>
    createHistory(createEmptyDraft(JOURNEY_TITLE)),
  );
  const [editorView, setEditorView] = useState<EditorView>('canvas');
  const [embedded, setEmbedded] = useState(false);
  /** 是否收到过主应用的 `init`。没收到时编辑器显示"正在接收"，而不是"没有照片"。 */
  const [initReceived, setInitReceived] = useState(false);
  /**
   * 主应用注入的照片。**不作为编辑真相**（真相是草稿），它的唯一用途是把照片
   * 交给 `photo-source` 的 library 来源（`setInjectedPhotos`），
   * 让「＋ 照片 → 主应用相册」还能再选一次。用 ref 而不是 state：没有 UI 读它，
   * 用 state 会在每次 init 时多触发一轮与画面无关的渲染。
   */
  const libraryPhotosRef = useRef<SystemPhoto[]>([]);
  /** 注入失败/缺失时的警告（§10.2 要求明说）。没有专门的"身份"面板了，它并进顶部提示。 */
  const [identityNote, setIdentityNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  const draft = history.present;

  /** 一次编辑：压进撤销栈。所有入口（列表、画布、补坐标、加照片）都走它。 */
  const applyDraft = useCallback((next: EditableJourney) => {
    setHistory((state) => commit(state, next));
  }, []);

  /** 拖动中：只改现状，不压历史（否则拖一次要撤几百下）。 */
  const previewDraft = useCallback((next: EditableJourney) => {
    setHistory((state) => replace(state, next));
  }, []);

  /** 切视图尺度：进撤销栈（理由同深色版）。 */
  const handleScopeChoice = useCallback((next: ScopeChoice) => {
    setHistory((state) => commit(state, setScopeOverride(state.present, next)));
  }, []);

  const handleUndo = useCallback(() => setHistory(undo), []);
  const handleRedo = useCallback(() => setHistory(redo), []);

  /* ── iframe 桥（§9） ───────────────────────────────────────── */
  useEffect(() => {
    setEmbedded(isEmbedded());
    return initBridge({
      onInit: (payload) => {
        const incoming = parseBridgePhotos(payload.photos);
        libraryPhotosRef.current = incoming;
        setInjectedPhotos(incoming);

        // 阶段 20：**收到照片就直接建草稿**，不再要求用户回首页点"从主应用相册选"。
        // 这一步同时决定了"进哪个视图"——编辑器初始视图是地图版。
        setHistory(createHistory(draftFromSystemPhotos(incoming, { title: JOURNEY_TITLE })));
        setInitReceived(true);

        // §10.2：优先用主应用注入的身份；没有/invalid 时退回临时身份并说明。
        // 身份本身没有界面了（导出签名在深色版），但注入必须做 —— `loadIdentity`
        // 之后的签名路径读的是模块内缓存，这里只是把它刷新成注入值。
        const accepted = payload.identity ? setInjectedIdentity(payload.identity) : false;
        setIdentityNote(accepted ? null : '主应用未提供身份，本次使用临时身份');
        // 只为了把注入身份落到模块缓存，不关心返回值（导出签名时才用）
        void loadIdentity();
      },
      // 主应用主动推新照片：**追加**而不是替换 —— 用户可能已经在画布上放过站、
      // 改过名，替换会把那些编排冲掉。`appendPhotos` 按 id 去重，重连不会翻倍。
      onPhotosUpdate: (next) => {
        libraryPhotosRef.current = next;
        setInjectedPhotos(next);
        setHistory((state) => commit(state, appendPhotos(state.present, next)));
        setInitReceived(true);
      },
    });
  }, []);

  /* ── 撤销/重做快捷键（与深色版同一套判定） ──────────────────── */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      // 输入框里 Ctrl+Z 要撤销文字，不能抢
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const intent = historyIntent(event);
      if (!intent) return;
      event.preventDefault();
      if (intent === 'undo') handleUndo();
      else handleRedo();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  /* ── 视频 Blob → URL ──────────────────────────────────────── */
  useEffect(() => {
    if (!videoBlob) {
      setVideoUrl(null);
      return;
    }
    const url = URL.createObjectURL(videoBlob);
    setVideoUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [videoBlob]);

  /* ── 加照片 ───────────────────────────────────────────────── */

  const addPhotos = useCallback((picked: readonly SystemPhoto[]) => {
    if (picked.length === 0) return;
    setHistory((state) => commit(state, appendPhotos(state.present, picked)));
    setInitReceived(true);
  }, []);

  const handlePickFiles = useCallback(async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      addPhotos(await pickFromSystem());
    } catch {
      setError('读取照片失败。请重试，或换一个浏览器。');
    } finally {
      setBusy(false);
    }
  }, [addPhotos]);

  /**
   * 「＋ 照片」的唯一入口。
   *
   * 嵌入时优先**主应用相册**（那些照片在后端，本机文件选择器选不到）；
   * 主应用没传照片或没启用时退回本机文件选择器 —— 两条路都要能走通，
   * 否则"主应用相册空"会变成"完全加不了照片"。
   */
  const handleAddPhotos = useCallback(async (): Promise<void> => {
    if (embedded) {
      setError(null);
      const library = createLibrarySource();
      if (library.available()) {
        try {
          const picked = await library.pick();
          if (picked.length > 0) {
            addPhotos(picked);
            return;
          }
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : '读取主应用相册失败。');
          return;
        }
      }
    }
    await handlePickFiles();
  }, [embedded, addPhotos, handlePickFiles]);

  /* ── 轨迹构建 ─────────────────────────────────────────────── */

  const trailPhotos = useMemo(() => draftToTrailPhotos(draft), [draft]);
  const locatedCount = useMemo(
    () => trailPhotos.filter((photo) => photo.lat !== null && photo.lng !== null).length,
    [trailPhotos],
  );

  const journey = useMemo<Journey | null>(() => {
    if (mode !== 'play' && mode !== 'done') return null;
    if (trailPhotos.length === 0) return null;
    return buildJourney({
      id: 'track-studio',
      title: draft.title,
      subtitle: `${trailPhotos.length} 张照片 · ${locatedCount} 个定位点`,
      photos: trailPhotos,
    });
  }, [mode, trailPhotos, locatedCount, draft.title]);

  /* ── 页面流转 ─────────────────────────────────────────────── */

  const handleGenerate = useCallback(() => setMode('play'), []);
  const handleBackToEdit = useCallback(() => setMode('edit'), []);
  const handleOpenLocationEditor = useCallback(() => setMode('location'), []);

  const handleApplyLocation = useCallback(
    (photoId: string, lat: number, lng: number) => {
      // 补的是**照片**的坐标，不是站点的手动坐标：用户拖过的站点位置不该被拽回去
      setHistory((state) => commit(state, setPhotoLocation(state.present, photoId, lat, lng)));
    },
    [],
  );

  const handleExported = useCallback((blob: Blob) => {
    setVideoBlob(blob);
    setMode('done');
  }, []);

  const handleDownloadVideo = useCallback(() => {
    if (!videoBlob) return;
    downloadBlob(videoBlob, 'track-studio.webm');
  }, [videoBlob]);

  const handleDownloadJourney = useCallback(() => {
    const bundle = draftToBundle(draft);
    downloadBlob(new Blob([bundleToJson(bundle)], { type: 'application/json' }), 'journey.json');
  }, [draft]);

  const handleImportToMain = useCallback(() => {
    sendToParent({ type: 'import-to-main', journey: draftToBundle(draft) });
  }, [draft]);

  /**
   * 顶层页面的「返回 / 关闭」。
   *
   * 嵌入时先请求宿主关掉这一层：iframe 被卸载，照片、视频、草稿随子文档一起释放，
   * 不需要我们逐项清理。独立打开时才走本地清空。
   */
  const handleClose = useCallback(() => {
    if (requestClose()) return;
    setHistory(createHistory(createEmptyDraft(JOURNEY_TITLE)));
    setVideoBlob(null);
    setMode('edit');
  }, []);

  /* ── 渲染 ─────────────────────────────────────────────────── */

  /**
   * 任务书 §6.4：`embed.html` 被**直接打开**时给整页引导（不自动跳转）。
   *
   * 判定口径刻意只多一条 `entry === 'embed' && !inIframe`，**不动** `embedded`
   * （它来自 `isEmbedded()`，即 `?embedded=1`）：`public/embed-harness.html`
   * 是同源 iframe 指向 `/?embedded=1`，入口是 standalone，一旦绑死就会让 harness 失效。
   */
  const entry =
    typeof document === 'undefined' ? 'standalone' : document.documentElement.dataset.entry;
  const inIframe = typeof window !== 'undefined' && window.parent !== window;
  if (entry === 'embed' && !inIframe) {
    return <EmbedGuidance />;
  }

  if (mode === 'location') {
    const photos = draft.stops.flatMap((stop) => stop.photos);
    return (
      <LocationEditor photos={photos} onApply={handleApplyLocation} onExit={handleBackToEdit} />
    );
  }

  if (mode === 'play' && journey && journey.track.length > 0) {
    return <PlayStage journey={journey} onBack={handleBackToEdit} onExported={handleExported} />;
  }

  if (mode === 'done') {
    return (
      <DonePanel
        videoUrl={videoUrl}
        videoSizeMb={videoBlob ? videoBlob.size / (1024 * 1024) : null}
        embedded={embedded}
        onDownloadVideo={handleDownloadVideo}
        onDownloadJourney={handleDownloadJourney}
        onImportToMain={handleImportToMain}
        onBackToEdit={handleBackToEdit}
        onClose={handleClose}
      />
    );
  }

  if (mode === 'play') {
    // 走到这里只可能是"带位置的照片不足 2 张"，buildJourney 没有轨迹
    return (
      <div className="panel">
        <header className="panel-head">
          <div>
            <h1>还差一点</h1>
            <p className="lead">
              这条轨迹至少需要 2 张带位置信息的照片。回去多选几张，或在地图版上点一下给站点放个位置。
            </p>
          </div>
        </header>
        <div className="panel-foot">
          <button type="button" className="btn btn-primary" onClick={handleBackToEdit}>
            返回调整
          </button>
        </div>
      </div>
    );
  }

  /* 编辑页：两个视图共用一份草稿、一套撤销栈 */
  const skippedCount = unplacedPhotoIds(draft).length;
  const notice = !initReceived
    ? '正在接收主应用的照片…稍等一秒；也可以直接点「＋ 照片」自己选。'
    : error
      ? error
      : busy
        ? '正在读取照片…'
        : (identityNote ?? undefined);

  const shared = {
    draft,
    onPlay: handleGenerate,
    onBack: handleClose,
    skippedCount,
    tone: 'light' as const,
    onAddPhotos: () => void handleAddPhotos(),
    notice,
    onFixLocations: handleOpenLocationEditor,
    scopeChoice: draft.viewScopeOverride ?? ('auto' as const),
    onScopeChoiceChange: handleScopeChoice,
  };

  if (editorView === 'list') {
    return (
      <ListEditor
        {...shared}
        onChange={applyDraft}
        onOpenCanvas={() => setEditorView('canvas')}
      />
    );
  }

  return (
    <CanvasEditor
      {...shared}
      onPreview={previewDraft}
      onCommit={applyDraft}
      onUndo={handleUndo}
      onRedo={handleRedo}
      canUndo={canUndo(history)}
      canRedo={canRedo(history)}
      onOpenList={() => setEditorView('list')}
    />
  );
}
