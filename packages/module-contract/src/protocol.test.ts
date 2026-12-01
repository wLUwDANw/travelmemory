import { describe, expect, it } from 'vitest';

import {
  MODULE_IDS,
  MODULE_MANIFESTS,
  PROTOCOL_VERSION,
  containsSecretPayload,
  isChildToHostMessage,
  isHostToChildMessage,
  moduleById,
  parseBridgePhotos,
  toBridgeArrayBuffer,
} from './index';
import {
  CHILD_TO_HOST_FIXTURES,
  HOST_TO_CHILD_FIXTURES,
  HOST_TO_CHILD_STALE_INIT,
  REQUEST_CLOSE_FIXTURE,
} from './fixtures';

const FALLBACK = 'data:image/png;base64,AA==';

describe('消息信封', () => {
  it('全部 golden 样本都能被守卫识别', () => {
    for (const message of HOST_TO_CHILD_FIXTURES) {
      expect(isHostToChildMessage(message)).toBe(true);
    }
    for (const message of CHILD_TO_HOST_FIXTURES) {
      expect(isChildToHostMessage(message)).toBe(true);
    }
  });

  it('协议版本钉在 3，清单里的 protocol 与它逐条一致', () => {
    // 写死数字而不是用常量互相印证：两边都用常量时"一起改错"也是绿的。
    expect(PROTOCOL_VERSION).toBe(3);
    for (const manifest of MODULE_MANIFESTS) {
      expect(manifest.protocol).toBe(3);
    }
  });

  it('init 必须带整数 protocol（缺了或传字符串都拒绝）', () => {
    expect(isHostToChildMessage({ type: 'init', payload: {} })).toBe(false);
    expect(isHostToChildMessage({ type: 'init', protocol: '3', payload: {} })).toBe(false);
    expect(isHostToChildMessage({ type: 'init', protocol: 3.5, payload: {} })).toBe(false);
    expect(isHostToChildMessage({ type: 'init', protocol: 3, payload: {} })).toBe(true);
  });

  it('request-close 是合法子 → 父消息，且不带载荷', () => {
    expect(isChildToHostMessage({ type: 'request-close' })).toBe(true);
    expect(isChildToHostMessage(REQUEST_CLOSE_FIXTURE)).toBe(true);
    // 未知类型仍然拒绝：守卫是白名单，不是"有 type 就放行"
    expect(isChildToHostMessage({ type: 'close' })).toBe(false);
  });

  it('旧版本样本结构合法 —— 版本语义由子应用判定，不归信封守卫', () => {
    // 守卫只管"形状像不像 init"；"版本对不对"是 `initBridge` 的职责。
    // 两层分开，才能让老宿主的消息走到"回 error 提示升级"而不是被静默丢弃。
    expect(isHostToChildMessage(HOST_TO_CHILD_STALE_INIT)).toBe(true);
    expect(HOST_TO_CHILD_STALE_INIT.protocol).toBe(1);
  });

  it('畸形消息一律拒绝，避免把 init 当成 photos-update', () => {
    expect(isHostToChildMessage(null)).toBe(false);
    expect(isHostToChildMessage({ type: 'init' })).toBe(false);
    expect(isHostToChildMessage({ type: 'photos-update', photos: {} })).toBe(false);
    expect(isChildToHostMessage({ type: 'ready' })).toBe(true);
    expect(isChildToHostMessage({ type: 'error' })).toBe(false);
    expect(isChildToHostMessage({ type: 'download', filename: 'x' })).toBe(false);
    expect(isChildToHostMessage({ type: 'unknown' })).toBe(false);
  });
});

