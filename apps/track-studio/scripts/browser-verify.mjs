#!/usr/bin/env node
/**
 * 无依赖 CDP 真浏览器验证脚本（QA 用，不进实现、不进现有测试）。
 *
 * 依赖只有 Node 22 自带的全局 `WebSocket` / `fetch`。连到
 * `--remote-debugging-port=<port>` 的 Chrome/Edge，用 CDP 完成三项验证：
 *
 *   --task=webm     在页面里 import('/src/core/videoRecorder.ts') 真录一段 canvas → WebM
 *   --task=offline  等 SW 接管 → 断网 → reload → 看应用壳是否仍在
 *   --task=network  Network.enable 后导航，收集全部请求，算 external / violations
 *   --task=png      页面内 import imageExport，用固定草稿画一张 PNG 存进 docs/stages/evidence/
 *   --task=canvas-drag  通过 DEV 钩子注入草稿，用 CDP 拖一个站点，验坐标/撤销/列表同步
 *   --task=png-thumbs   带缩略图 + 省界的 PNG（P18-2），写到 evidence/
 *   --task=harness      点 embed-harness 的「发送 init」，验新协议能注入身份（P17-1）
 *
 * 用法：
 *   node browser-verify.mjs --task=webm    --url=http://localhost:5174/
 *   node browser-verify.mjs --task=offline --url=http://localhost:5175/
 *   node browser-verify.mjs --task=network --url=http://localhost:5174/ --clickDemo
 *   （可选 --port=9222，--clickDemo 仅 track-studio 用）
 *
 * 输出：单行 JSON（stdout）。任何诊断信息走 stderr。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.port || 9222);
const BROWSER = `http://127.0.0.1:${PORT}`;
const TASK = args.task || 'network';
const URL_ARG = args.url;
const CLICK_DEMO = Boolean(args.clickDemo);
const PAGE_TIMEOUT = Number(args.timeout || 20000);

if (!URL_ARG) {
  fail('缺少 --url=');
}
const BASE = args.base || new URL(URL_ARG).origin;

/* ─────────────────────────── CDP client ─────────────────────────── */

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Set();
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(new Error(`ws error: ${e?.message || 'unknown'}`));
      this.ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
        } catch {
          return;
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(JSON.stringify(msg.error)));
          else res(msg.result);
          return;
        }
        for (const fn of this.listeners) fn(msg);
      };
      this.ws.onclose = () => {
        for (const { reject: rej } of this.pending.values()) rej(new Error('ws closed'));
        this.pending.clear();
      };
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  waitFor(method, timeout = PAGE_TIMEOUT) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(handler);
        reject(new Error(`timeout waiting ${method}`));
      }, timeout);
      const handler = (msg) => {
        if (msg.method === method) {
          clearTimeout(timer);
          this.listeners.delete(handler);
          resolve(msg.params);
        }
      };
      this.listeners.add(handler);
    });
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
  }
}

/* ─────────────────────── target 管理 ─────────────────────── */

