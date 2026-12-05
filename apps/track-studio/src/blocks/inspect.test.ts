/** 图标注册表与悬浮卡文案（阶段 22 重构版 §5 / §8 / §10）。 */

import { describe, expect, it } from 'vitest';

import { VIRTUAL_ICONS, virtualAria, virtualHint, virtualIcon, virtualLabel } from './icons';
import { formatCoord, formatDistance, inspectPlace, inspectRoute, inspectStop, inspectVirtual } from './inspect';
import type { EditableStop } from '../core/editorModel';

function stop(over: Partial<EditableStop> = {}): EditableStop {
  return {
    id: 's1',
    name: '赛里木湖',
    date: '2026-04-18',
    order: 0,
    photos: [],
    transportToNext: 'drive',
    manualLat: 44.6,
    manualLng: 81.0,
    ...over,
  };
}

describe('图标注册表', () => {
  it('`家` 在注册表里，且三条硬要求齐全', () => {
    const home = VIRTUAL_ICONS.find((icon) => icon.key === 'home');
    expect(home).toBeDefined();
    expect(home!.label).toBe('家');
    expect(home!.hint).toContain('出发或回到');
    expect(home!.paths.length).toBeGreaterThan(0);
  });

  it('至少六枚，key 不重复', () => {
    expect(VIRTUAL_ICONS.length).toBeGreaterThanOrEqual(6);
    expect(new Set(VIRTUAL_ICONS.map((icon) => icon.key)).size).toBe(VIRTUAL_ICONS.length);
  });

  it('每枚都有中文名、一句话提示、非空路径（aria-label 由 label 提供）', () => {
    for (const icon of VIRTUAL_ICONS) {
      expect(icon.label.length).toBeGreaterThan(0);
      expect(icon.hint.length).toBeGreaterThan(0);
      expect(icon.paths.length).toBeGreaterThan(0);
      // 读屏名字与选择器标题是同一个值，不允许分叉
      expect(virtualLabel(icon.key)).toBe(icon.label);
      expect(virtualHint(icon.key)).toBe(icon.hint);
    }
  });

  it('读屏描述不重复标签（"家：家：…" 是上一版的 bug）', () => {
    for (const icon of VIRTUAL_ICONS) {
      const aria = virtualAria(icon.key);
      expect(aria.startsWith(`${icon.label}：${icon.label}`)).toBe(false);
      expect(aria).toContain(icon.label);
      expect(aria.length).toBeGreaterThan(icon.label.length);
    }
  });

  it('未知 key 退回"其他"，不白屏', () => {
    expect(virtualIcon('teleport').key).toBe('other');
    expect(virtualIcon(undefined).key).toBe('other');
  });
});

describe('悬浮卡文案', () => {
  it('一张照片时**不写**"共 1 张"', () => {
    const card = inspectPlace(stop({ photos: [{ id: 'p1', name: 'a.jpg', thumbnailDataUrl: 'x' }] }));
    expect(card.subtitle).toBeUndefined();
    expect(card.ariaLabel).not.toContain('共 1 张');
  });

  it('多张照片才写"共 N 张"', () => {
    const card = inspectPlace(
      stop({
        photos: [
          { id: 'p1', name: 'a.jpg', thumbnailDataUrl: 'x' },
          { id: 'p2', name: 'b.jpg', thumbnailDataUrl: 'x' },
        ],
      }),
    );
    expect(card.subtitle).toBe('共 2 张照片');
  });

  it('坐标固定 4 位小数', () => {
    expect(formatCoord(44.6, 81.012345)).toBe('44.6000, 81.0123');
    expect(formatCoord(undefined, 81)).toBe('未定位');
  });

  it('虚拟点：标题是图标名，第二行是用户补充（一行）', () => {
    const card = inspectVirtual(
      stop({ blockKind: 'virtual', virtualType: 'lodging', note: '今晚住这里', name: 'lodging' }),
    );
    expect(card.title).toBe('住宿');
    expect(card.subtitle).toBe('今晚住这里');
    expect(card.detail).toBe(formatCoord(44.6, 81.0));
  });

  it('虚拟点没补充时整行不渲染', () => {
    const card = inspectVirtual(stop({ blockKind: 'virtual', virtualType: 'fuel' }));
    expect(card.subtitle).toBeUndefined();
  });

  it('轨迹：交通方式 + A → B + 直线距离（**不出现时长**）', () => {
    const card = inspectRoute({ mode: 'bus', fromName: '甲', toName: '乙', distanceM: 1500 });
    expect(card.title).toBe('公交');
    expect(card.subtitle).toBe('甲 → 乙');
    expect(card.detail).toBe('直线 1.5 km');
    expect(card.ariaLabel).not.toContain('分钟');
    expect(formatDistance(320)).toBe('直线 320 m');
  });

  it('轨迹缺交通方式时说"待补"，不假装是自驾', () => {
    const card = inspectRoute({ mode: null, fromName: '甲', toName: '乙', distanceM: 10 });
    expect(card.title).toBe('待补轨迹');
    expect(card.detail).toContain('还没选交通方式');
  });

  it('inspectStop 按块类型分派', () => {
    expect(inspectStop(stop({ blockKind: 'virtual', virtualType: 'meal' })).title).toBe('餐饮');
    expect(inspectStop(stop()).title).toBe('赛里木湖');
  });
});