describe('照片解析', () => {
  it('合法照片原样保留（含可选字段）', () => {
    const [photo] = parseBridgePhotos(
      [
        {
          id: 'p1',
          bytes: new Uint8Array([1, 2, 3]).buffer,
          name: 'a.jpg',
          thumbnailDataUrl: 'data:image/jpeg;base64,AA==',
          takenAt: '2026-10-01T00:00:00Z',
          lat: 34.5,
          lng: 112.4,
        },
      ],
      FALLBACK,
    );
    expect(photo).toBeDefined();
    expect(photo.id).toBe('p1');
    expect(photo.takenAt).toBe('2026-10-01T00:00:00Z');
    expect(photo.lat).toBe(34.5);
  });

  it('bytes 不是 ArrayBuffer / 视图 → 丢弃整张', () => {
    expect(parseBridgePhotos([{ bytes: 'not-bytes' }], FALLBACK)).toEqual([]);
    expect(parseBridgePhotos([{ bytes: { buffer: new ArrayBuffer(2) } }], FALLBACK)).toEqual([]);
  });

  it('缺 id / name 补默认值；缩略图不是 data URL 用兜底', () => {
    const [photo] = parseBridgePhotos(
      [{ bytes: new ArrayBuffer(2), thumbnailDataUrl: 'https://example.com/x.jpg' }],
      FALLBACK,
    );
    expect(photo.id).toBe('p_bridge0');
    expect(photo.name).toBe('照片1');
    expect(photo.thumbnailDataUrl).toBe(FALLBACK);
  });

  it('非有限 lat/lng 不写入（不能把 NaN 带进地图）', () => {
    const [photo] = parseBridgePhotos(
      [{ bytes: new ArrayBuffer(2), lat: Number.NaN, lng: Number.POSITIVE_INFINITY }],
      FALLBACK,
    );
    expect(photo.lat).toBeUndefined();
    expect(photo.lng).toBeUndefined();
  });

  it('视图按 byteOffset 切片，不能把整段底层内存当成照片', () => {
    const buffer = new Uint8Array([1, 2, 3, 4]).buffer;
    const view = new Uint8Array(buffer, 1, 2);
    const sliced = toBridgeArrayBuffer(view);
    expect(sliced).not.toBeNull();
    expect([...new Uint8Array(sliced!)]).toEqual([2, 3]);
  });

  it('顶层不是数组时返回空数组，不抛错', () => {
    expect(parseBridgePhotos(undefined, FALLBACK)).toEqual([]);
    expect(parseBridgePhotos({}, FALLBACK)).toEqual([]);
  });
});

describe('模块清单', () => {
  it('id 唯一、protocol 与常量一致', () => {
    expect(new Set(MODULE_IDS).size).toBe(MODULE_IDS.length);
    for (const manifest of MODULE_MANIFESTS) {
      expect(manifest.protocol).toBe(PROTOCOL_VERSION);
      expect(manifest.offline).toBe(true);
    }
  });

  it('两个入口都以 / 开头；独立版零网络、嵌入版只放地图', () => {
    for (const manifest of MODULE_MANIFESTS) {
      expect(manifest.entries.standalone.path.startsWith('/')).toBe(true);
      expect(manifest.entries.embed.path.startsWith('/')).toBe(true);
      expect(manifest.entries.standalone.network).toBe('none');
      expect(manifest.entries.embed.network).toBe('map-only');
    }
  });

  it('moduleById 能取到已知 id，未知 id 返回 undefined', () => {
    expect(moduleById('track')?.title).toBe('轨迹演示');
    expect(moduleById('share')?.title).toBe('分享旅程');
    expect(moduleById('nope' as never)).toBeUndefined();
  });
});

describe('外发泄漏兜底', () => {
  it('字段名命中即判泄漏', () => {
    expect(containsSecretPayload({ type: 'error', privHex: 'x' }, [])).toBe(true);
    expect(containsSecretPayload({ seed: 'x' }, [])).toBe(true);
  });

  it('已知种子值命中即判泄漏（大小写不敏感）', () => {
    const secret = 'DEADBEEF'.repeat(8);
    expect(containsSecretPayload({ note: secret.toLowerCase() }, [secret])).toBe(true);
  });

  it('正常消息与循环引用', () => {
    expect(containsSecretPayload({ type: 'ready' }, [])).toBe(false);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(containsSecretPayload(circular, [])).toBe(true);
  });
});