async function newPageTarget(initialUrl = 'about:blank') {
  // 新版本 Chrome/Edge：PUT /json/new?<url> 建新标签
  try {
    const res = await fetch(`${BROWSER}/json/new?${encodeURIComponent(initialUrl)}`, { method: 'PUT' });
    if (res.ok) {
      const t = await res.json();
      if (t.webSocketDebuggerUrl) return t;
    }
  } catch {
    /* 落到 fallback */
  }
  // fallback：用 /json/list 里已有的 page target，稍后 Page.navigate 过去
  const list = await (await fetch(`${BROWSER}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error('找不到可用的 page target');
  return page;
}

async function closeTarget(id) {
  if (!id) return;
  try {
    await fetch(`${BROWSER}/json/close/${id}`);
  } catch {
    /* ignore */
  }
}

async function connectPage(initialUrl) {
  const target = await newPageTarget(initialUrl);
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return { cdp, targetId: target.id };
}

async function evalJs(cdp, expression, { awaitPromise = true } = {}) {
  const res = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise,
    returnByValue: true,
    userGesture: true,
  });
  if (res.exceptionDetails) {
    throw new Error(
      `evaluate 抛错: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`,
    );
  }
  return res.result?.value;
}

async function navigateAndWait(cdp, url) {
  const loaded = cdp.waitFor('Page.loadEventFired', PAGE_TIMEOUT);
  await cdp.send('Page.navigate', { url });
  await loaded;
}

/* ─────────────────────────── 任务 ─────────────────────────── */

async function taskWebm() {
  const { cdp, targetId } = await connectPage(URL_ARG);
  try {
    await navigateAndWait(cdp, URL_ARG);
    // 等 React 首屏挂载（dev 下 Vite 会现编译，给点时间）
    await new Promise((r) => setTimeout(r, 1200));

    const expression = `(async () => {
      const m = await import('/src/core/videoRecorder.ts');
      const meta = {
        canRecord: m.canRecord(),
        hasMediaRecorder: ('MediaRecorder' in window),
        vp9: ('MediaRecorder' in window) ? MediaRecorder.isTypeSupported('video/webm;codecs=vp9') : false,
        vp8: ('MediaRecorder' in window) ? MediaRecorder.isTypeSupported('video/webm;codecs=vp8') : false,
        hasCaptureStream: typeof HTMLCanvasElement !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function',
        ua: navigator.userAgent
      };
      if (!m.canRecord()) return { blob: null, meta, reason: 'canRecord() === false' };
      const c = document.createElement('canvas');
      c.width = 320; c.height = 180;
      document.body.appendChild(c);
      const ctx = c.getContext('2d');
      const blob = await m.recordCanvas(c, 800, {
        play: async () => {
          const t0 = performance.now();
          await new Promise((res) => {
            const tick = () => {
              ctx.fillStyle = 'hsl(' + ((performance.now() / 5) % 360) + ' 80% 50%)';
              ctx.fillRect(0, 0, 320, 180);
              if (performance.now() - t0 > 800) res();
              else requestAnimationFrame(tick);
            };
            tick();
          });
        }
      });
      c.remove();
      let dataUrl = '';
      if (blob) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
        dataUrl = 'data:' + (blob.type || 'video/webm') + ';base64,' + btoa(bin);
      }
      return { blob: blob ? { size: blob.size, type: blob.type } : null, meta, dataUrl };
    })()`;

    const out = await evalJs(cdp, expression);
    const pass = Boolean(out?.blob && out.blob.size > 2000 && /webm/i.test(out.blob.type || ''));
    let videoPath = null;
    if (out?.dataUrl) {
      // MIME 可能带参数（`video/webm;codecs=vp9`），所以不能只匹配到第一个分号
      const base64 = out.dataUrl.replace(/^data:[^,]*;base64,/, '');
      videoPath = writeEvidence('stage18-video.webm', Buffer.from(base64, 'base64'));
    }
    const { dataUrl: _omit, ...rest } = out ?? {};
    return { task: 'webm', pass, videoPath, ...rest };
  } finally {
    cdp.close();
    await closeTarget(targetId);
  }
}

async function taskOffline() {
  const { cdp, targetId } = await connectPage(URL_ARG);
  try {
    await cdp.send('Network.enable');
    await navigateAndWait(cdp, URL_ARG);
    await new Promise((r) => setTimeout(r, 800));

    // 等 SW ready + 接管
    const swState = await evalJs(
      cdp,
      `(async () => {
        let ready = false, controller = false, scope = '', error = '', timedOut = false;
        try {
          // serviceWorker.ready **不会 reject**：注册失败时它永远 pending。
          // 不加上限的话整个任务会挂死（实测 300s 被外部杀掉），比一条红的还糟。
          const reg = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise((resolve) => setTimeout(() => { timedOut = true; resolve(null); }, 8000)),
          ]);
          if (reg) {
            scope = reg.scope;
            await new Promise((r) => setTimeout(r, 400));
            controller = !!navigator.serviceWorker.controller;
            ready = true;
          }
        } catch (e) { error = String(e && e.message || e); }
        let cacheKeys = [];
        try { cacheKeys = await caches.keys(); } catch (e) { cacheKeys = ['<err:' + e + '>']; }
        let regs = 0;
        try { regs = (await navigator.serviceWorker.getRegistrations()).length; } catch (e) { regs = -1; }
        return { ready, controller, scope, error, cacheKeys, regs, timedOut };
      })()`,
    );

    // 断网
    await cdp.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    });

    // 离线重载（最多 2 次，第一次可能因 SW 尚未控制而失败）
    let dom = null;
    let reloadError = '';
    for (let attempt = 0; attempt < 2 && dom === null; attempt += 1) {
      try {
        const loaded = cdp.waitFor('Page.loadEventFired', PAGE_TIMEOUT);
        await cdp.send('Page.reload', { ignoreCache: false });
        await loaded;
        await new Promise((r) => setTimeout(r, 600));
        dom = await evalJs(
          cdp,
          `(() => {
            const el = document.querySelector('#root');
            const text = (el && el.innerText) || '';
            return { len: text.length, hasKeyword: text.includes('从系统相册导入'), head: text.slice(0, 60) };
          })()`,
          { awaitPromise: false },
        );
      } catch (e) {
        reloadError = String(e && e.message || e);
      }
    }

    // 恢复联网
    await cdp
      .send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      })
      .catch(() => {});

    const pass = Boolean(dom && dom.len > 100 && dom.hasKeyword);
    return { task: 'offline', pass, swState, offlineDom: dom, reloadError };
  } finally {
    cdp.close();
    await closeTarget(targetId);
  }
}

async function taskNetwork() {
  // 新开一个干净 target（about:blank）→ Network.enable → 再导航
  const { cdp, targetId } = await connectPage('about:blank');
  try {
    const requests = [];
    cdp.on((msg) => {
      if (msg.method === 'Network.requestWillBeSent') {
        const req = msg.params.request;
        requests.push({ url: req.url, type: msg.params.type, method: req.method });
      }
    });

    await cdp.send('Network.enable');
    await navigateAndWait(cdp, URL_ARG);
    // load 后 2 秒
    await new Promise((r) => setTimeout(r, 2000));

    let clicked = false;
    if (CLICK_DEMO) {
      try {
        clicked = await evalJs(
          cdp,
          `(() => {
            const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('演示路线'));
            if (btn) { btn.click(); return true; }
            return false;
          })()`,
          { awaitPromise: false },
        );
      } catch {
        clicked = false;
      }
      await new Promise((r) => setTimeout(r, 3000));
    }

    const urls = [...new Set(requests.map((r) => r.url))];
    // 只有 http(s) 才是"网络请求"；data: / blob: 是内联资源（如 1×1 兜底缩略图），不是请求。
    const isHttp = (u) => /^https?:\/\//i.test(u);
    const externalHttp = urls.filter((u) => isHttp(u) && !u.startsWith(BASE));
    const nonHttp = urls.filter((u) => !isHttp(u));
    const violations = externalHttp.filter((u) => !/amap\.com/i.test(u));
    const pass = BASE.includes('5175')
      ? externalHttp.length === 0 // trailshare：连高德都不碰
      : violations.length === 0; // track-studio：允许 amap

    return {
      task: 'network',
      pass,
      base: BASE,
      clickedDemo: clicked,
      counts: {
        total: urls.length,
        externalHttp: externalHttp.length,
        nonHttp: nonHttp.length,
        violations: violations.length,
      },
      all: urls,
      externalHttp,
      nonHttp,
      violations,
    };
  } finally {
    cdp.close();
    await closeTarget(targetId);
  }
}

/* ─────────────────────── 证据落盘 ─────────────────────── */

/** `docs/stages/evidence/`（相对本脚本：scripts → track-studio → apps → 仓库根）。 */
const EVIDENCE_DIR = new URL('../../../docs/stages/evidence/', import.meta.url);

function writeEvidence(name, data) {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const target = new URL(name, EVIDENCE_DIR);
  writeFileSync(target, data);
  return target.pathname.replace(/^\/([A-Za-z]:)/, '$1');
}


/* ── P6：PNG 真机截图 ─────────────────────────────────────── */
async function taskPng() {
  const { cdp, targetId } = await connectPage(URL_ARG);
  try {
    await navigateAndWait(cdp, URL_ARG);
    // 页面内动态 import：dev server 直接编译 TS 模块，用的就是生产同一份 `imageExport`
    const result = await evalJs(
      cdp,
      `(async () => {
        const model = await import('/src/core/editorModel.ts');
        const exp = await import('/src/core/imageExport.ts');
        const at = (d, h) => new Date(Date.UTC(2026, 3, 18, h)).toISOString();
        const draft = model.draftFromSystemPhotos([
          { id: 'p1', name: '西湖.jpg', thumbnailDataUrl: '', takenAt: at(18, 1), lat: 30.25, lng: 120.15 },
          { id: 'p2', name: '灵隐寺.jpg', thumbnailDataUrl: '', takenAt: at(18, 5), lat: 30.24, lng: 120.1 },
          { id: 'p3', name: '乌镇.jpg', thumbnailDataUrl: '', takenAt: at(19, 2), lat: 30.74, lng: 120.49 },
        ]);
        const plan = exp.planJourneyImage(draft);
        if (!plan) return null;
        const canvas = document.createElement('canvas');
        canvas.width = plan.width;
        canvas.height = plan.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        exp.renderJourneyImage(plan, ctx, {});
        return {
          dataUrl: canvas.toDataURL('image/png'),
          width: plan.width,
          height: plan.height,
          stops: plan.stops.length,
          lines: plan.lines.length,
          thumbs: plan.thumbs.length,
        };
      })()`,
    );
    if (!result || typeof result.dataUrl !== 'string') {
      return { task: 'png', pass: false, error: '页面内没有产出 dataURL' };
    }
    const base64 = result.dataUrl.replace(/^data:image\/png;base64,/, '');
    const bytes = Buffer.from(base64, 'base64');
    const path = writeEvidence('stage18-journey.png', bytes);
    return {
      task: 'png',
      pass: bytes.length > 4096 && result.stops >= 2 && result.lines >= 1,
      path,
      bytes: bytes.length,
      width: result.width,
      height: result.height,
      stops: result.stops,
      lines: result.lines,
      thumbs: result.thumbs,
      note: '缩略图数为 0 属于预期：固定草稿没有缩略图数据（演示线同理）',
    };
  } finally {
    cdp.close();
    await closeTarget(targetId);
  }
}

/* ── P7：画布拖动真机 ─────────────────────────────────────── */
async function taskCanvasDrag() {
  const { cdp, targetId } = await connectPage(URL_ARG);
  try {
    // 在页面脚本之前装错误捕获：动态 import 失败会让启动骨架停在那里，
    // 光看 DOM 只能得到"没挂载"，拿不到原因。
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__bootErrors = [];
        addEventListener('error', (e) => window.__bootErrors.push(String(e.error?.stack || e.message)));
        addEventListener('unhandledrejection', (e) => window.__bootErrors.push(String(e.reason?.stack || e.reason)));
      `,
    });
    await navigateAndWait(cdp, URL_ARG);

    // `load` 只代表资源加载完；`main.tsx` 是 `await import(...)` 之后才 render，
    // 所以必须等真正的挂载信号（`.theme-dark` 出现）再注入，否则钩子还是 undefined。
    let mounted = false;
    for (let i = 0; i < 50 && !mounted; i += 1) {
      mounted = await evalJs(cdp, `!!document.querySelector('.theme-dark')`, {
        awaitPromise: false,
      });
      if (!mounted) await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (!mounted) {
      const diag = await evalJs(
        cdp,
        `({ text: (document.body.innerText || '').slice(0, 80), errors: (window.__bootErrors || []).slice(0, 3) })`,
        { awaitPromise: false },
      );
      return { task: 'canvas-drag', pass: false, error: '页面未挂载（10s）', diag };
    }

    const injected = await evalJs(
      cdp,
      `(async () => {
        if (!window.__tmEditor) return 'no-hook';
        const model = await import('/src/core/editorModel.ts');
        const at = (d, h) => new Date(Date.UTC(2026, 3, 18, h)).toISOString();
        const draft = model.draftFromSystemPhotos([
          { id: 'p1', name: '西湖.jpg', thumbnailDataUrl: '', takenAt: at(18, 1), lat: 30.25, lng: 120.15 },
          { id: 'p2', name: '灵隐寺.jpg', thumbnailDataUrl: '', takenAt: at(18, 5), lat: 30.24, lng: 120.1 },
        ]);
        window.__tmEditor.loadDraft(draft);
        return 'ok';
      })()`,
    );
    if (injected !== 'ok') {
      // 带上现场信息：钩子是否存在、页面当前在哪一屏（比一句 no-hook 有诊断价值）
      const diag = await evalJs(
        cdp,
        `({ hook: typeof window.__tmEditor, dark: !!document.querySelector('.theme-dark'), text: (document.body.innerText || '').slice(0, 80), errors: (window.__bootErrors || []).slice(0, 3) })`,
        { awaitPromise: false },
      );
      return { task: 'canvas-drag', pass: false, error: `注入失败：${injected}`, diag };
    }

    // 等标记出现并拿到中心点
    let point = null;
    for (let i = 0; i < 40 && !point; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      point = await evalJs(
        cdp,
        `(() => {
          const el = document.querySelector('.stop-marker');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })()`,
        { awaitPromise: false },
      );
    }
    if (!point) return { task: 'canvas-drag', pass: false, error: '没等到 .stop-marker' };

    const before = await evalJs(cdp, 'window.__tmEditor.snapshot()', { awaitPromise: false });

    // 事件计数 + 命中测试：区分"CDP 没投递"和"投递了但组件没处理"
    await evalJs(
      cdp,
      `(() => {
        window.__evt = { down: 0, move: 0, up: 0 };
        addEventListener('pointerdown', () => window.__evt.down++, true);
        addEventListener('pointermove', () => window.__evt.move++, true);
        addEventListener('pointerup', () => window.__evt.up++, true);
        return true;
      })()`,
      { awaitPromise: false },
    );
    const rectInfo = await evalJs(
      cdp,
      `(() => {
        const el = document.querySelector('.stop-marker');
        const r = el ? el.getBoundingClientRect() : null;
        const box = (sel) => {
          const node = document.querySelector(sel);
          if (!node) return null;
          const b = node.getBoundingClientRect();
          return { w: Math.round(b.width), h: Math.round(b.height), x: Math.round(b.x), y: Math.round(b.y) };
        };
        return {
          r: r && { x: r.x, y: r.y, w: r.width, h: r.height },
          vw: innerWidth,
          vh: innerHeight,
          dark: box('.theme-dark'),
          editor: box('.canvas-editor'),
          stage: box('.canvas-stage'),
          map: box('.canvas-map'),
          size: document.querySelector('.canvas-map')?.dataset.size ?? null,
        };
      })()`,
      { awaitPromise: false },
    );
    const hit = await evalJs(
      cdp,
      `(() => { const el = document.elementFromPoint(${point.x}, ${point.y}); return el ? (el.className || el.tagName) : null; })()`,
      { awaitPromise: false },
    );

    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1,
    });
    for (const step of [20, 40, 60, 80]) {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', x: point.x + step, y: point.y + step * 0.6, button: 'left', buttons: 1,
      });
    }
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: point.x + 80, y: point.y + 48, button: 'left', clickCount: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 200));

    const after = await evalJs(cdp, 'window.__tmEditor.snapshot()', { awaitPromise: false });

    // 切到列表看"已手动定位"是否同步
    await evalJs(
      cdp,
      `(() => { const b = document.querySelector('[data-view-switch="list"]'); if (b) { b.click(); return true; } return false; })()`,
      { awaitPromise: false },
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    const listText = await evalJs(cdp, 'document.body.innerText', { awaitPromise: false });

    const moved = after.stops[0] && after.stops[0].manualLat !== undefined;
    const undoGrew = after.canUndo === true && before.canUndo === false;
    const listSynced = typeof listText === 'string' && listText.includes('已手动定位');

    return {
      task: 'canvas-drag',
      pass: Boolean(moved && undoGrew && listSynced),
      moved,
      undoGrew,
      listSynced,
      before: before.stops[0],
      after: after.stops[0],
      hit,
      rectInfo,
      events: await evalJs(cdp, 'window.__evt', { awaitPromise: false }),
    };
  } finally {
    cdp.close();
    await closeTarget(targetId);
  }
}


