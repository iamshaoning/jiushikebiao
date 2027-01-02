/**
 * 环形时间区间选择器
 *
 * 环面映射一天中可上课的 06:00–24:00，00:00–05:59 仅在顶部以极短虚线示意且不可选；
 * 开始 / 结束时间支持点击后手动输入精确到分钟。
 * - 拖动两端端点调整开始 / 结束时间
 * - 拖动圆环上除端点外的任意位置整体平移，保持时长不变
 *   （常见课程时长较短、弧段很小，因此不要求必须点中弧段本身）
 * - 键盘：← → 调整当前端点 15 分钟（Shift 60 分钟），↑ ↓ 切换端点
 *
 * 受课程数据模型约束：结束时间最晚 24:00，不支持跨夜区间。
 */
import { useRef, useState, type CSSProperties, type PointerEvent, type KeyboardEvent } from 'react';
import { timeToMins } from '@/lib/utils';

interface RingTimeRangeProps {
  startTime: string; // HH:MM
  duration: number; // 分钟
  onChange: (startTime: string, duration: number) => void;
  className?: string;
}

const DAY = 1440;
const STEP = 15;
/** 可上课时间最早 06:00 */
const START_MIN = 6 * 60;
/** 00:00–06:00 压缩到顶部一小段角度（仅作不可用提示，占比很小） */
const GAP_DEG = 6;
const ACTIVE_DEG = 360 - GAP_DEG;
const SIZE = 180;
const CX = SIZE / 2;
const CY = SIZE / 2;
const R = 64;
const STROKE = 10;
const DURATION_PRESETS = [60, 90, 120];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function snap(m: number): number {
  return Math.round(m / STEP) * STEP;
}

function formatMinutes(m: number): string {
  const total = Math.max(0, Math.min(DAY, m));
  const h = Math.floor(total / 60);
  const min = total % 60;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** 解析手动输入的时间，支持 8:30 / 08:30 / 830 / 0830 / 24:00；非法返回 null */
function parseTimeInput(text: string): number | null {
  const raw = text.trim().replace('：', ':');
  if (!raw) return null;
  let h: number;
  let m: number;
  if (/^\d{1,2}$/.test(raw)) {
    h = Number(raw);
    m = 0;
  } else if (/^\d{3}$/.test(raw)) {
    h = Number(raw.slice(0, 1));
    m = Number(raw.slice(1));
  } else if (/^\d{4}$/.test(raw)) {
    h = Number(raw.slice(0, 2));
    m = Number(raw.slice(2));
  } else {
    const match = raw.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!match) return null;
    h = Number(match[1]);
    m = Number(match[2]);
  }
  if (h < 0 || h > 24 || m < 0 || m > 59) return null;
  if (h === 24 && m !== 0) return null;
  return h * 60 + m;
}

/** 分钟 → 圆环角度（顶部为 0°，顺时针）；00:00–06:00 压缩在顶部虚线段内 */
function minuteToDeg(minute: number): number {
  const m = clamp(minute, 0, DAY);
  if (m <= START_MIN) return (m / START_MIN) * GAP_DEG;
  return GAP_DEG + ((m - START_MIN) / (DAY - START_MIN)) * ACTIVE_DEG;
}

/** 圆环角度 → 分钟 */
function degToMinute(deg: number): number {
  const d = ((deg % 360) + 360) % 360;
  if (d <= GAP_DEG) return (d / GAP_DEG) * START_MIN;
  return START_MIN + ((d - GAP_DEG) / ACTIVE_DEG) * (DAY - START_MIN);
}

function polarDeg(deg: number, radius: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [CX + Math.sin(rad) * radius, CY - Math.cos(rad) * radius];
}

function polar(minute: number, radius: number): [number, number] {
  return polarDeg(minuteToDeg(minute), radius);
}

/** 由指针相对圆心的位置换算成 0~1440 分钟（顶部为 0，顺时针增加） */
function minuteAt(x: number, y: number): number {
  const deg = (Math.atan2(x - CX, -(y - CY)) * 180) / Math.PI;
  return degToMinute(deg);
}

