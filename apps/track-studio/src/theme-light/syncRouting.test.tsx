// @vitest-environment jsdom
/** 坐标同步分流（阶段 22.3）—— 只对**主应用照片**发 `photo-location`。
 *
 * ## 为什么这条必须用真桥来测
 *
 * 用户看到的那句"保存照片坐标失败：坐标补标失败：照片不存在…"来自链路末端：
 * 子应用发了一条 `photo-location`，宿主拿它去 PATCH 一个不存在的后端记录，
 * 404 被包成错误弹回来。只测纯函数不够 —— 真正要证明的是
 * **本机照片与演示照片根本不会把消息发出去**。
 *
 * 所以这里把整条路搭起来：`?embedded=1` 让桥生效 → 派发一条 `init` →
 * 在画布上给照片补坐标 → 数 `postMessage` 里出现了几条 `photo-location`。
 */

import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';

import LightApp from './App';

/** 一张线上照片（`bytes` 必须是真的 ArrayBuffer，否则解析器会丢掉它）。 */
function bridgePhoto(over: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'x',
    name: 'x.jpg',
    bytes: new ArrayBuffer(8),
    thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
    ...over,
  };
}

let container: HTMLDivElement;
let root: Root;
let posted: Array<Record<string, unknown>>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  posted = [];
  // 桥只在 `?embedded=1` 时启动
  window.history.replaceState({}, '', '/?embedded=1');
  // jsdom 里 window.parent === window，拦它就能看到全部外发消息
  vi.spyOn(window, 'postMessage').mockImplementation(((message: unknown) => {
    if (message && typeof message === 'object') posted.push(message as Record<string, unknown>);
  }) as typeof window.postMessage);

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

/** 派发一条 `init`：四张照片分别代表四种来源。 */
async function handshake(): Promise<void> {
  await act(async () => {
    root.render(<LightApp />);
  });
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: window.location.origin,
        data: {
          type: 'init',
          protocol: 4,
          payload: {
            photos: [
              // ① 主应用照片（新协议：显式标了 syncKind + backendPhotoId）
              bridgePhoto({ id: 'pm', name: '主库.jpg', syncKind: 'main-library', backendPhotoId: 'be-1' }),
              // ② 主应用照片（老协议：没有 syncKind，只能靠"在注入列表里"判断）
              bridgePhoto({ id: 'plegacy', name: '老载荷.jpg' }),
              // ③ 本机导入（宿主明确说了不是主库照片）
              bridgePhoto({ id: 'plocal', name: '本机.jpg', syncKind: 'local-import' }),
              // ④ 演示照片
              bridgePhoto({ id: 'pdemo', name: '演示.jpg', sourceKind: 'demo', syncKind: 'demo' }),
            ],
            trips: [],
          },
        },
      }),
    );
  });
}

/**
 * 给"这张照片所在的那一块"选一个位置。
 *
 * 块编辑器里坐标挂在**块**上（照片没有独立落点），所以路径是
 * 块卡 → 选点 → 小窗 → 手填坐标（不依赖 canvas，jsdom 也能跑）。
 */
async function placePhoto(photoId: string): Promise<void> {
  const card = container.querySelector<HTMLElement>(
    `[data-testid="block-place"][data-photo-ids~="${photoId}"]`,
  );
  expect(card).not.toBeNull();
  await act(async () => {
    card!.querySelector<HTMLElement>('[data-action="locate-block"]')?.click();
  });
  const input = container.querySelector<HTMLInputElement>('[data-testid="coords-input"]');
  expect(input).not.toBeNull();
  await act(async () => {
    fireEvent.change(input!, { target: { value: '30.25, 120.15' } });
  });
  await act(async () => {
    container.querySelector<HTMLElement>('[data-action="apply-coords"]')?.click();
  });
}

function locationMessages(): Array<Record<string, unknown>> {
  return posted.filter((message) => message.type === 'photo-location');
}

describe('坐标同步分流', () => {
  it('主应用照片：发 photo-location，并带上 backendPhotoId', async () => {
    await handshake();
    await placePhoto('pm');

    const messages = locationMessages();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      photoId: 'pm',
      backendPhotoId: 'be-1',
      source: 'user',
    });
    expect(container.textContent).toContain('正在同步到主应用照片库');
  });

  it('老载荷（没有 syncKind）但确实在注入列表里：按主应用照片处理', async () => {
    await handshake();
    await placePhoto('plegacy');

    const messages = locationMessages();
    expect(messages).toHaveLength(1);
    // 没有 backendPhotoId 时退回 photoId —— 对主库照片这两个值相同
    expect(messages[0]).toMatchObject({ photoId: 'plegacy', backendPhotoId: 'plegacy' });
  });

  it('本机导入照片：一条都不发，并且说清"不会写入主应用照片库"', async () => {
    await handshake();
    await placePhoto('plocal');

    expect(locationMessages()).toHaveLength(0);
    expect(container.textContent).toContain('不会写入主应用照片库');
  });

  it('演示照片：一条都不发，并且说清"不会写入照片库"', async () => {
    await handshake();
    await placePhoto('pdemo');

    expect(locationMessages()).toHaveLength(0);
    expect(container.textContent).toContain('不会写入照片库');
  });

  it('不升协议：始终是 v4，消息里没有新类型', async () => {
    await handshake();
    await placePhoto('pm');
    const init = posted.find((message) => message.type === 'init');
    // 宿主发的 init 不在 posted 里（那是父窗口的事），这里只检查子应用外发的类型集合
    const types = new Set(posted.map((message) => message.type));
    expect(init).toBeUndefined();
    expect([...types].every((type) => type === 'ready' || type === 'photo-location')).toBe(true);
  });
});
