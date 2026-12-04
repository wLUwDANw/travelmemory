/** 坐标同步分流（阶段 22.3）——纯函数逐格断言。
 *
 * 三类照片三条路，任何一格走错都会退回到用户报的那句
 * "保存照片坐标失败：坐标补标失败：照片不存在，或后端尚未启用照片导入能力"。
 */

import { describe, expect, it } from 'vitest';

import {
  coordinateSaveMessage,
  coordinateStateFor,
  resolvePhotoSync,
} from './photoSync';

const LIBRARY = new Set(['pm', 'plegacy']);

describe('resolvePhotoSync', () => {
  it('主应用照片：发，且用 backendPhotoId 写库', () => {
    const plan = resolvePhotoSync({ id: 'pm', syncKind: 'main-library', backendPhotoId: 'be-1' }, LIBRARY);
    expect(plan).toMatchObject({ kind: 'main-library', shouldSend: true, backendPhotoId: 'be-1' });
    expect(plan.message).toContain('正在同步到主应用照片库');
  });

  it('主应用照片但缺 backendPhotoId：不发，并说明原因', () => {
    const plan = resolvePhotoSync({ id: 'px', syncKind: 'main-library' }, new Set(['px']));
    // 在注入列表里 → 退回用 id 当后端 id（老载荷）
    expect(plan.shouldSend).toBe(true);
    expect(plan.backendPhotoId).toBe('px');

    const orphan = resolvePhotoSync({ id: 'py', syncKind: 'main-library' }, new Set());
    expect(orphan.shouldSend).toBe(false);
    expect(orphan.message).toContain('缺少主应用照片编号');
  });

  it('本机导入照片：不发，并说清不会写入主应用照片库', () => {
    const plan = resolvePhotoSync({ id: 'plocal', syncKind: 'local-import' }, LIBRARY);
    expect(plan.shouldSend).toBe(false);
    expect(plan.kind).toBe('local-import');
    expect(plan.message).toContain('不会写入主应用照片库');
  });

  it('演示照片：不发，并说清只影响当前演示', () => {
    const plan = resolvePhotoSync({ id: 'pdemo', sourceKind: 'demo' }, LIBRARY);
    expect(plan.shouldSend).toBe(false);
    expect(plan.kind).toBe('demo');
    expect(plan.message).toContain('不会写入照片库');
  });

  it('旧数据没有 syncKind：在注入列表里算主库，不在就不碰', () => {
    expect(resolvePhotoSync({ id: 'plegacy' }, LIBRARY)).toMatchObject({
      kind: 'main-library',
      shouldSend: true,
      backendPhotoId: 'plegacy',
    });
    // 关键的一格：不在列表里 → 当成本机照片，**不误同步**
    expect(resolvePhotoSync({ id: 'punknown' }, LIBRARY)).toMatchObject({
      kind: 'local-import',
      shouldSend: false,
    });
  });

  it('独立入口（没有宿主）传空集：所有照片都不同步', () => {
    expect(resolvePhotoSync({ id: 'pm', syncKind: 'main-library', backendPhotoId: 'be-1' }, new Set()))
      .toMatchObject({ shouldSend: true });
    // ↑ 显式声明成主库的仍然会发（那是数据说的），但独立入口根本不启动桥
    expect(resolvePhotoSync({ id: 'p1' }, new Set()).shouldSend).toBe(false);
  });
});

describe('coordinateStateFor / coordinateSaveMessage', () => {
  it('要发的进 syncing；不发的进 draft-only 并带原因', () => {
    const send = resolvePhotoSync({ id: 'pm', syncKind: 'main-library', backendPhotoId: 'be-1' });
    expect(coordinateStateFor(send, 'pm')).toEqual({
      status: 'syncing',
      photoId: 'pm',
      backendPhotoId: 'be-1',
    });

    const demo = resolvePhotoSync({ id: 'pd', sourceKind: 'demo' });
    expect(coordinateStateFor(demo, 'pd')).toEqual({
      status: 'draft-only',
      photoId: 'pd',
      reason: 'demo',
    });
  });

  it('文案与状态一致：草稿先落地的说法永远在第一句', () => {
    const local = resolvePhotoSync({ id: 'pl', syncKind: 'local-import' });
    const state = coordinateStateFor(local, 'pl');
    expect(coordinateSaveMessage(state, local)).toBe(local.message);
    expect(coordinateSaveMessage({ status: 'idle' })).toBeNull();
  });
});