/** 从 startDeg 顺时针画到 endDeg 的圆弧路径（sweep 需 < 360） */
function arcPath(startDeg: number, endDeg: number, radius: number): string {
  const [x1, y1] = polarDeg(startDeg, radius);
  const [x2, y2] = polarDeg(endDeg, radius);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2}`;
}

const TICKS = Array.from({ length: 19 }, (_, i) => i + 6).map((h) => {
  const major = h % 6 === 0;
  const [x1, y1] = polar(h * 60, R + 7);
  const [x2, y2] = polar(h * 60, R + (major ? 12 : 10));
  return { h, x1, y1, x2, y2, major };
});

const LABEL_RADIUS = R + 17;
const HOUR_LABELS = [
  // 0–6 虚线段很短，6 与 24 标签各自向外让开一点，避免顶部文字挤在一起
  { h: 6, deg: minuteToDeg(START_MIN) + 4 },
  { h: 12, deg: minuteToDeg(12 * 60) },
  { h: 18, deg: minuteToDeg(18 * 60) },
  { h: 24, deg: 360 - 4 },
].map(({ h, deg }) => {
  const [x, y] = polarDeg(deg, LABEL_RADIUS);
  return { h, x, y };
});

interface DragState {
  mode: 'start' | 'end' | 'move';
  lastMinute: number;
  /** 累计移动量（可超过 ±720 分钟，不能每次取最短路径） */
  moved: number;
  baseStart: number;
  baseEnd: number;
  emittedStart: number;
  emittedEnd: number;
}

export default function RingTimeRange({
  startTime,
  duration,
  onChange,
  className = '',
}: RingTimeRangeProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const cancelEditRef = useRef(false);
  const [dragMode, setDragMode] = useState<'start' | 'end' | 'move' | null>(null);
  const [activeHandle, setActiveHandle] = useState<'start' | 'end'>('end');
  const [focused, setFocused] = useState(false);
  const [editing, setEditing] = useState<'start' | 'end' | null>(null);
  const [editValue, setEditValue] = useState('');

  const rawStart = timeToMins(startTime);
  const startMin = clamp(Number.isFinite(rawStart) ? Math.round(rawStart) : 0, 0, DAY - 1);
  const rawDuration = Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 120;
  const endMin = Math.min(DAY, startMin + rawDuration);
  const spanMin = endMin - startMin;

  const emit = (nextStart: number, nextEnd: number) => {
    const s = clamp(Math.round(nextStart), 0, DAY - 1);
    const e = clamp(Math.round(nextEnd), s + 1, DAY);
    onChange(formatMinutes(s), e - s);
  };

  const localPoint = (clientX: number, clientY: number): [number, number] | null => {
    const el = boxRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return [
      ((clientX - rect.left) / rect.width) * SIZE,
      ((clientY - rect.top) / rect.height) * SIZE,
    ];
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (editing) return;
    const point = localPoint(e.clientX, e.clientY);
    if (!point) return;
    const [x, y] = point;
    const dist = Math.hypot(x - CX, y - CY);
    // 只响应圆环附近区域，圆内空白留给页面 / 弹窗
    if (dist < R - 24 || dist > R + 24) return;

    const m = minuteAt(x, y);
    // 顶部虚线区代表 0–6 点不可用时段，不响应拖动（历史数据落在该区除外）
    if (m < START_MIN && startMin >= START_MIN) return;
    // 端点命中按到端点圆心的实际距离判定（比按分钟角距离更贴合视觉大小）；
    // 其余环面均可作为「整体平移」的拖动区域，避免短弧段难以抓取
    const [startX, startY] = polar(startMin, R);
    const [endX, endY] = polar(endMin, R);
    const dStart = Math.hypot(x - startX, y - startY);
    const dEnd = Math.hypot(x - endX, y - endY);
    const hitRadius = e.pointerType === 'touch' ? 15 : 10;
    const mode: 'start' | 'end' | 'move' =
      Math.min(dStart, dEnd) <= hitRadius ? (dStart <= dEnd ? 'start' : 'end') : 'move';

    e.preventDefault();
    boxRef.current?.focus({ preventScroll: true });
    setActiveHandle(mode === 'move' ? activeHandle : mode);
    setDragMode(mode);
    e.currentTarget.setPointerCapture(e.pointerId);

    dragRef.current = {
      mode,
      lastMinute: m,
      moved: 0,
      baseStart: startMin,
      baseEnd: endMin,
      emittedStart: startMin,
      emittedEnd: endMin,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const point = localPoint(e.clientX, e.clientY);
    if (!point) return;
    const m = minuteAt(point[0], point[1]);

    let delta = m - drag.lastMinute;
    if (delta > DAY / 2) delta -= DAY;
    if (delta < -DAY / 2) delta += DAY;
    drag.lastMinute = m;
    drag.moved += delta;

    const span = drag.baseEnd - drag.baseStart;
    let nextStart: number;
    let nextEnd: number;
    if (drag.mode === 'start') {
      nextEnd = drag.baseEnd;
      const maxStart = Math.max(START_MIN, nextEnd - STEP);
      nextStart = clamp(snap(drag.baseStart + drag.moved), START_MIN, maxStart);
    } else if (drag.mode === 'end') {
      nextStart = drag.baseStart;
      const minEnd = Math.min(DAY, nextStart + STEP);
      nextEnd = clamp(snap(drag.baseEnd + drag.moved), minEnd, DAY);
    } else {
      const maxStart = Math.max(START_MIN, DAY - span);
      nextStart = clamp(drag.baseStart + snap(drag.moved), START_MIN, maxStart);
      nextEnd = Math.min(DAY, nextStart + span);
    }

    if (nextStart !== drag.emittedStart || nextEnd !== drag.emittedEnd) {
      drag.emittedStart = nextStart;
      drag.emittedEnd = nextEnd;
      emit(nextStart, nextEnd);
    }
  };

  const endDrag = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragMode(null);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveHandle((h) => (h === 'start' ? 'end' : 'start'));
      return;
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    const delta = dir * (e.shiftKey ? 60 : STEP);
    if (activeHandle === 'start') {
      const next = clamp(startMin + delta, START_MIN, Math.max(START_MIN, endMin - STEP));
      if (next !== startMin) emit(next, endMin);
    } else {
      const next = clamp(endMin + delta, Math.min(DAY, startMin + STEP), DAY);
      if (next !== endMin) emit(startMin, next);
    }
  };

  const applyPreset = (minutes: number) => {
    if (startMin + minutes > DAY) return;
    emit(startMin, startMin + minutes);
  };

  const beginEdit = (kind: 'start' | 'end') => {
    cancelEditRef.current = false;
    setActiveHandle(kind);
    setEditValue(formatMinutes(kind === 'start' ? startMin : endMin));
    setEditing(kind);
  };

  const commitEdit = () => {
    if (!editing) return;
    const parsed = parseTimeInput(editValue);
    if (parsed != null) {
      if (editing === 'start') {
        if (parsed >= START_MIN && parsed < DAY) {
          // 手动修改开始时间时保持当前时长，结束时间随之顺延（最晚 24:00）
          emit(parsed, Math.min(DAY, parsed + spanMin));
        }
      } else if (parsed > startMin && parsed <= DAY) {
        emit(startMin, parsed);
      }
    }
    setEditing(null);
  };

  const handleEditBlur = () => {
    if (cancelEditRef.current) {
      cancelEditRef.current = false;
      return;
    }
    commitEdit();
  };

  const handleEditKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      commitEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelEditRef.current = true;
      setEditing(null);
    }
  };

  const startDeg = minuteToDeg(startMin);
  const endDeg = minuteToDeg(endMin);
  const sweepDeg = endDeg - startDeg;
  const activeTrackPath = arcPath(GAP_DEG, 360, R);
  const gapTrackPath = arcPath(0, GAP_DEG, R);
  const selectedArcPath = sweepDeg >= 359.99 ? null : arcPath(startDeg, endDeg, R);

  const handleTransform = (deg: number): CSSProperties => ({
    transform: `rotate(${deg}deg)`,
    transition: dragMode ? 'none' : 'transform 0.22s cubic-bezier(0.34, 1.56, 0.64, 1)',
  });

  const handleSizeStyle: CSSProperties = {
    left: '50%',
    top: `${((CY - R) / SIZE) * 100}%`,
  };

  const renderHandle = (deg: number, kind: 'start' | 'end') => {
    const active = dragMode === kind || ((dragMode === null || dragMode === 'move') && focused && activeHandle === kind);
    const color =
      kind === 'start'
        ? 'bg-ink-500 border-white shadow-[0_1px_3px_rgba(15,61,46,0.35)]'
        : 'bg-white border-ink-500 shadow-[0_1px_3px_rgba(15,61,46,0.25)]';
    return (
      <div className="pointer-events-none absolute inset-0" style={handleTransform(deg)}>
        <span
          aria-hidden="true"
          className={`absolute box-border h-2.5 w-2.5 rounded-full border-2 ${color}`}
          style={{
            ...handleSizeStyle,
            transform: `translate(-50%, -50%) scale(${active ? 1.2 : 1})`,
            transition: 'transform 0.16s cubic-bezier(0.34, 1.56, 0.64, 1)',
          }}
        />
      </div>
    );
  };

  const renderTimeField = (kind: 'start' | 'end', value: number) => {
    if (editing === kind) {
      return (
        <input
          type="text"
          inputMode="decimal"
          autoFocus
          aria-label={kind === 'start' ? '手动输入开始时间' : '手动输入结束时间'}
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={handleEditBlur}
          onKeyDown={handleEditKeyDown}
          className="h-5 w-[44px] rounded border border-ink-300 bg-white px-0.5 font-num text-sm font-semibold leading-5 tabular-nums text-ink-700 outline-none focus:border-ink-500"
        />
      );
    }
    return (
      <button
        type="button"
        onClick={() => beginEdit(kind)}
        title={`点击手动修改${kind === 'start' ? '开始' : '结束'}时间`}
        className="-mx-0.5 inline-flex h-5 items-center rounded px-0.5 font-num text-sm font-semibold leading-5 tabular-nums text-ink-700 transition-colors hover:bg-ink-50"
      >
        {formatMinutes(value)}
      </button>
    );
  };

  const ariaLabel = `上课时间 ${formatMinutes(startMin)} 至 ${formatMinutes(endMin)}，共 ${spanMin} 分钟`;

  return (
    <div className={className}>
      <div className="w-fit rounded-lg border border-ink-200 bg-[var(--bg-content)] px-2.5 py-2 sm:px-3 sm:py-2.5">
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-2 sm:gap-x-3">
          <div
            ref={boxRef}
            role="group"
            aria-label={ariaLabel}
            title="拖动两端调整起止时间，拖动圆环任意位置整体平移；点击时间可手动输入；方向键 ← → 每次 15 分钟，Shift 每次 1 小时，↑ ↓ 切换端点"
            tabIndex={0}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onKeyDown={handleKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            className="relative h-[118px] w-[118px] shrink-0 touch-none select-none overflow-hidden rounded-full focus:outline-hidden focus-visible:ring-2 focus-visible:ring-ink-200 min-[380px]:h-[132px] min-[380px]:w-[132px] sm:h-[140px] sm:w-[140px]"
            style={{ cursor: dragMode ? 'grabbing' : 'grab' }}
          >
            <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="absolute inset-0 h-full w-full" aria-hidden="true">
              {/* 可用时段轨道 06:00–24:00 */}
              <path
                d={activeTrackPath}
                fill="none"
                stroke="var(--color-ink-50)"
                strokeWidth={STROKE}
                strokeLinecap="round"
              />
              {/* 00:00–05:59 不可用，以小段虚线表示 */}
              <path
                d={gapTrackPath}
                fill="none"
                stroke="var(--color-ink-300)"
                strokeWidth={5}
                strokeLinecap="round"
                strokeDasharray="1.5 2.2"
                opacity={0.75}
              />
              {TICKS.map((t) => (
                <line
                  key={t.h}
                  x1={t.x1}
                  y1={t.y1}
                  x2={t.x2}
                  y2={t.y2}
                  stroke={t.major ? 'var(--color-ink-200)' : 'var(--color-ink-100)'}
                  strokeWidth={t.major ? 1.5 : 1}
                  strokeLinecap="round"
                />
              ))}
              {HOUR_LABELS.map(({ h, x, y }) => (
                <text
                  key={h}
                  x={x}
                  y={y}
                  fill="var(--color-ink-300)"
                  fontSize="11"
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {h}
                </text>
              ))}
              {sweepDeg >= 359.99 ? (
                <circle cx={CX} cy={CY} r={R} fill="none" stroke="var(--color-primary)" strokeWidth={STROKE} />
              ) : (
                <path
                  d={selectedArcPath ?? ''}
                  fill="none"
                  stroke="var(--color-primary)"
                  strokeWidth={STROKE}
                  strokeLinecap="round"
                  style={{ transition: dragMode ? 'none' : undefined }}
                />
              )}
            </svg>

            {/* 中心时长读数 */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="font-num text-[20px] font-bold leading-none text-ink-700">
                {spanMin}
              </span>
              <span className="mt-0.5 text-[10px] leading-none text-gray-500">分钟</span>
            </div>

            {renderHandle(startDeg, 'start')}
            {renderHandle(endDeg, 'end')}
          </div>

          <div className="w-[90px] shrink-0 space-y-2 sm:w-[98px]">
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <span className="h-2 w-2 shrink-0 rounded-full bg-ink-500" />
                <span className="text-[11px] text-gray-500">开始</span>
                {renderTimeField('start', startMin)}
              </div>
              <div className="flex items-center gap-1">
                <span className="box-border h-2 w-2 shrink-0 rounded-full border-2 border-ink-500 bg-white" />
                <span className="text-[11px] text-gray-500">结束</span>
                {renderTimeField('end', endMin)}
              </div>
            </div>

            <div>
              <div className="mb-1 text-[10px] text-gray-400">常用时长</div>
              <div className="flex gap-0.5">
                {DURATION_PRESETS.map((d) => {
                  const active = spanMin === d;
                  const disabled = startMin + d > DAY;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => applyPreset(d)}
                      disabled={disabled}
                      aria-pressed={active}
                      className={`flex-1 rounded-md border px-0.5 py-0.5 text-[11px] font-num tabular-nums transition-colors sm:text-xs ${
                        active
                          ? 'border-ink-400 bg-ink-50 font-medium text-ink-700'
                          : 'border-ink-200 text-gray-500 hover:border-ink-300 hover:text-ink-700'
                      } disabled:cursor-not-allowed disabled:opacity-40`}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
