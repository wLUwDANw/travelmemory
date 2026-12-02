/** 契约的 golden 样本：宿主与模块两侧跑**同一组**消息。
 *
 * 这些不是"示例文档"，而是测试输入。任何一侧的解析/序列化逻辑改动，
 * 都必须让这组样本继续通过；要改样本本身，先改 `protocol.ts` 的契约。
 */

import type { BridgePhoto } from './photos';
import {
  PROTOCOL_VERSION,
  type BridgeTripSummary,
  type ChildToHostMessage,
  type HostToChildMessage,
} from './protocol';

const bytes = (): ArrayBuffer => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;

/** 一张最小合法照片。字段与 `photo-source` 的 `SystemPhoto` 结构一致。 */
export const PHOTO_FIXTURE: BridgePhoto = {
  id: 'p_fixture_1',
  bytes: bytes(),
  name: '龙门石窟.jpg',
  thumbnailDataUrl: 'data:image/jpeg;base64,/9j/2Q==',
  takenAt: '2026-10-01T02:00:00Z',
  lat: 34.5636,
  lng: 112.4699,
};

/** 一张**演示**照片：程序化生成，没有原图，也不该进用户照片库。 */
export const DEMO_PHOTO_FIXTURE: BridgePhoto = {
  id: 'demo_jiangnan_0_0',
  bytes: bytes(),
  name: '上海外滩.jpg',
  thumbnailDataUrl: 'data:image/jpeg;base64,/9j/2Q==',
  takenAt: '2026-10-02T08:00:00Z',
  lat: 31.24,
  lng: 121.49,
  sourceKind: 'demo',
  hiddenInLibrary: true,
};

/** 行程摘要样本（阶段 22.1）。 */
export const TRIP_SUMMARY_FIXTURE: BridgeTripSummary = {
  id: 't_fixture_1',
  title: '洛阳两日',
  photoCount: 12,
  coverDateStart: '2026-10-01',
  coverDateEnd: '2026-10-02',
  mappedPhotoCount: 9,
};

/** 身份样本。**不是真种子**：只是一串长度合规的十六进制，用来验证字段搬运。 */
export const IDENTITY_FIXTURE = {
  ed25519Priv: 'a'.repeat(64),
  ed25519Pub: 'b'.repeat(64),
} as const;

export const HOST_TO_CHILD_FIXTURES: readonly HostToChildMessage[] = [
  {
    type: 'init',
    protocol: PROTOCOL_VERSION,
    payload: {
      identity: { ...IDENTITY_FIXTURE },
      photos: [PHOTO_FIXTURE],
      trips: [TRIP_SUMMARY_FIXTURE],
      activeTripId: TRIP_SUMMARY_FIXTURE.id,
    },
  },
  {
    type: 'photos-update',
    photos: [PHOTO_FIXTURE],
  },
  {
    type: 'trip-photos',
    tripId: TRIP_SUMMARY_FIXTURE.id,
    photos: [PHOTO_FIXTURE],
  },
];

/**
 * **旧版本**宿主发来的 `init`（`protocol: 1`）。
 *
 * 结构完全合法（守卫会放行），但语义过期：子应用必须在 `initBridge` 里
 * 比对版本并拒绝注入 —— 这条样本用来钉住那个分支。
 */
export const HOST_TO_CHILD_STALE_INIT = {
  type: 'init',
  protocol: 1,
  payload: {
    identity: { ...IDENTITY_FIXTURE },
    photos: [PHOTO_FIXTURE],
    trips: [],
  },
} as const;

/**
 * 子 → 父的「请关掉我」（阶段 20）。结构只有一个 `type`，没有载荷 ——
 * 关掉哪一层由宿主决定，子应用不该指定。
 */
export const REQUEST_CLOSE_FIXTURE = { type: 'request-close' } as const;

export const CHILD_TO_HOST_FIXTURES: readonly ChildToHostMessage[] = [
  { type: 'ready' },
  { type: 'request-close' },
  { type: 'request-trip', tripId: TRIP_SUMMARY_FIXTURE.id },
  { type: 'photo-location', photoId: 'p_fixture_1', lat: 34.56, lng: 112.46, source: 'user' },
  { type: 'error', message: '握手超时' },
  { type: 'import-to-main', journey: { version: 'journey-2026.1', days: [] } },
  {
    type: 'download',
    blob: new Blob(['fixture'], { type: 'application/octet-stream' }),
    filename: 'fixture.trailshare',
  },
];
