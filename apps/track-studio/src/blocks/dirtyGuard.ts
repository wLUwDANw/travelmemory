/** 会丢草稿的动作要二次确认（阶段 22 重构版 4.0 §7）。
 *
 * ## dirty 怎么算
 *
 * 只比较**业务数据**：站点、照片元数据、坐标、交通、封面、虚拟点信息。
 * UI 态（hover、选中块、滚动位置、toast、菜单开关）不参与 —— 否则"我只是把鼠标
 * 移开"也会被当成"你有未保存的修改"。
 *
 * ## 为什么用序列化而不是引用比较
 *
 * 草稿是不可变结构，但撤销/重做会换回旧对象；引用相等会把"改回原样"误判成 dirty。
 * 序列化后比较既简单又正确，代价是每次渲染一次 `JSON.stringify` —— 草稿是几十个
 * 站点的小对象，量级可以忽略。
 */

import type { EditableJourney } from '../core/editorModel';

/** 只保留会丢的业务字段（顺序稳定，便于比较）。 */
export function serializeDraft(draft: EditableJourney): string {
  return JSON.stringify({
    title: draft.title,
    stops: draft.stops.map((stop) => ({
      id: stop.id,
      name: stop.name,
      date: stop.date,
      kind: stop.blockKind ?? 'place',
      virtualType: stop.virtualType ?? null,
      note: stop.note ?? null,
      transport: stop.transportToNext ?? null,
      lat: stop.manualLat ?? null,
      lng: stop.manualLng ?? null,
      cover: stop.coverPhotoId ?? null,
      photos: stop.photos.map((photo) => ({
        id: photo.id,
        name: photo.name,
        lat: photo.lat ?? null,
        lng: photo.lng ?? null,
        title: photo.title ?? null,
      })),
    })),
  });
}

/** 当前草稿与"上次保存/生成时的快照"是否不同。 */
export function isDraftDirty(draft: EditableJourney, savedSnapshot: string): boolean {
  return serializeDraft(draft) !== savedSnapshot;
}

export interface DirtyPrompt {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
}

/** 统一的确认文案（标题/正文/按钮都只有一份）。 */
export const DIRTY_PROMPT: DirtyPrompt = {
  title: '离开后当前草稿会丢失',
  body: '你有尚未保存的修改。离开后，当前旅程积木、坐标和交通设置会丢失。',
  confirmLabel: '仍然离开',
  cancelLabel: '取消',
};
