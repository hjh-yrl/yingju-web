/* [v265] 浏览器端「深度动作捕捉」—— 把一段舞蹈视频转成深度视频。
   ------------------------------------------------------------------
   🔴 为什么要在浏览器跑，而不是云端：
      实测云端那台机器只有 **2 vCPU**（MinIO admin `/minio/admin/v3/info` 的 num_cpu=2，
      同一台还扛着对象存储和站点本身）。Depth Anything V2 Small 在 518×518 上
      x86 CPU 单帧约 180ms —— 一段 15 秒 25fps 的视频要 56~94 秒纯推理，
      放云端会把整站拖死（同「云端跑 headless chrome 解析抖音」的结论）。

   🔴 为什么用户不需要「自己下模型」到本地磁盘：
      模型放在本站 `public/models/depth-anything-v2-small/`（26MB 量化版），
      由本站同域下发 → 走浏览器 HTTP 缓存，第二次起零下载；
      不需要用户去 HuggingFace 或装任何东西。首次会有一次 26MB 下载，
      进度条必须可见（`onProgress.phase === 'model'`）。

   🔴 为什么产物是「深度视频」而不是关键点骨架：
      上游 seedance 只吃 `video_url`（`ReplicaMediaService` 也是按视频处理的）。
      深度图把「长相/服装」剥掉、只留下**逐帧的三维前后关系**，
      舞蹈动作因此被锁住，而生成时人物的外观完全由参考图决定。

   与后端的接口约定见 `DanceReplicaDialog.submitDanceReplica()`：
   产物 Blob 走 `api.narrationUploadVideo()` 上传，得到的 URL 作为参考视频下发。 */

/* 🔴 用默认入口（all 版，含 WebGPU/JSEP）：深度推理必须走 WebGPU，
   单线程 WASM 实测 **2.56 秒/帧**（15 秒视频要 7.6 分钟，不可接受）。
   WebGPU 的 .wasm 是 jsep 版（22MB），已放 public/ort/。 */
import * as ort from 'onnxruntime-web';
import { ArrayBufferTarget, Muxer } from 'webm-muxer';

/* ------------------------------------------------------------------ 模型 */

/** 本站自托管的模型（不是从 HF 拉）—— 换模型只改这里。
    🔴 必须是 **fp16** 版：同机实测每帧耗时 int8(27MB)=2349ms、q4f16(19MB)=456ms、
    fp16(49MB)=296ms。int8 在 GPU 上要插反量化节点、慢 8 倍；体积最小的 q4f16 也反而更慢。
    体积大 30MB 换来 8 倍速度，值得。 */
const MODEL_URL = '/models/depth-anything-v2-small/model_fp16.onnx';
/** onnxruntime 的 wasm 产物，已随仓库放在 public/ort/ */
/* 🔴 只覆盖 **.wasm** 一个文件，不要写字符串前缀 `/ort/`。
   写前缀时 ort 会把 `.mjs` 也按 `/ort/ort-wasm-simd-threaded.mjs` 去 `import()`，
   而 vite 拒绝 import /public 下的文件（500："This file is in /public and will be
   copied as-is during build"）。只给 wasm 路径，.mjs 走 ort 自己的默认解析（glue 已内联）。
   这里必须指 jsep 版 —— 它是 WebGPU 后端对应的 wasm。 */
ort.env.wasm.wasmPaths = { wasm: '/ort/ort-wasm-simd-threaded.jsep.wasm' };
/* WebGPU 优先，拿不到自动回落 WASM（老浏览器/无独显机器）。
   ⚠️ `ort.env.webgpu` 本身是只读属性，只能改它下面的字段，不能整体赋值。 */
ort.env.webgpu.powerPreference = 'high-performance';
/* 🔴 单线程：多线程要 SharedArrayBuffer → 需要 COOP/COEP 响应头，
   本站没有配，开了只会静默退化。单线程在 2 vCPU 机器上也够。 */
ort.env.wasm.numThreads = 1;

/** 模型输入边长（preprocessor_config.json 的 size，且 518 = 14×37 满足 ensure_multiple_of=14） */
const INPUT_SIZE = 518;
/** ImageNet 归一化参数，照 preprocessor_config.json 抄 */
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export type DepthPhase = 'model' | 'decode' | 'infer' | 'mux';

