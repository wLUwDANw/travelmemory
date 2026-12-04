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
const FALLBACK_ZOOM = 4;
const LOCATED_ZOOM = 12;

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
      // 省界数据在小应用里没有（那是主应用的资产）。开着 outline 时
      // `gridMap` 会去画省界、画不出来就只剩底色 —— 用户看到一块空白。
      // 小窗要的是"有参照物能点"，所以强制关掉省界，走经纬格网。
      outline: false,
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

        <div className="coords-map" ref={hostRef} data-testid="coords-map" />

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
