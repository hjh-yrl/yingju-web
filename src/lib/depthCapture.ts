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
import { runtimeConfig } from './runtimeConfig';

/* ------------------------------------------------ 模型与运行时资产（v291） */

/** 模型文件路径（本站 public/ 与 MinIO 桶内**同路径同名**，换模型只改这里）。
    🔴 必须是 **fp16** 版：同机实测每帧耗时 int8(27MB)=2349ms、q4f16(19MB)=456ms、
    fp16(49MB)=296ms。int8 在 GPU 上要插反量化节点、慢 8 倍；体积最小的 q4f16 也反而更慢。
    体积大 30MB 换来 8 倍速度，值得。 */
const MODEL_PATH = '/models/depth-anything-v2-small/model_fp16.onnx';

/** onnxruntime 的 wasm 产物（jsep 版 = WebGPU 后端对应的那一份）。
    🔴 只覆盖 **.wasm** 一个文件，不要写字符串前缀 `/ort/`。
    写前缀时 ort 会把 `.mjs` 也按 `/ort/ort-wasm-simd-threaded.mjs` 去 `import()`，
    而 vite 拒绝 import /public 下的文件（500："This file is in /public and will be
    copied as-is during build"）。只给 wasm 路径，.mjs 走 ort 自己的默认解析（glue 已内联）。 */
const WASM_PATH = '/ort/ort-wasm-simd-threaded.jsep.wasm';

/**
 * [v291] 深度动捕资产（模型 49MB + wasm 21MB = 70MB）的**加速源根地址**。
 *
 * <p><b>为什么要把这 70MB 搬到广州</b>：北京主站 ECS 出网只有 ~1Mbps
 * （阿里云只限出方向，入方向不受限），实测 428KB/s —— 模型要 **113 秒**、
 * wasm 要 **50 秒**，合计 163 秒，用户在「加载深度模型」那一步就是干等两分半。
 * 广州那台实测 45~50MB/s：模型 1.098 秒、wasm 0.435 秒 —— **快 100 倍以上**。
 *
 * <p>为什么能这么干：那台机器本来就在跑 MinIO（只监听本地），nginx 加一条
 * `location ^~ /dl/` 直出即可，不动任何现有站点配置，也不占用北京那根窄管子。
 * 桶内路径结构与本站 `public/` **完全一致**，所以代码里只是给相对路径换了个前缀。
 *
 * <p>本地开发该变量为空 → 只剩本站一条，行为与 v290 完全一致。
 */
const CDN_BASE = runtimeConfig('VITE_DEPTH_CDN_BASE', '').replace(/\/+$/, '');

/** 一条资产通路：模型与 wasm 必须来自**同一源**，一次探测才能同时兜住两者 */
type DepthAssets = { modelUrl: string; wasmUrl: string };

/** 候选通路（按优先级）。本地开发 CDN_BASE 为空 → 只有本站一条。 */
const ASSET_CANDIDATES: DepthAssets[] = [
  ...(CDN_BASE ? [{ modelUrl: CDN_BASE + MODEL_PATH, wasmUrl: CDN_BASE + WASM_PATH }] : []),
  { modelUrl: MODEL_PATH, wasmUrl: WASM_PATH },
];

/** 已选定通路的探测结果（同一页面会话只探测一次） */
let assetsPromise: Promise<DepthAssets> | null = null;

/**
 * [v291] 选定资产通路：探测首条候选是否可达，不通则整条回退到本站。
 *
 * <p>🔴 <b>为什么必须先探测，不能直接把广州地址写死</b>：广州那台用的是
 * <b>Let's Encrypt 7 天期 IP 证书</b>（certbot 自动续）。一旦续期失败
 * （certbot 挂了 / 80 端口被拦 / 磁盘满），浏览器会直接拒绝加载该源；
 * 而这个错误发生在 {@code InferenceSession.create} 内部，与「这台机器没有 WebGPU」
 * 的失败混在一起被 catch 掉，表面症状就是「跳舞复刻整条链路不能用」。
 * 探测成本只有一次 HEAD（几十毫秒），换来的是「最坏情况退化成 163 秒慢下载，
 * 而不是功能瘫掉」。
 *
 * <p>只探模型、不探 wasm：两者在同一台 nginx 的同一个 location 下，
 * 「一个可达另一个不可达」只可能是文件被删，那属于发布事故、探测也救不了。
 *
 * <p>用 HEAD 而不是带 {@code Range} 的 GET：HEAD 是 CORS 的「简单请求」，
 * 不触发 OPTIONS 预检，跨域只需响应带 ACAO（MinIO 已按 Origin 回显 + Vary: Origin）。
 */