export type DepthProgress = {
  phase: DepthPhase;
  /** 已完成 / 总量；总量未知时 total 为 0 */
  done: number;
  total: number;
  /** 仅 infer 阶段：预计剩余秒数 */
  etaSec?: number;
};

export type DepthCaptureOptions = {
  /** 采样帧率。深度视频只是动作参考，12~15fps 足够，且能砍掉一半推理时间 */
  fps?: number;
  /** 只处理前 N 秒（上游单段上限 15 秒） */
  maxSeconds?: number;
  /** 输出宽度；高度按源视频比例算。默认 480（够上游用，体积小） */
  outWidth?: number;
  onProgress?: (p: DepthProgress) => void;
  signal?: AbortSignal;
};

export type DepthCaptureResult = {
  blob: Blob;
  frames: number;
  width: number;
  height: number;
  fps: number;
  /** 处理耗时（毫秒），用于界面显示「本次用了多久」 */
  elapsedMs: number;
  sourceDurationSec: number;
  /** 实际处理的时长（maxSeconds 截断后） */
  processedSec: number;
  /** 实际使用的推理后端：webgpu 正常；wasm 说明这台机器会慢一个数量级，界面要提示 */
  backend: DepthBackend;
};

/* ------------------------------------------------------------------ 单例 */

export type DepthBackend = 'webgpu' | 'wasm';

let sessionPromise: Promise<{ session: ort.InferenceSession; backend: DepthBackend }> | null = null;

/**
 * 懒加载模型（全站只加载一次，后续调用复用同一个 session）。
 *
 * 🔴 先用 WebGPU 建，失败再回落 WASM —— 两条路**速度差一个数量级**
 * （同机实测 WebGPU 296ms/帧、WASM 单线程 2560ms/帧）。
 * 所以必须把拿到的 backend 返回给上层，界面才能如实提示「你这台机器会慢很多」。
 *
 * 🔴 失败要清掉缓存的 Promise，否则一次网络抖动会让整个会话永久失效。
 */
function loadSession(): Promise<{ session: ort.InferenceSession; backend: DepthBackend }> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      try {
        const session = await ort.InferenceSession.create(MODEL_URL, {
          executionProviders: ['webgpu'],
          graphOptimizationLevel: 'all',
        });
        return { session, backend: 'webgpu' as const };
      } catch {
        /* 无 WebGPU（老显卡 / 关了硬件加速 / 非 Chrome 内核）→ 回落 CPU */
        const session = await ort.InferenceSession.create(MODEL_URL, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
        });
        return { session, backend: 'wasm' as const };
      }
    })().catch((e) => {
      sessionPromise = null;
      throw e;
    });
  }
  return sessionPromise;
}

/** 供界面预先「热」一下模型（比如打开弹窗时就开始下，用户选片的时间正好覆盖下载） */
export function warmupDepthModel(): Promise<DepthBackend> {
  return loadSession().then((r) => r.backend);
}

/* ------------------------------------------------------------------ 工具 */

const abortError = () => new DOMException('深度捕捉已取消', 'AbortError');

const nextTask = () =>
  new Promise<void>((r) => {
    /* 让出一帧，避免推理把主线程彻底堵死、进度条不刷新 */
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => r());
    else setTimeout(r, 0);
  });

/** 等视频 seek 到指定时间并完成解码 */
function seekTo(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('参考视频解码失败（浏览器不支持该编码？）'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    video.currentTime = t;
  });
}

/** 从 512B 样本里取 2% / 98% 分位，比 min/max 抗离群点（深度图边缘常有极端值） */
function percentiles(data: Float32Array, lo = 0.02, hi = 0.98): [number, number] {
  const n = data.length;
  const step = Math.max(1, Math.floor(n / 4096));
  const samples: number[] = [];
  for (let i = 0; i < n; i += step) samples.push(data[i]);
  samples.sort((a, b) => a - b);
  return [samples[Math.floor(samples.length * lo)], samples[Math.floor(samples.length * hi)]];
}

/* ------------------------------------------------------------------ 主流程 */

