/** 单文件演示网页（阶段 22 重构版 6.0 §10.1）。 */

import { describe, expect, it } from 'vitest';

import {
  buildHtmlShare,
  escapeHtml,
  safeFileName,
  HTML_SHARE_MAX_BYTES,
  type HtmlShareInput,
} from './htmlShare';
import { createEmptyDraft } from '../core/editorModel';
import { CAPSULE_METRICS } from './capsule';

const CARD = { title: '赛里木湖', subtitle: '共 2 张照片', detail: '44.6000, 81.0000', ariaLabel: 'x' };

function input(over: Partial<HtmlShareInput> = {}): HtmlShareInput {
  return {
    draft: { ...createEmptyDraft('赛里木湖 <b>环线</b>') },
    points: [
      {
        id: 'p1', kind: 'place', name: '赛里木湖', lat: 44.6, lng: 81.0,
        thumb: 'data:image/jpeg;base64,AAA', multi: true, arcPosition: 0, card: CARD,
      },
      {
        id: 'virtual:v1', kind: 'virtual', virtualType: 'home', name: '家', note: '回到出发点',
        lat: 44.4, lng: 81.1, thumb: '', multi: false, arcPosition: 1000,
        card: { title: '家', subtitle: '回到出发点', detail: '44.4000, 81.1000', ariaLabel: 'y' },
      },
    ],
    routes: [
      {
        from: 'p1', to: 'virtual:v1', mode: 'drive', color: '#7dd3fc', dash: [],
        distance: 23000, startMeters: 0, endMeters: 1000,
        card: { title: '自驾', subtitle: '赛里木湖 → 家', detail: '直线 23 km', ariaLabel: 'z' },
      },
    ],
    track: [
      { lat: 44.6, lng: 81.0, meters: 0 },
      { lat: 44.5, lng: 81.05, meters: 500 },
      { lat: 44.4, lng: 81.1, meters: 1000 },
    ],
    totalMeters: 1000,
    durationMs: 12000,
    outline: [{ points: [[80, 44], [82, 44], [82, 45], [80, 45], [80, 44]] }],
    ...over,
  };
}

function payloadOf(html: string): Record<string, unknown> {
  const match = html.match(/const DATA = (\{[\s\S]*?\});\n/);
  expect(match).not.toBeNull();
  return JSON.parse(match![1].replace(/\\u003c/g, '<'));
}

describe('payload（v2）', () => {
  it('版本、默认相机、可用相机', () => {
    const data = payloadOf(buildHtmlShare(input()).html) as {
      version: number; defaultCamera: string; availableCameras: string[];
    };
    expect(data.version).toBe(2);
    expect(data.defaultCamera).toBe('panorama');
    expect(data.availableCameras).toEqual(['panorama', 'follow']);
  });

  it('点位顺序 = 输入顺序，虚拟点保持原位', () => {
    const data = payloadOf(buildHtmlShare(input()).html) as { points: { id: string }[] };
    expect(data.points.map((p) => p.id)).toEqual(['p1', 'virtual:v1']);
  });

  it('轨迹采样完整且 meters 单调，首 0 末 total', () => {
    const data = payloadOf(buildHtmlShare(input()).html) as {
      track: { meters: number }[]; totalMeters: number;
    };
    expect(data.track).toHaveLength(3);
    expect(data.track[0].meters).toBe(0);
    expect(data.track[data.track.length - 1].meters).toBe(data.totalMeters);
    for (let i = 1; i < data.track.length; i += 1) {
      expect(data.track[i].meters).toBeGreaterThanOrEqual(data.track[i - 1].meters);
    }
  });

  it('省界与胶囊尺寸都进 payload', () => {
    const data = payloadOf(buildHtmlShare(input()).html) as {
      outline: { points: number[][] }[]; metrics: typeof CAPSULE_METRICS;
    };
    expect(data.outline.length).toBeGreaterThan(0);
    expect(data.metrics.photo.w).toBe(CAPSULE_METRICS.photo.w);
    expect(data.metrics.virtual.w).toBe(CAPSULE_METRICS.virtual.w);
  });

  it('hover 文案逐字进 payload', () => {
    const data = payloadOf(buildHtmlShare(input()).html) as {
      points: { card: { subtitle?: string } }[]; routes: { card: { detail: string } }[];
    };
    expect(data.points[0].card.subtitle).toBe('共 2 张照片');
    expect(data.routes[0].card.detail).toBe('直线 23 km');
  });
});

describe('安全与确定性', () => {
  it('无外链、CSP 禁远程', () => {
    const { html } = buildHtmlShare(input());
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain('<link');
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain("default-src 'none'");
  });

  it('用户文本被转义', () => {
    const { html } = buildHtmlShare(input());
    expect(html).toContain('赛里木湖 &lt;b&gt;环线&lt;/b&gt;');
    expect(html).not.toContain('<b>环线</b>');
  });

  it('同输入逐字节一致，且不含 Date.now / Math.random', () => {
    const a = buildHtmlShare(input()).html;
    const b = buildHtmlShare(input()).html;
    expect(a).toBe(b);
    expect(a).not.toContain('Date.now');
    expect(a).not.toContain('Math.random');
  });

  it('超过 15MB 拒绝生成', () => {
    const huge = input({
      points: [
        {
          id: 'p1', kind: 'place', name: 'x', lat: 1, lng: 1,
          thumb: `data:image/jpeg;base64,${'A'.repeat(HTML_SHARE_MAX_BYTES)}`,
          multi: false, arcPosition: 0, card: CARD,
        },
      ],
    });
    expect(() => buildHtmlShare(huge)).toThrow(/15MB/);
  });

  it('转义五个字符 / 文件名安全化', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
    expect(safeFileName('a/b:c*?.html')).toBe('a b c  .html.html');
    expect(safeFileName('')).toBe('旅程演示.html');
  });
});