function pickAssets(): Promise<DepthAssets> {
  if (!assetsPromise) {
    assetsPromise = (async () => {
      const primary = ASSET_CANDIDATES[0];
      /* 只有一条候选（本地开发）→ 没什么可选的，直接返回，不打多余请求 */
      if (ASSET_CANDIDATES.length === 1) return primary;

      try {
        const res = await fetch(primary.modelUrl, {
          method: 'HEAD',
          /* 🔴 6 秒上限：整台机器宕掉（SYN 无响应）时 TCP 会一直挂到操作系统超时，
             实测 10.7 秒，这段时间用户是在干等、进度条一动不动。
             而最常见的故障「证书过期」是 TLS 握手阶段失败，毫秒级返回，不受此限。
             上限不能太短：手机弱网下 HEAD 本身可能就要 1~2 秒，
             误判回退的代价是 163 秒慢下载，比多等几秒糟得多。 */
          signal:
            typeof AbortSignal.timeout === 'function'
              ? AbortSignal.timeout(6000)
              : undefined,
        });
        if (res.ok) return primary;
        console.warn(`[depthCapture] 加速源返回 ${res.status}，资产回退到本站`);
      } catch {
        /* 证书失效 / DNS / 断网 → 回退 */
        console.warn('[depthCapture] 加速源不可达，资产回退到本站');
      }

      /* 回退也不在这里抛：让 create 去报真实错误，信息更准确。
         清掉缓存，下次调用（用户重试）会重新探测。 */
      assetsPromise = null;
      return ASSET_CANDIDATES[ASSET_CANDIDATES.length - 1];
    })();
  }
  return assetsPromise;
}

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
      /* [v291] 先定通路（带探测回退），模型和 wasm 都按选中的那条源取。
         wasmPaths 必须在这里设、不能放模块顶层：顶层拿不到探测结果。 */
      const { modelUrl, wasmUrl } = await pickAssets();
      ort.env.wasm.wasmPaths = { wasm: wasmUrl };

      try {
        const session = await ort.InferenceSession.create(modelUrl, {
          executionProviders: ['webgpu'],
          graphOptimizationLevel: 'all',
        });
        return { session, backend: 'webgpu' as const };
      } catch {
        /* 无 WebGPU（老显卡 / 关了硬件加速 / 非 Chrome 内核）→ 回落 CPU */
        const session = await ort.InferenceSession.create(modelUrl, {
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

/** 预取是否已发起（同一个页面生命周期只做一次） */
let prefetched = false;

/**
 * [v283] 把深度模型预取到 HTTP 磁盘缓存 —— **只下载，不建 session、不占内存**。
 *
 * <p><b>解决什么</b>：模型 fp16 有 47MB（加 wasm 5MB 共 52MB）。原来只有
 * 「用户选完视频」（{@code pickVideo}）或「链接解析成功」才触发下载，
 * 用户在弹窗里挑素材、填参数那几十秒完全没利用上，等到点「开始」才干等。
 * <b>[v285] 只在跳舞复刻弹窗打开时调用</b>（v284 曾改成「进入系统就下」，云端实测
 * 把服务器出网带宽占满 → 任务列表一直转、点项目没反应，已撤回）。
 *
 * <p><b>为什么是预取而不是直接建 session</b>：{@link warmupDepthModel} 建完 session
 * 模型会常驻内存（约 100~200MB）。用户可能只是点开看看就关，为这个付内存不划算。
 * 预取只落到磁盘缓存，后面建 session 时直接命中，几乎瞬间完成。
 *
 * <p><b>为什么 priority: 'low'</b>：下载这 52MB 的几十秒里，页面还有 5 个轮询接口
 * 在跑（generation-tasks / video-tasks / script-tasks / tasks / pipelines，
 * 约 83KB/轮、6~7 秒一轮）。低优先级让模型下载给它们让路，不至于把接口拖到超时。
 * 浏览器不支持该提示时会直接忽略，不影响功能。
 *
 * <p>🔴 <b>为什么自己 fetch 而不用 {@code <link rel="prefetch">}</b>：
 * link prefetch 落进的缓存分区不保证被后续 ORT 自己的 fetch 命中（两套优先级/分区），
 * 实测同一 URL 也不一定复用。自己 fetch 并把 body 读掉，才会真正写进 HTTP 缓存。
 *
 * <p>🔴 <b>必须在生产环境才有效果</b>：靠的是 v282 给 `/models/` `/ort/` 加的
 * {@code Cache-Control: max-age=2592000}。vite dev 不发缓存头，本地重复预取等于重复下载。
 */
export function prefetchDepthModel(): void {
  if (prefetched) return;
  prefetched = true;
  /* 顺序下载（不是并行）：先 5MB 的 wasm 再 47MB 的模型，
     避免两个大请求同时抢带宽把页面接口挤掉。失败一律吞掉 —— 预取只是优化，不能影响主流程。 */
  void (async () => {
    /* [v291] 与 loadSession 用同一条已探测的通路，避免预取走 A、建 session 走 B 导致缓存不命中 */
    const { modelUrl, wasmUrl } = await pickAssets();
    for (const url of [wasmUrl, modelUrl]) {
      try {
        const res = await fetch(url, { cache: 'force-cache', priority: 'low' } as RequestInit);
        if (res.ok) {
          /* 必须读掉 body，浏览器才会把响应真正写进磁盘缓存；blob 比 arrayBuffer 省内存峰值 */
          await res.blob();
        }
      } catch {
        /* 预取失败无所谓：用户选视频时 warmupDepthModel 还会照常再下一次 */
      }
    }
  })();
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
