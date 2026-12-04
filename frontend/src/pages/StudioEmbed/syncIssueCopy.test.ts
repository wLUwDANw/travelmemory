/** 坐标同步失败的文案（阶段 22.3）。
 *
 * 这一份断言的是**文字本身**：用户报的就是文案误导（"坐标补标失败：照片不存在"），
 * 所以测试直接钉住"哪句话必须出现、哪句话必须不再出现"。
 */

import { describe, expect, it } from 'vitest';

import { syncIssueCopy } from './syncIssueCopy';

describe('syncIssueCopy', () => {
  it('后端未连接：先说草稿已保存，再给重试', () => {
    const copy = syncIssueCopy('backend-down');
    expect(copy.title).toContain('草稿坐标已保存');
    expect(copy.title).toContain('后端未连接');
    expect(copy.canRetry).toBe(true);
    // 这条原因跟"小应用没启动"无关，不该让用户去重启服务
    expect(copy.body).not.toContain('端口');
  });

  it('照片找不到：只能关掉面板重开，不提供"重试"', () => {
    const copy = syncIssueCopy('photo-not-found');
    expect(copy.title).toContain('草稿坐标已保存');
    expect(copy.body).toContain('关闭面板后重新打开');
    expect(copy.canRetry).toBe(false);
    expect(copy.canReopen).toBe(true);
  });

  it('其它接口错误：把后端那句话带出来，仍然说明草稿已保存', () => {
    const copy = syncIssueCopy('api-error', '坐标不合法：纬度需在 -90~90');
    expect(copy.title).toContain('草稿坐标已保存');
    expect(copy.body).toContain('坐标不合法');
    expect(copy.canRetry).toBe(true);
  });

  it('三种原因都不再出现旧的误导句', () => {
    for (const reason of ['backend-down', 'photo-not-found', 'api-error'] as const) {
      const copy = syncIssueCopy(reason);
      const text = `${copy.title}${copy.body}`;
      expect(text).not.toContain('坐标补标失败');
      expect(text).not.toContain('保存照片坐标失败');
      expect(text).not.toContain('尚未启用照片导入能力');
    }
  });
});
