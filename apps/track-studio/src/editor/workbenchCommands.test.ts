/** 工作台交互规则的纯函数测试（阶段 22.1）。
 *
 * 这些规则被**两个入口**共用（它们都用 `CanvasEditor`），所以断言它们就等于断言
 * "两个入口的左键/右键行为一致"—— 比在两个 App 里各测一遍更可靠。
 */

import { describe, expect, it } from 'vitest';

import {
  blankMenuItems,
  DRAG_THRESHOLD_PX,
  defaultStopName,
  formatCoord,
  isDragGesture,
  resolveContextAction,
  resolveLeftClick,
} from './workbenchCommands';

describe('左键语义', () => {
  it('不在补坐标态时只清选中 —— 绝不新增站点', () => {
    expect(resolveLeftClick(false)).toEqual({ kind: 'clear-selection' });
  });

  it('补坐标态是唯一例外：这一下是"给照片定位置"', () => {
    expect(resolveLeftClick(true)).toEqual({ kind: 'place-photo' });
  });
});

describe('右键菜单', () => {
  it('五项齐全，「移动现有照片」在取消之前（阶段 22.3）', () => {
    const items = blankMenuItems({ hasPhotos: true, hasPlacedPhotos: true });
    expect(items.map((item) => item.id)).toEqual([
      'add-stop',
      'add-photo-stop',
      'locate-photo',
      'move-photo',
      'cancel',
    ]);
    expect(items.every((item) => item.label.length > 0)).toBe(true);
  });

  it('没有照片 / 没有已定位照片时，「移动现有照片」置灰并给理由', () => {
    const empty = blankMenuItems({ hasPhotos: false, hasPlacedPhotos: false });
    const moveEmpty = empty.find((item) => item.id === 'move-photo')!;
    expect(moveEmpty.disabledReason).toBe('照片库为空');

    const unplaced = blankMenuItems({ hasPhotos: true, hasPlacedPhotos: false });
    const moveUnplaced = unplaced.find((item) => item.id === 'move-photo')!;
    expect(moveUnplaced.disabledReason).toBe('还没有放到地图上的照片');

    const ready = blankMenuItems({ hasPhotos: true, hasPlacedPhotos: true });
    expect(ready.find((item) => item.id === 'move-photo')!.disabledReason).toBeUndefined();
  });

  it('每一项都有明确的去向（不允许"点了没反应"）', () => {
    expect(resolveContextAction('add-stop')).toEqual({ kind: 'open-stop-form' });
    expect(resolveContextAction('add-photo-stop')).toEqual({ kind: 'open-photo-list' });
    expect(resolveContextAction('locate-photo')).toEqual({ kind: 'pick-photo-from-tray' });
    expect(resolveContextAction('move-photo')).toEqual({ kind: 'open-move-picker' });
    expect(resolveContextAction('cancel')).toEqual({ kind: 'close' });
  });
});

describe('拖动阈值', () => {
  it('小于 5px 算点击（按住时的抖动不该变成一次坐标编辑）', () => {
    expect(DRAG_THRESHOLD_PX).toBe(5);
    expect(isDragGesture(1, 1)).toBe(false);
    expect(isDragGesture(3, 3)).toBe(false);
  });

  it('超过阈值算拖动（用欧氏距离，不是单轴）', () => {
    expect(isDragGesture(4, 4)).toBe(true);
    expect(isDragGesture(-9, 0)).toBe(true);
  });
});

describe('默认名与坐标文案', () => {
  it('空名字时是"第 N 站"（序号是它唯一的身份）', () => {
    expect(defaultStopName(0)).toBe('第 1 站');
    expect(defaultStopName(7)).toBe('第 8 站');
  });

  it('坐标默认 4 位小数；缺一个就是"未定位"', () => {
    expect(formatCoord(30.25123, 120.15432)).toBe('30.2512, 120.1543');
    expect(formatCoord(undefined, 120)).toBe('未定位');
    expect(formatCoord(30, Number.NaN)).toBe('未定位');
  });
});
