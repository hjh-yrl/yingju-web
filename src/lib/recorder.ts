/* [v304] 麦克风录音 → 转成后端/火山都认的 wav。
 *
 * 为什么必须转格式：浏览器 MediaRecorder 在 Chrome 上只会输出 webm/opus，
 * 而后端 `UserVoiceService.cloneFromUpload` 的扩展名白名单是
 * `wav|mp3|m4a|ogg|aac|pcm`，火山复刻接口同样只吃这几种。
 * 直接把 webm 丢过去会被后端挡在第一步，用户看到的是「格式不支持」——
 * 但用户明明什么都没传错，是他按了录音。所以转换必须在**前端**完成，
 * 不能让用户去装格式转换器。
 *
 * 试听用原始 webm 的 ObjectURL 就够（浏览器自己能播），
 * 转 wav 只在「确认使用这段录音」时做一次 —— 转换要解码+重采样，有几百毫秒延迟，
 * 不该让用户每说一句都等。
 *
 * 🔴 采 24kHz：火山要求 pcm 为 24k 单声道，wav 也统一用 24k，
 * 免得上游按默认采样率解析出错（齿音发闷/语速变调）。
 */

/** 火山复刻推荐的单段时长（官方建议 10~30 秒，太短特征不够） */
export const REC_MIN_SEC = 10;
export const REC_MAX_SEC = 30;
/** 24kHz 单声道 —— 与火山 pcm 要求一致 */
const TARGET_RATE = 24000;

export interface RecorderHandle {
  stop: () => Promise<RecordedAudio>;
  cancel: () => void;
}

export interface RecordedAudio {
  /** 原始录音（webm/opus），只用于本机试听，不参与上传 */
  previewUrl: string;
  /** 转好的 wav，上传用 */
  file: File;
  /** 实际时长（秒） */
  seconds: number;
}

function pickMime(): string {
  const cands = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  for (const m of cands) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

/** 把任意浏览器可解码的音频 blob 转成 24kHz 单声道 16bit wav */
export async function toWav(blob: Blob, fileName = 'record.wav'): Promise<{ file: File; seconds: number }> {
  const raw = await blob.arrayBuffer();
  const Ctx: typeof AudioContext =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) throw new Error('当前浏览器不支持音频解码，请换 Chrome');
  const ctx = new Ctx({ sampleRate: TARGET_RATE });
  let buf: AudioBuffer;
  try {
    buf = await ctx.decodeAudioData(raw);
  } finally {
    void ctx.close();
  }
  if (!buf || buf.length === 0) throw new Error('这段录音解不出声音，请重录');

  /* 多声道取平均下混成单声道：取第 0 声道会让左右声道相位相反的录音听起来像「回声」 */
  const chs = buf.numberOfChannels;
  const n = buf.length;
  const mono = new Float32Array(n);
  for (let c = 0; c < chs; c += 1) {
    const data = buf.getChannelData(c);
    for (let i = 0; i < n; i += 1) mono[i] += data[i] / chs;
  }

  const wav = encodeWav(mono, buf.sampleRate);
  return { file: new File([wav], fileName, { type: 'audio/wav' }), seconds: n / buf.sampleRate };
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) v.setUint8(off + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true); // fmt chunk 长度
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // 单声道
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // byteRate
  v.setUint16(32, 2, true); // blockAlign
  v.setUint16(34, 16, true); // 16bit
  str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  let o = 44;
  for (let i = 0; i < samples.length; i += 1, o += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/** 统计音量（0~1），用于画实时波形条 */
function levelOf(analyser: AnalyserNode): number {
  const arr = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(arr);
  let peak = 0;
  for (let i = 0; i < arr.length; i += 1) {
    const d = Math.abs(arr[i] - 128) / 128;
    if (d > peak) peak = d;
  }
  return peak;
}

/**
 * 开始录音。调用方负责在用户点「停止」时调 stop()。
 *
 * 🔴 权限被拒、没插麦、被其它页面占用，都会在 getUserMedia 抛不同名字的异常，
 * 必须分开说 —— 否则用户只看到一句「录音失败」，不知道该去开权限还是查设备。
 */
export async function startRecording(onLevel?: (v: number) => void): Promise<RecorderHandle> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前浏览器不支持录音，请用 Chrome 打开（需要 https 或 localhost）');
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
  } catch (e) {
    const name = e instanceof DOMException ? e.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new Error('麦克风权限被拒绝了。点地址栏左边的图标 → 允许麦克风，再点一次录音');
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      throw new Error('没找到麦克风设备，检查一下耳机/麦克风是否插好');
    }
    if (name === 'NotReadableError') {
      throw new Error('麦克风被别的程序占用了（会议软件/直播工具），关掉它再试');
    }
    throw new Error(e instanceof Error ? e.message : '打开麦克风失败');
  }

  const mime = pickMime();
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  /* 音量监测只用于画条，不进录音文件 */
  const Ctx: typeof AudioContext =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  let ac: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let raf = 0;
  if (onLevel && Ctx) {
    ac = new Ctx();
    const src = ac.createMediaStreamSource(stream);
    analyser = ac.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const tick = () => {
      if (analyser) onLevel(levelOf(analyser));
      raf = requestAnimationFrame(tick);
    };
    tick();
  }

  const cleanup = () => {
    if (raf) cancelAnimationFrame(raf);
    analyser = null;
    if (ac) void ac.close();
    stream.getTracks().forEach((t) => t.stop());
  };

  rec.start(250);

  return {
    cancel: () => {
      try {
        if (rec.state !== 'inactive') rec.stop();
      } catch {
        /* 已经停了，忽略 */
      }
      cleanup();
    },
    stop: () =>
      new Promise<RecordedAudio>((resolve, reject) => {
        rec.onstop = () => {
          cleanup();
          void (async () => {
            try {
              if (chunks.length === 0) throw new Error('没有录到声音，检查麦克风是否静音');
              const blob = new Blob(chunks, { type: chunks[0].type || mime || 'audio/webm' });
              const previewUrl = URL.createObjectURL(blob);
              const { file, seconds } = await toWav(blob, 'record.wav');
              resolve({ previewUrl, file, seconds });
            } catch (e) {
              reject(e instanceof Error ? e : new Error('处理录音失败'));
            }
          })();
        };
        try {
          rec.stop();
        } catch (e) {
          cleanup();
          reject(e instanceof Error ? e : new Error('停止录音失败'));
        }
      }),
  };
}
