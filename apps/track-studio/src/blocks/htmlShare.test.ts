/** 单文件演示网页（阶段 22 重构版 5.0 §4.5）。 */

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

function input(over: Partial<HtmlShareInput> = {}): HtmlShareInput {
  return {
    draft: { ...createEmptyDraft('赛里木湖 <b>环线</b>') },
    photos: [
      {
        id: 'p1',
        thumb: 'data:image/jpeg;base64,AAA',
        kind: 'place',
        lat: 44.6,
        lng: 81.0,
        card: { title: '赛里木湖', subtitle: '共 2 张照片', detail: '44.6000, 81.0000', ariaLabel: 'x' },
      },
      {
        id: 'virtual:v1',
        thumb: '',
        kind: 'virtual',
        virtualType: 'home',
        lat: 44.4,
        lng: 81.1,
        card: { title: '家', subtitle: '回到出发点', detail: '44.4000, 81.1000', ariaLabel: 'y' },
      },
    ],
    routes: [
      {
        fromId: 'p1',
        toId: 'virtual:v1',
        mode: 'drive',
        card: { title: '自驾', subtitle: '赛里木湖 → 家', detail: '直线 23 km', ariaLabel: 'z' },
      },
    ],
    ...over,
  };
}

describe('buildHtmlShare', () => {
  it('产出单个 HTML，无外链（无 http/cdn/字体/脚本引用）', () => {
    const { html } = buildHtmlShare(input());
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain('cdn');
    expect(html).not.toContain('<link');
    expect(html).not.toContain('src="http');
  });

  it('用户文本被转义，不出现可执行标签', () => {
    const { html } = buildHtmlShare(input());
    expect(html).toContain('赛里木湖 &lt;b&gt;环线&lt;/b&gt;');
    expect(html).not.toContain('<b>环线</b>');
  });

  it('payload 顺序与输入一致，虚拟点保持原位', () => {
    const { html } = buildHtmlShare(input());
    const match = html.match(/const DATA = (\{[\s\S]*?\});\n/);
    expect(match).not.toBeNull();
    const data = JSON.parse(match![1].replace(/\\u003c/g, '<'));
    expect(data.points.map((p: { id: string }) => p.id)).toEqual(['p1', 'virtual:v1']);
    expect(data.points[1].kind).toBe('virtual');
  });

  it('胶囊尺寸来自共享常量（不是另写一套）', () => {
    const { html } = buildHtmlShare(input());
    expect(html).toContain(`"photo":{"w":${CAPSULE_METRICS.photo.w}`);
    expect(html).toContain(`"virtual":{"w":${CAPSULE_METRICS.virtual.w}`);
  });

  it('hover 文案与输入卡片逐字一致', () => {
    const { html } = buildHtmlShare(input());
    expect(html).toContain('赛里木湖');
    expect(html).toContain('共 2 张照片');
    expect(html).toContain('直线 23 km');
  });

  it('体积超上限直接拒绝（不生成半个文件）', () => {
    const huge = input({
      photos: [
        {
          id: 'p1',
          thumb: `data:image/jpeg;base64,${'A'.repeat(HTML_SHARE_MAX_BYTES)}`,
          kind: 'place',
          lat: 1,
          lng: 1,
          card: { title: 'x', ariaLabel: 'x' },
        },
      ],
    });
    expect(() => buildHtmlShare(huge)).toThrow(/15MB/);
  });

  it('文件名安全化：去掉路径分隔符与控制字符', () => {
    expect(safeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('a b c d e f g h i j.html');
    expect(safeFileName('')).toBe('旅程演示.html');
  });

  it('转义覆盖五个字符', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });

  it('不含 Date.now / Math.random（同一输入逐字节相同）', () => {
    const a = buildHtmlShare(input()).html;
    const b = buildHtmlShare(input()).html;
    expect(a).toBe(b);
    expect(a).not.toContain('Date.now');
    expect(a).not.toContain('Math.random');
  });
});
