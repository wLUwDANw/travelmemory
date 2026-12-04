/** 校验规则（阶段 22 重构版 §6）——**预览 / 生成前统一执行**。
 *
 * ## 为什么不在编辑时实时弹错
 *
 * 积木式编辑的核心承诺是"随便插缝"。如果每插一块就红一片，用户会在半路上
 * 被拦下来 —— 而他本来正打算下一步补上轨迹。所以编辑期允许非法中间态，
 * 只在**出口**（预览效果图、预览演示、生成视频）统一校验。
 *
 * ## 为什么规则作用在"积木列表"而不是草稿
 *
 * `compileBlocks` 是公开 API，外部可以构造任意块序列（比如两条轨迹挨着）。
 * 同样的规则必须在那种输入上也能给出人话，而不是等编译时静默丢块。
 * `validateDraft` 只是 `projectBlocks` + `validateBlocks` 的糖。
 */

import type { EditableJourney } from '../core/editorModel';
import {
  blockCoordinate,
  isPointBlock,
  isVirtualStop,
  projectBlocks,
  type Block,
} from './model';

export type IssueCode =
  | 'invalid-edge'
  | 'missing-transport'
  | 'missing-place'
  | 'unplaced'
  | 'virtual-has-photo'
  | 'empty-place';

export interface ValidationIssue {
  code: IssueCode;
  severity: 'error' | 'warning';
  /** 出问题的块 id（点用户能定位到它）。 */
  blockId: string;
  /** 第几块（0 基，便于"第 3 块"这种说法）。 */
  blockIndex: number;
  message: string;
  /** 允许的一键修复动作（有就渲染成按钮）。 */
  fix?: 'add-place' | 'add-transport' | 'pick-coordinate' | 'remove-photos' | 'add-photos';
}

/** 一条轨迹的"缺省"判断：`null` 才是缺，`undefined` 视为自驾。 */
function isMissingMode(block: Block): boolean {
  return block.kind === 'route' && block.mode === null;
}

/**
 * 校验积木序列。
 *
 * 顺序即优先级：结构问题（首尾、交替）先报，再看每块自己的完整性。
 * 同一条轨迹可能既"缺交通方式"又"紧挨轨迹"，两条都报 —— 用户看到的
 * 问题清单要能解释清楚他到底差什么。
 */
export function validateBlocks(blocks: readonly Block[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  const push = (
    code: IssueCode,
    block: Block,
    index: number,
    message: string,
    extra: { severity?: 'error' | 'warning'; fix?: ValidationIssue['fix'] } = {},
  ): void => {
    issues.push({
      code,
      severity: extra.severity ?? 'error',
      blockId: block.id,
      blockIndex: index,
      message,
      ...(extra.fix ? { fix: extra.fix } : {}),
    });
  };

  if (blocks.length === 0) return issues;

  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  if (!isPointBlock(first)) {
    push('invalid-edge', first, 0, '开头必须是一个地点积木，现在是一段轨迹。', { fix: 'add-place' });
  }
  if (!isPointBlock(last)) {
    push('invalid-edge', last, blocks.length - 1, '结尾必须是一个地点积木，现在是一段轨迹。', {
      fix: 'add-place',
    });
  }

  blocks.forEach((block, index) => {
    if (block.kind === 'route') {
      if (isMissingMode(block)) {
        push('missing-transport', block, index, '这一段还没选交通方式（显示为"待补轨迹"）。', {
          fix: 'add-transport',
        });
      }
      const next = blocks[index + 1];
      if (next && next.kind === 'route') {
        push('missing-place', block, index, '两段轨迹挨在一起，中间缺一个地点积木。', {
          fix: 'add-place',
        });
      }
      return;
    }

    const stop = block.stop;
    if (blockCoordinate(stop) === null) {
      push(
        'unplaced',
        block,
        index,
        isVirtualStop(stop) ? '这个虚拟点还没有位置。' : '这个地点还没有坐标。',
        { fix: 'pick-coordinate' },
      );
    }
    if (isVirtualStop(stop)) {
      if (stop.photos.length > 0) {
        push('virtual-has-photo', block, index, '虚拟点不能挂照片，请把照片移到地点积木。', {
          fix: 'remove-photos',
        });
      }
      return;
    }
    if (stop.photos.length === 0) {
      push('empty-place', block, index, '这个地点还没有照片（可以先继续，也可以删掉它）。', {
        severity: 'warning',
        fix: 'add-photos',
      });
    }

    // 地点紧挨地点：它们之间缺一段轨迹
    const next = blocks[index + 1];
    if (next && isPointBlock(next)) {
      push('missing-transport', block, index, '两个地点之间缺一段轨迹。', {
        fix: 'add-transport',
      });
    }
  });

  return issues;
}

/** 草稿级校验（= 投影 + 上面的规则）。 */
export function validateDraft(draft: EditableJourney): ValidationIssue[] {
  return validateBlocks(projectBlocks(draft));
}

/** 有阻断级问题就不能预览 / 生成。 */
export function hasBlockingIssues(issues: readonly ValidationIssue[]): boolean {
  return issues.some((issue) => issue.severity === 'error');
}

/** 给问题清单用的一行摘要（"3 个问题要修"）。 */
export function summarizeIssues(issues: readonly ValidationIssue[]): string {
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.length - errors;
  if (errors === 0 && warnings === 0) return '没有发现问题';
  if (errors === 0) return `${warnings} 条提醒`;
  return warnings > 0 ? `${errors} 个问题要修 · ${warnings} 条提醒` : `${errors} 个问题要修`;
}
