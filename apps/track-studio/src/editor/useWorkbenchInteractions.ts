/** 工作台交互的**唯一实现**（阶段 22.1）。
 *
 * 独立入口与嵌入入口都用 `CanvasEditor`，而 `CanvasEditor` 用这个 hook ——
 * 所以"左键怎么响应、右键菜单有哪些项、拖动多少算拖动"只有一份代码。
 * 两个 App 只负责把**数据源**与**落库方式**传进来（一个存内存、一个存草稿 + 回传宿主）。
 *
 * 输入中的文字（右键新建站点的名字）由调用方用 `textDrafts` 受控保存：
 * 关掉菜单、切抽屉、返回上一级都不该把半截名字丢掉（任务书 §2.3）。
 */

import { useCallback, useMemo, useState } from 'react';

import {
  addStopAt,
  hasCoordinate,
  type EditableJourney,
  type EditablePhoto,
} from '../core/editorModel';
import {
  defaultStopName,
  resolveContextAction,
  type ContextAction,
  type ContextMenuMode,
  type ContextPoint,
} from './workbenchCommands';

/** 右键"新建站点"名字的草稿键。 */
export const CONTEXT_NAME_KEY = 'context-stop-name';

export interface MenuState {
  point: ContextPoint;
  mode: ContextMenuMode;
}

export interface WorkbenchInteractionsOptions {
  draft: EditableJourney;
  /** 写回草稿（压一次历史）。 */
  onCommit: (next: EditableJourney, before?: EditableJourney) => void;
  /** 把某张照片放到某个位置（写回草稿 + 可能回传宿主）。 */
  onPlacePhotoAt: (photoId: string, lat: number, lng: number) => void;
  /** 进入"从托盘挑一张照片放到这里"的模式。 */
  onPickPhotoAt: (lat: number, lng: number) => void;
  /** 打开"移动现有照片"选择器，落点是这次右键的位置（阶段 22.3）。 */
  onMovePhotoAt?: (lat: number, lng: number) => void;
  textDrafts?: Record<string, string>;
  onTextDraftChange?: (key: string, value: string) => void;
}

export interface WorkbenchInteractions {
  menu: MenuState | null;
  openMenu: (point: ContextPoint) => void;
  closeMenu: () => void;
  choose: (action: ContextAction) => void;
  /** 菜单里"照片站点"这一步可见的候选（还没自己坐标的照片）。 */
  unplacedPhotos: EditablePhoto[];
  pickPhoto: (photoId: string) => void;
  /** 新建站点表单里的名字（受控：存在 `textDrafts`，关掉再开还在）。 */
  newStopName: string;
  setNewStopName: (value: string) => void;
  confirmNewStop: () => void;
}

/** 还没有自己坐标的照片（"添加照片站点"的候选）。 */
export function unplacedPhotoList(draft: EditableJourney): EditablePhoto[] {
  const out: EditablePhoto[] = [];
  for (const stop of draft.stops) {
    for (const photo of stop.photos) {
      if (!hasCoordinate(photo.lat, photo.lng)) out.push(photo);
    }
  }
  return out;
}

export function useWorkbenchInteractions({
  draft,
  onCommit,
  onPlacePhotoAt,
  onPickPhotoAt,
  onMovePhotoAt,
  textDrafts,
  onTextDraftChange,
}: WorkbenchInteractionsOptions): WorkbenchInteractions {
  const [menu, setMenu] = useState<MenuState | null>(null);
  /** 没传 `textDrafts` 时的本地兜底（组件测试用；两个 App 都传了受控版本）。 */
  const [localName, setLocalName] = useState('');

  const newStopName = textDrafts?.[CONTEXT_NAME_KEY] ?? localName;
  const setNewStopName = useCallback(
    (value: string) => {
      if (onTextDraftChange) onTextDraftChange(CONTEXT_NAME_KEY, value);
      else setLocalName(value);
    },
    [onTextDraftChange],
  );

  const unplacedPhotos = useMemo(() => unplacedPhotoList(draft), [draft]);

  const openMenu = useCallback((point: ContextPoint) => {
    setMenu({ point, mode: 'root' });
  }, []);

  const closeMenu = useCallback(() => setMenu(null), []);

  const choose = useCallback((action: ContextAction) => {
    const outcome = resolveContextAction(action);
    if (outcome.kind === 'close') {
      setMenu(null);
      return;
    }
    setMenu((state) => (state ? { ...state, mode: outcome.kind === 'open-stop-form' ? 'stop-form' : 'photo-list' } : state));
  }, []);

  const pickPhoto = useCallback(
    (photoId: string) => {
      const point = menu?.point;
      setMenu(null);
      if (!point) return;
      onPlacePhotoAt(photoId, point.lat, point.lng);
    },
    [menu, onPlacePhotoAt],
  );

  const confirmNewStop = useCallback(() => {
    const point = menu?.point;
    if (!point) return;
    const named = newStopName.trim();
    // 名字为空就用"第 N 站"：一串同名站在列表里分不出谁是谁
    const finalName = named.length > 0 ? named : defaultStopName(draft.stops.length);
    onCommit(addStopAt(draft, point.lat, point.lng, finalName));
    // 只有明确"确认"才清 —— 取消时文字要留着（用户可能就是按错了 Esc）
    setNewStopName('');
    setMenu(null);
  }, [draft, menu, newStopName, onCommit, setNewStopName]);

  const selectPhotoFromTray = useCallback(
    (lat: number, lng: number) => {
      onPickPhotoAt(lat, lng);
      setMenu(null);
    },
    [onPickPhotoAt],
  );

  // `locate-photo` 走托盘：菜单关掉，交给上层打开照片抽屉
  const chooseWithTray = useCallback(
    (action: ContextAction) => {
      if (action !== 'locate-photo' && action !== 'move-photo') {
        choose(action);
        return;
      }
      const point = menu?.point;
      setMenu(null);
      if (!point) return;
      if (action === 'locate-photo') selectPhotoFromTray(point.lat, point.lng);
      else onMovePhotoAt?.(point.lat, point.lng);
    },
    [choose, menu, selectPhotoFromTray, onMovePhotoAt],
  );

  return {
    menu,
    openMenu,
    closeMenu,
    choose: chooseWithTray,
    unplacedPhotos,
    pickPhoto,
    newStopName,
    setNewStopName,
    confirmNewStop,
  };
}
