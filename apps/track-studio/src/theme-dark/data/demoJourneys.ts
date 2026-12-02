/** 兼容壳：演示数据已移到 `src/core/demoSources.ts`（阶段 22）。
 *
 * 保留这个文件是为了不让"阶段 13 起就存在的 import 路径"一次性全改 ——
 * 真正的数据与逻辑只有一份，在 core 里。
 */

export {
  DEMO_JIANGNAN,
  DEMO_QINGGAN,
  DEMO_TRIPS,
  buildDemoJourneys,
  demoPhotosForExport,
  demoSummaries,
  demoToDraft,
} from '../../core/demoSources';