/* ── P18-2：带缩略图 + 省界的 PNG ─────────────────────────── */
async function taskPngThumbs() {
  const asset = readFileSync(
    new URL('../../../docs/images/trail-replay-scrim.png', import.meta.url),
  );
  const thumbUrl = 'data:image/png;base64,' + asset.toString('base64');

  const { cdp, targetId } = await connectPage(URL_ARG);
  try {
    await navigateAndWait(cdp, URL_ARG);
    const result = await evalJs(
      cdp,
      `(async () => {
        const model = await import('/src/core/editorModel.ts');
        const exp = await import('/src/core/imageExport.ts');
        const outline = await import('/src/theme-dark/map/chinaOutline.ts');
        const thumb = ${JSON.stringify(thumbUrl)};
        const at = (d, h) => new Date(Date.UTC(2026, 3, d, h)).toISOString();
        const draft = model.draftFromSystemPhotos([
          { id: 'p1', name: '西湖.jpg', thumbnailDataUrl: thumb, takenAt: at(18, 1), lat: 30.25, lng: 120.15 },
          { id: 'p2', name: '灵隐寺.jpg', thumbnailDataUrl: thumb, takenAt: at(18, 5), lat: 30.24, lng: 120.1 },
          { id: 'p3', name: '乌镇.jpg', thumbnailDataUrl: thumb, takenAt: at(19, 2), lat: 30.74, lng: 120.49 },
        ]);
        const collection = await outline.loadProvinces();
        const packed = await exp.exportJourneyPng(draft, {
          drawOutline: collection
            ? (ctx, proj) =>
                outline.renderChinaOutline(ctx, proj, collection, {
                  color: 'rgba(148,163,184,0.45)',
                  lineWidth: 1,
                  frame: 'wgs84',
                })
            : undefined,
        });
        if (!packed) return null;
        const bytes = new Uint8Array(await packed.blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
        const plan = exp.planJourneyImage(draft);
        return {
          dataUrl: 'data:image/png;base64,' + btoa(bin),
          bytes: bytes.length,
          width: plan ? plan.width : 0,
          height: plan ? plan.height : 0,
          stops: plan ? plan.stops.length : 0,
          thumbs: plan ? plan.thumbs.length : 0,
          lines: plan ? plan.lines.length : 0,
          outline: collection !== null,
        };
      })()`,
    );
    if (!result || typeof result.dataUrl !== 'string') {
      return { task: 'png-thumbs', pass: false, error: '页面内没有产出 dataURL' };
    }
    const base64 = result.dataUrl.replace(/^data:image\/png;base64,/, '');
    const bytes = Buffer.from(base64, 'base64');
    const path = writeEvidence('stage18-journey-with-thumbs.png', bytes);
    return {
      task: 'png-thumbs',
      pass: bytes.length > 8192 && result.thumbs >= 2 && result.outline === true,
      path,
      bytes: bytes.length,
      width: result.width,
      height: result.height,
      stops: result.stops,
      lines: result.lines,
      thumbs: result.thumbs,
      outline: result.outline,
    };
  } finally {
    cdp.close();
    await closeTarget(targetId);
  }
}

