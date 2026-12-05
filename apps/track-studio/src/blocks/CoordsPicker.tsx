/** 小窗选点（阶段 22 重构版 §7）。
 *
 * ## 它只做一件事
 *
 * 点一下 → 返回一个 **WGS84** 坐标。不浏览、不搜索、不接主流程状态。
 * 地图差异只允许存在于"这一层用哪个 provider"：嵌入入口高德、独立入口格网，
 * 由调用方传 `mapFactory` 决定；本组件对底图零知识。
 *
 * ## 为什么还留两个输入框
 *
 * 1. 没网 / 底图加载失败时，用户仍然能填坐标 —— 否则整个编辑器卡在"没地图"；
 * 2. 测试与读屏都需要一条**不依赖画布**的路径。
 *
 * 两者共用同一个提交入口，所以"点地图"和"手填"写下去的东西完全一样。
 */

import { useEffect, useRef, useState } from 'react';

import type { EditorMapController, MapFactory } from '../map/types';
import { isValidLatLng } from '../core/validate';
import { formatCoord } from './inspect';
import './coordsPicker.css';

export interface CoordsPickerProps {
  open: boolean;
  title: string;
  /** 当前坐标（打开时居中到这里）。 */
  initial?: { lat: number; lng: number } | null;
  mapFactory: MapFactory;
  onPick: (lat: number, lng: number) => void;
  onCancel: () => void;
  /** 小窗下方的解释（"点地图选位置"之类）。 */
  hint?: string;
}

/** 没有初始坐标时看全国（与主应用同一口径，各自声明互不依赖）。 */
const FALLBACK_CENTER = { lng: 104.195, lat: 35.861 };
const FALLBACK_ZOOM = 5;
/**
 * 有参考点时的缩放（阶段 22 重构版 2.0：12 → 6）。
 *
 * 12 级在省内是一整屏纯色（省界在视野之外），用户的原话是
 * "只有一格一格，没轮廓"。6 级能同时看到地市界与省界，滚轮/±按钮仍可放大到 18。
 */
const LOCATED_ZOOM = 6;

export function CoordsPicker({
  open,
  title,
  initial,
  mapFactory,
  onPick,
  onCancel,
  hint = '在地图上点一下，或者直接填经纬度。',
}: CoordsPickerProps): JSX.Element | null {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<EditorMapController | null>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const [manual, setManual] = useState('');
  /** 省界是否已加载（证据与调试用；UI 上不显示）。 */
  const [outlineReady, setOutlineReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setManual('');
    setError(null);
    const host = hostRef.current;
    if (!host) return;
    const center = initial && isValidLatLng(initial.lat, initial.lng) ? initial : FALLBACK_CENTER;
    const controller = mapFactory(host, {
      center: { lng: center.lng, lat: center.lat },
      zoom: initial ? LOCATED_ZOOM : FALLBACK_ZOOM,
      interactive: true,
      palette: 'dark',
      // 轮廓参照（阶段 22 重构版 2.0 修正）：**不再强制关掉省界**。
      // 上一版把小窗的 outline 关掉，用户看到的就是一块没有参照的方格，
      // 根本不知道自己点到的是哪儿。`public/geo/china-provinces.json` 在小应用里
      // 是**自带资产**，不是主应用专属；`gridMap` 在省界到达前先画经纬网，
      // 到达后自动重绘 —— 两种状态都有参照。
      outline: true,
      onOutlineChange: (ready: boolean) => setOutlineReady(ready),
    });
    controllerRef.current = controller;
    // 点一下 = 选点。左键仍然只做"选中"，但这里选中的产物就是坐标本身。
    controller.onClick((lng, lat) => {
      if (!isValidLatLng(lat, lng)) return;
      onPickRef.current(lat, lng);
    });
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
    // `initial` / `mapFactory` 只在"打开一次"时用；重开由 open 变化触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const submitManual = (): void => {
    const parts = manual.split(/[,，\s]+/).filter((part) => part.length > 0);
    const lat = Number(parts[0]);
    const lng = Number(parts[1]);
    if (parts.length < 2 || !isValidLatLng(lat, lng)) {
      setError('坐标要是两个数字：纬度, 经度（如 30.2500, 120.1500）');
      return;
    }
    setError(null);
    onPick(lat, lng);
  };

  return (
    <div className="coords-layer" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="coords-scrim" aria-label="关闭" onClick={onCancel} />
      <div className="coords-panel" data-testid="coords-picker">
        <header className="coords-head">
          <div>
            <p className="coords-title">{title}</p>
            <p className="coords-sub">{hint}</p>
          </div>
          <button type="button" className="fl-icon-btn" data-action="close-coords" aria-label="关闭" onClick={onCancel}>
            ×
          </button>
        </header>

        <div className="coords-map-box">
          <div
            className="coords-map"
            ref={hostRef}
            data-testid="coords-map"
            data-outline={outlineReady ? 'ready' : 'grid'}
          />
          {/* 缩放：用户"不知道自己在哪"时的第一反应是拉远看看。
              小窗原来只能双击/滚轮，移动端根本没有这两下。 */}
          <div className="coords-zoom" role="group" aria-label="缩放地图">
            <button
              type="button"
              className="coords-zoom-btn"
              data-action="coords-zoom-in"
              aria-label="放大地图"
              onClick={() => {
                const controller = controllerRef.current;
                if (!controller) return;
                controller.setZoom(Math.min(18, controller.getView().zoom + 1));
              }}
            >
              ＋
            </button>
            <button
              type="button"
              className="coords-zoom-btn"
              data-action="coords-zoom-out"
              aria-label="缩小地图"
              onClick={() => {
                const controller = controllerRef.current;
                if (!controller) return;
                controller.setZoom(Math.max(3, controller.getView().zoom - 1));
              }}
            >
              －
            </button>
          </div>
        </div>

        <div className="coords-manual">
          <label className="coords-label" htmlFor="coords-input">
            经纬度
            <input
              id="coords-input"
              className="fl-input"
              data-testid="coords-input"
              placeholder="30.2500, 120.1500"
              value={manual}
              onChange={(event) => setManual(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submitManual();
              }}
            />
          </label>
          <button type="button" className="btn btn-primary" data-action="apply-coords" onClick={submitManual}>
            用这个坐标
          </button>
        </div>

        {error ? (
          <p className="coords-error" role="alert" data-testid="coords-error">
            {error}
          </p>
        ) : null}

        <p className="coords-current">
          当前：
          <b>{initial ? formatCoord(initial.lat, initial.lng) : '还没有坐标'}</b>
        </p>

        <button type="button" className="btn btn-ghost" data-action="cancel-coords" onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}