/**
 * 把一段视频转成深度视频（浏览器内完成，不上传原始视频）。
 *
 * ⚠️ 输入用 `File`/`Blob` 而不是 URL：原始舞蹈视频是用户隐私素材，
 * 在本地处理完只上传**深度视频**，长相不会离开这台机器。
 */
export async function captureDepthVideo(
  input: Blob,
  options: DepthCaptureOptions = {},
): Promise<DepthCaptureResult> {
  const fps = Math.max(1, Math.min(options.fps ?? 12, 30));
  const outWidth = Math.max(160, options.outWidth ?? 480);
  const { onProgress, signal } = options;
  const started = performance.now();

  const report = (p: DepthProgress) => onProgress?.(p);

  /* ---- 1. 模型 ---- */
  report({ phase: 'model', done: 0, total: 1 });
  const { session, backend } = await loadSession();
  if (signal?.aborted) throw abortError();
  report({ phase: 'model', done: 1, total: 1 });

  /* ---- 2. 载入视频，读时长与尺寸 ---- */
  const url = URL.createObjectURL(input);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      const onMeta = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error('无法读取参考视频（格式不受支持）'));
      };
      const cleanup = () => {
        video.removeEventListener('loadedmetadata', onMeta);
        video.removeEventListener('error', onErr);
      };
      video.addEventListener('loadedmetadata', onMeta);
      video.addEventListener('error', onErr);
    });

    const srcDuration = Number.isFinite(video.duration) ? video.duration : 0;
    const vw = video.videoWidth || 720;
    const vh = video.videoHeight || 1280;
    if (!vw || !vh) throw new Error('参考视频没有可用的画面尺寸');

    const processedSec = Math.min(srcDuration, options.maxSeconds ?? srcDuration);
    const frameCount = Math.max(1, Math.floor(processedSec * fps));

    const outHeight = Math.round((outWidth * vh) / vw / 2) * 2; /* 偶数：vp8 要求 */

    /* ---- 3. 输入画布（520×520 拉伸）与输出画布 ---- */
    const inCanvas = document.createElement('canvas');
    inCanvas.width = INPUT_SIZE;
    inCanvas.height = INPUT_SIZE;
    const inCtx = inCanvas.getContext('2d', { willReadFrequently: true });
    if (!inCtx) throw new Error('浏览器无法创建画布上下文');

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outWidth;
    outCanvas.height = outHeight;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('浏览器无法创建画布上下文');

    /* 推理结果先画到这张「小图」上（518×518），再放大到 outCanvas，
       避免每帧做一次整图 ImageData 拷贝 */
    const depthCanvas = document.createElement('canvas');
    depthCanvas.width = INPUT_SIZE;
    depthCanvas.height = INPUT_SIZE;
    const depthCtx = depthCanvas.getContext('2d');
    if (!depthCtx) throw new Error('浏览器无法创建画布上下文');
    const depthImage = depthCtx.createImageData(INPUT_SIZE, INPUT_SIZE);

    /* ---- 4. 编码器（WebCodecs + webm） ---- */
    if (typeof VideoEncoder === 'undefined') {
      throw new Error('当前浏览器不支持 WebCodecs，无法在本地生成深度视频（建议 Chrome / Edge 新版本）');
    }
    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: 'V_VP8', width: outWidth, height: outHeight, frameRate: fps },
    });
    let encoderError: Error | null = null;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => {
        encoderError = e instanceof Error ? e : new Error(String(e));
      },
    });
    encoder.configure({
      codec: 'vp8',
      width: outWidth,
      height: outHeight,
      bitrate: 2_500_000,
      framerate: fps,
    });

    /* ---- 5. 逐帧：seek → 拉伸 → 归一化 → 推理 → 上色 → 编码 ---- */
    const inputName = session.inputNames[0];
    const outputName = session.outputNames[0];
    const plane = INPUT_SIZE * INPUT_SIZE;
    const tensor = new Float32Array(3 * plane);

    /** 整段视频共用一个对比度窗口，避免亮度逐帧跳动（跳动会被上游当成光照变化） */
    let globalLo = Number.POSITIVE_INFINITY;
    let globalHi = Number.NEGATIVE_INFINITY;
    const frameDones: number[] = [];

    for (let i = 0; i < frameCount; i++) {
      if (signal?.aborted) throw abortError();
      if (encoderError) throw encoderError;

      const t = Math.min(processedSec - 1e-3, i / fps);
      await seekTo(video, t);

      /* 拉伸到 518×518：深度图只关心相对结构，等比留黑边反而会让模型把黑边当「远处」 */
      inCtx.drawImage(video, 0, 0, INPUT_SIZE, INPUT_SIZE);
      const { data: rgba } = inCtx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE);

      /* RGBA → NCHW float32 + ImageNet 归一化 */
      for (let px = 0; px < plane; px++) {
        const o = px * 4;
        tensor[px] = (rgba[o] / 255 - MEAN[0]) / STD[0];
        tensor[plane + px] = (rgba[o + 1] / 255 - MEAN[1]) / STD[1];
        tensor[2 * plane + px] = (rgba[o + 2] / 255 - MEAN[2]) / STD[2];
      }

      const feeds: Record<string, ort.Tensor> = {
        [inputName]: new ort.Tensor('float32', tensor, [1, 3, INPUT_SIZE, INPUT_SIZE]),
      };
      const out = await session.run(feeds);
      const raw = out[outputName];
      const depth = raw.data as Float32Array;

      /* 输出可能是 [1,1,H,W] 或 [1,H,W]，统一按「最后一维是宽」处理 */
      const [lo, hi] = percentiles(depth);
      frameDones.push(i);
      if (i < 3) {
        globalLo = Math.min(globalLo, lo);
        globalHi = Math.max(globalHi, hi);
      }
      /* 🔴 第一帧就把窗口定死（前 3 帧取并集），后续帧不再随内容扩窗 →
         同一个人跳完整支舞，亮度不会忽明忽暗 */
      const useLo = Number.isFinite(globalLo) ? globalLo : lo;
      const useHi = Number.isFinite(globalHi) && globalHi > globalLo ? globalHi : hi;
      const span = Math.max(1e-6, useHi - useLo);

      const px = depthImage.data;
      for (let k = 0; k < plane; k++) {
        /* 深度是**逆深度**：数值越大越靠近镜头 → 越亮 */
        let v = ((depth[k] - useLo) / span) * 255;
        v = v < 0 ? 0 : v > 255 ? 255 : v;
        const o = k * 4;
        px[o] = v;
        px[o + 1] = v;
        px[o + 2] = v;
        px[o + 3] = 255;
      }
      depthCtx.putImageData(depthImage, 0, 0);
      outCtx.drawImage(depthCanvas, 0, 0, outWidth, outHeight);

      const frame = new VideoFrame(outCanvas, {
        timestamp: Math.round((i * 1e6) / fps),
        duration: Math.round(1e6 / fps),
      });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();

      /* 编码队列别堆太长，否则内存会飙 */
      if (encoder.encodeQueueSize > 8) {
        await new Promise<void>((r) => {
          const check = () => (encoder.encodeQueueSize <= 4 ? r() : setTimeout(check, 8));
          check();
        });
      }

      const elapsed = (performance.now() - started) / 1000;
      const per = elapsed / (i + 1);
      report({
        phase: 'infer',
        done: i + 1,
        total: frameCount,
        etaSec: Math.max(0, Math.round(per * (frameCount - i - 1))),
      });
      await nextTask();
    }

    /* ---- 6. 收尾 ---- */
    report({ phase: 'mux', done: 0, total: 1 });
    await encoder.flush();
    encoder.close();
    if (encoderError) throw encoderError;
    muxer.finalize();
    report({ phase: 'mux', done: 1, total: 1 });

    const buffer = (muxer.target as ArrayBufferTarget).buffer;
    if (!buffer || buffer.byteLength === 0) throw new Error('深度视频编码失败，产物为空');

    return {
      blob: new Blob([buffer], { type: 'video/webm' }),
      frames: frameCount,
      width: outWidth,
      height: outHeight,
      fps,
      elapsedMs: Math.round(performance.now() - started),
      sourceDurationSec: srcDuration,
      processedSec,
      backend,
    };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