/* ── P17-1：harness 新协议握手 ────────────────────────────── */
async function taskHarness() {
  const harnessUrl = new URL('embed-harness.html', URL_ARG).toString();
  const { cdp, targetId } = await connectPage(harnessUrl);
  try {
    await navigateAndWait(cdp, harnessUrl);
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const clicked = await evalJs(
      cdp,
      `(() => { const b = document.getElementById('btn-init'); if (!b) return false; b.click(); return true; })()`,
      { awaitPromise: false },
    );
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const logOf = () =>
      evalJs(
        cdp,
        `(() => { const el = document.getElementById('log'); return el ? el.innerText : ''; })()`,
        { awaitPromise: false },
      );

    const goodText = (await logOf()) || '';
    const goodAccepted = goodText.includes('→ init') && !goodText.includes('← error');

    // 负向：同源直接补发一条 protocol:1 的 init，子应用必须回 error 且不注入
    await evalJs(
      cdp,
      `(() => {
        const frame = document.getElementById('frame');
        if (!frame || !frame.contentWindow) return false;
        frame.contentWindow.postMessage({ type: 'init', protocol: 1, payload: { photos: [] } }, window.location.origin);
        return true;
      })()`,
      { awaitPromise: false },
    );
    await new Promise((resolve) => setTimeout(resolve, 800));
    const staleText = (await logOf()) || '';
    const staleRejected = staleText.includes('← error') && staleText.includes('协议版本不匹配');

    return {
      task: 'harness',
      pass: Boolean(clicked && goodAccepted && staleRejected),
      clicked,
      goodAccepted,
      staleRejected,
      log: staleText.slice(-400),
    };
  } finally {
    cdp.close();
    await closeTarget(targetId);
  }
}

