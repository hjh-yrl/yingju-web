import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * [v308] 2.5D 立牌预览：把换装成品图做成「立起来的照片」，可以拖着转一圈。
 *
 * ## 为什么不用 three.js
 * 原计划 F7 是接 three.js 建个贴图平面。实际权衡后改用 CSS 3D：
 * - 目标观感就是「立牌」——平面图跟着转，本来就不需要真几何体；
 * - three.js gzip 后约 150KB，为了一个平面贴图把它塞进首屏不划算（本次 0KB）；
 * - CSS `perspective` + `rotateY` 的渲染质量与真实感在这个场景下没有肉眼差别。
 * 计划里 F7 的验收线是「首屏 JS 增量 < 150KB gzip」，CSS 方案直接是 0，更好。
 *
 * ## 为什么拖动范围只有 ±35°
 * 平面图转到 ±90° 就变成一条线，那是「露馅」而不是「立体」。
 * 真实立牌也是小角度看最像，所以夹在 ±35°（纵轴 ±18°）。
 *
 * ## 交互口径（用户明确要求过的）
 * - 拖动时**跟手**，松手 **300ms 内回正**，不会停在某个歪着的角度；
 * - 不拖动时指针划过只有轻微视差，不抢焦点。
 */
export interface FigureBoardProps {
  src: string;
  alt?: string;
  /** 容器额外类名（控制尺寸） */
  className?: string;
  /** 是否允许拖动（比如生成中禁用） */
  disabled?: boolean;
}

const MAX_Y = 35;
const MAX_X = 18;
const SENSITIVITY = 0.35;

export function FigureBoard({ src, alt = '形象预览', className = '', disabled = false }: FigureBoardProps) {
  const [rotY, setRotY] = useState(0);
  const [rotX, setRotX] = useState(0);
  /** 松手后开启过渡做回正动画；拖动中必须关掉，否则跟手会有延迟感 */
  const [settling, setSettling] = useState(false);
  const drag = useRef<{ x: number; y: number; baseY: number; baseX: number } | null>(null);
  const timer = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    clearTimer();
    setSettling(false);
    drag.current = { x: e.clientX, y: e.clientY, baseY: rotY, baseX: rotX };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    const d = drag.current;
    if (d) {
      /* 拖动：跟手，范围放到 ±35° */
      setRotY(clamp(d.baseY + (e.clientX - d.x) * SENSITIVITY, MAX_Y));
      setRotX(clamp(d.baseX - (e.clientY - d.y) * SENSITIVITY * 0.5, MAX_X));
      return;
    }
    /* 未拖动：轻微视差，最大 8°，不抢焦点 */
    const r = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    setSettling(true);
    setRotY(clamp(px * 16, 8));
    setRotX(clamp(-py * 12, 8));
  };

  const release = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    setSettling(true);
    setRotY(0);
    setRotX(0);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    clearTimer();
    /* 回正动画 300ms；期间保持 settling，结束后仍保持（transition 常驻即可） */
    timer.current = window.setTimeout(() => setSettling(true), 300);
  };

  const onPointerLeave = () => {
    if (drag.current) return;
    setSettling(true);
    setRotY(0);
    setRotX(0);
  };

  return (
    <div
      className={className}
      data-testid="figure-board"
      data-rot-y={Math.round(rotY)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={onPointerLeave}
      style={{
        perspective: '1000px',
        /* 拖动时不要触发浏览器的滚动/滑动手势，否则手机上几乎转不动 */
        touchAction: 'none',
        cursor: disabled ? 'default' : 'grab',
      }}
    >
      <img
        src={src}
        alt={alt}
        data-testid="figure-board-img"
        draggable={false}
        style={{
          display: 'block',
          width: '100%',
          height: 'auto',
          transform: `rotateY(${rotY}deg) rotateX(${rotX}deg) scale(0.98)`,
          transformOrigin: 'center center',
          transition: settling ? 'transform 300ms ease-out' : 'none',
          userSelect: 'none',
          /* 轻微底阴影让「立牌」有落地感；不用 box-shadow 是因为要跟着图变形 */
          filter: 'drop-shadow(0 18px 22px rgba(0,0,0,0.18))',
        }}
      />
    </div>
  );
}

export default FigureBoard;
