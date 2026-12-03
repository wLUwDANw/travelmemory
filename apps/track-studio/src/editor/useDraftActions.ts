/** 草稿级动作（阶段 22.2）——两个入口共用这一份。
 *
 * ## 为什么不让每个 App 各写一遍
 *
 * "清空""合并成组""设组封面""移除照片"这几个动作在两个入口里必须**逐字一致**：
 * 少一处 `normalize`、多一次 `commit`，用户看到的就是"独立版能撤销、嵌入版撤不了"。
 * 所以它们被收进一个 hook，App 只负责把 `draft` 与 `onCommit` 传进来。
 *
 * ## 顺序操作的口径
 *
 * 顺序的真相是"托盘里照片的排列"，也就是草稿里 `stops` 的顺序（一站在托盘里可能
 * 对应多张照片）。所以"前移这张照片"= 把它所在的**站**往前挪一位。同一站内的照片
 * 相对顺序不动 —— 用户点的是照片，挪的是站，这一点在文档里写清楚了。
 */

import { useCallback } from 'react';

import {
  clearDraft,
  moveStop,
  moveStopToEdge,
  removePhotoFromDraft,
  setClusterCover,
  type EditableJourney,
} from '../core/editorModel';
import { mergeIntoCluster } from '../core/viewScope';
import type { TrayCommand } from './PhotoTray';

export interface DraftActions {
  /** 清空当前行程（可撤销；不碰照片库）。 */
  clear: () => void;
  /** 给一组站点设封面。 */
  setCover: (memberStopIds: readonly string[], photoId: string) => void;
  /** 托盘的右键 / 多选命令。 */
  trayCommand: (command: TrayCommand) => void;
}

export function useDraftActions(options: {
  draft: EditableJourney;
  onCommit: (next: EditableJourney) => void;
}): DraftActions {
  const { draft, onCommit } = options;

  const clear = useCallback((): void => {
    const next = clearDraft(draft);
    if (next !== draft) onCommit(next);
  }, [draft, onCommit]);

  const setCover = useCallback(
    (memberStopIds: readonly string[], photoId: string): void => {
      const result = setClusterCover(draft, memberStopIds, photoId);
      if (result.clusterId) onCommit(result.draft);
    },
    [draft, onCommit],
  );

  const trayCommand = useCallback(
    (command: TrayCommand): void => {
      if (command.kind === 'reorder') {
        const stop = draft.stops.find((item) =>
          item.photos.some((photo) => photo.id === command.photoId),
        );
        if (!stop) return;
        const next =
          command.move === 'up' || command.move === 'down'
            ? moveStop(draft, stop.id, command.move)
            : moveStopToEdge(draft, stop.id, command.move === 'first' ? 'first' : 'last');
        if (next !== draft) onCommit(next);
        return;
      }

      if (command.kind === 'remove') {
        let next = draft;
        for (const photoId of command.photoIds) next = removePhotoFromDraft(next, photoId);
        if (next !== draft) onCommit(next);
        return;
      }

      if (command.kind === 'merge') {
        const stopIds: string[] = [];
        for (const photoId of command.photoIds) {
          const stop = draft.stops.find((item) =>
            item.photos.some((photo) => photo.id === photoId),
          );
          // 同一个站里的两张照片不应该被算成两个成员
          if (stop && !stopIds.includes(stop.id)) stopIds.push(stop.id);
        }
        if (stopIds.length < 2) return;
        onCommit(mergeIntoCluster(draft, stopIds));
        return;
      }

      if (command.kind === 'set-cover') {
        const stop = draft.stops.find((item) =>
          item.photos.some((photo) => photo.id === command.photoId),
        );
        if (!stop?.clusterId) return;
        const members = draft.stops.filter((item) => item.clusterId === stop.clusterId);
        if (members.length < 2) return;
        setCover(members.map((item) => item.id), command.photoId);
      }
    },
    [draft, onCommit, setCover],
  );

  return { clear, setCover, trayCommand };
}