/* ─────────────────────────── main ─────────────────────────── */

function parseArgs(argv) {
  const out = {};
  for (const item of argv) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(item);
    if (!m) continue;
    const key = m[1];
    const val = m[2];
    out[key] = val === undefined ? true : val;
  }
  return out;
}

function fail(message) {
  process.stderr.write(`[browser-verify] ${message}\n`);
  process.exit(2);
}

async function main() {
  // 确认浏览器在
  const version = await fetch(`${BROWSER}/json/version`).then((r) => r.json());
  process.stderr.write(`[browser-verify] ${version.Browser}\n`);

  let result;
  if (TASK === 'webm') result = await taskWebm();
  else if (TASK === 'offline') result = await taskOffline();
  else if (TASK === 'network') result = await taskNetwork();
  else if (TASK === 'png') result = await taskPng();
  else if (TASK === 'canvas-drag') result = await taskCanvasDrag();
  else if (TASK === 'png-thumbs') result = await taskPngThumbs();
  else if (TASK === 'harness') result = await taskHarness();
  else fail(`未知 --task=${TASK}`);

  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  process.exit(result.pass ? 0 : 1);
}

main().catch((error) => {
  process.stderr.write(`[browser-verify] FATAL: ${error?.stack || error}\n`);
  process.stdout.write(JSON.stringify({ task: TASK, pass: false, error: String(error?.message || error) }) + '\n');
  process.exit(3);
});
