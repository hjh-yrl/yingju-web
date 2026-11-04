/**
 * [v290] 抖音直链预览取流。
 *
 * <p><b>为什么必须走 fetch 而不是直接把直链塞给 &lt;video src&gt;</b>（2026-11-02 实测，无头 Chrome +
 * 真实直链，四个 case 都跑过）：
 * <table border="1">
 *   <tr><th>方式</th><th>结果</th></tr>
 *   <tr><td>{@code fetch(url)}（带页面 Referer）</td><td>403 防盗链</td></tr>
 *   <tr><td>{@code fetch(url, {referrerPolicy:'no-referrer'})}</td><td><b>200，完整拿到字节</b></td></tr>
 *   <tr><td>{@code <video src=直链>} 默认</td><td>失败，{@code video.error.code=4}</td></tr>
 *   <tr><td>{@code <video referrerpolicy="no-referrer">}</td><td>同样失败（Chrome 不对 media 元素应用该属性）</td></tr>
 * </table>
 *
 * <p>抖音 CDN 的 {@code Access-Control-Allow-Origin: *} 是放开的，所以 fetch 能过。
 *
 * <p>代价：blob 必须**全量下完**才能播，不能边下边播。实测 10.79MB 在家宽下 0.2~0.4 秒，
 * 可以接受；5 分钟上限的百 MB 视频要几秒，所以给了 onProgress 让 UI 能显示进度而不是干等。
 *
 * <p>⚠️ blob 只活在当前标签页里，刷新即失效，也**不能交给后端使用** ——
 * 后端（ffmpeg 裁剪 / 火山方舟拉取）只认自己桶里的正式 URL，那是后台转存完成后才有的。
 */

/** 进度回调：total 为 0 表示服务端没给 content-length（此时只能显示已下载字节数） */
export type PreviewProgress = (loaded: number, total: number) => void;

/**
 * 依次尝试多条直链，取到第一条能用的字节就返回。
 *
 * <p>抖音同一档码率会下发多条不同 CDN 节点的 URL，单条 403/超时是常态
 * （后端 {@code Resolved.backupUrls()} 已经把备选都收集好了）。
 *
 * @param urls       候选直链，按优先级排列
 * @param onProgress 下载进度回调（可选）
 * @throws 所有候选都失败时抛最后一个错误
 */
export async function fetchDouyinPreview(
  urls: string[],
  onProgress?: PreviewProgress,
): Promise<Blob> {
  let lastErr: unknown = null;
  for (const u of urls) {
    if (!u) continue;
    try {
      const res = await fetch(u, { referrerPolicy: 'no-referrer' });
      if (!res.ok) {
        /* 单条失效不影响整体：换下一条 */
        lastErr = new Error(`HTTP ${res.status}`);
        continue;
      }
      const total = Number(res.headers.get('content-length') || 0);
      /* 没有 body 流（老浏览器）或调用方不要进度 → 一把梭 */
      if (!res.body || !onProgress) {
        return await res.blob();
      }
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value as unknown as BlobPart);
        loaded += value.byteLength;
        onProgress(loaded, total);
      }
      return new Blob(chunks, { type: 'video/mp4' });
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('视频预览加载失败');
}
