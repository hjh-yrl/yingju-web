/**
 * [v293] `qrcode` 的最小类型声明。
 *
 * <p>为什么手写而不是 `npm i -D @types/qrcode`：Dockerfile 用 `npm ci` 构建，
 * 加依赖必须同步改 package-lock.json；为一个只用到 `toDataURL` 的库改锁文件不划算。
 *
 * <p>背景：`src/components/ui/qrcodedataurl.tsx` 在 tsconfig.check.json 的 exclude 里
 * （`./src/components/ui`），平时不参与类型检查；一旦被 ui 目录外的文件 import，
 * 它就成了检查图的一部分 —— 没有这份声明会直接报 TS7016。
 */
declare module 'qrcode' {
  export interface QRCodeToDataURLOptions {
    width?: number;
    margin?: number;
    color?: { dark?: string; light?: string };
  }

  export function toDataURL(text: string, options?: QRCodeToDataURLOptions): Promise<string>;

  const QRCode: { toDataURL: typeof toDataURL };
  export default QRCode;
}
