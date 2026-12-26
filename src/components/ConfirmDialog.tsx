/**
 * 通用二次确认弹窗
 *
 * 还原原项目 modalService.showConfirm 的视觉设计：
 * - 居中图标圆形背景 + 消息文本 + 取消/确认按钮
 * - 三种类型：confirm(蓝) / delete(红) / warning(琥珀)
 * - 遮罩效果与 Modal 一级一致（z-[var(--z-confirm)]，不覆盖导航栏）
 */
import { type ReactNode, useState, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle, TriangleAlert, CircleAlert } from 'lucide-react';
import { useInertBackground } from '@/hooks/useInertBackground';
import { pushModal, popModal, isTopModal } from '@/lib/modalStack';

export type ConfirmType = 'confirm' | 'delete' | 'warning';

interface ConfirmDialogProps {
  open: boolean;
  /** 消息文本（支持 JSX，便于加粗关键信息） */
  message: ReactNode;
  /** 弹窗类型：confirm=蓝色确定, delete=红色删除, warning=琥珀确定 */
  type?: ConfirmType;
  /** 确认按钮文案（默认按 type 自动选择） */
  confirmText?: string;
  cancelText?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

const TYPE_CONFIG: Record<
  ConfirmType,
  { icon: typeof HelpCircle; bg: string; color: string; btn: string; defaultText: string }
> = {
  confirm: {
    icon: HelpCircle,
    bg: 'color-mix(in srgb, var(--color-primary) 10%, transparent)',
    color: 'var(--color-primary)',
    btn: 'var(--color-primary)',
    defaultText: '确定',
  },
  delete: {
    icon: TriangleAlert,
    bg: 'rgba(239, 68, 68, 0.1)',
    color: 'var(--color-danger)',
    btn: 'var(--color-danger)',
    defaultText: '删除',
  },
  warning: {
    icon: CircleAlert,
    bg: 'rgba(245, 158, 11, 0.1)',
    color: 'var(--color-warning)',
    btn: 'var(--color-warning)',
    defaultText: '确定',
  },
};

export default function ConfirmDialog({
  open,
  message,
  type = 'confirm',
  confirmText,
  cancelText = '取消',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [shouldRender, setShouldRender] = useState(false);
  const [visible, setVisible] = useState(false);
  const msgId = useId();
  const modalIdRef = useRef(Symbol('confirm-dialog'));
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useInertBackground(open);

  // 点击弹窗外的任意区域关闭最上层弹窗（与 Modal 行为一致）
  useEffect(() => {
    if (!open) return;
    const id = modalIdRef.current;
    pushModal(id);
    const onPointerDown = (e: PointerEvent) => {
      if (!isTopModal(id)) return;
      const target = e.target as Element | null;
      if (!target) return;
      if (target.closest('[role="dialog"], [role="alertdialog"], [data-popover], [data-toast]')) return;
      onCancelRef.current();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      popModal(id);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setShouldRender(true);
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true));
      });
      return () => cancelAnimationFrame(raf);
    } else {
      setVisible(false);
      const t = setTimeout(() => setShouldRender(false), 200);
      return () => clearTimeout(t);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isTopModal(modalIdRef.current)) return;
      if (e.key === 'Escape') {
        onCancel();
        return;
      }
      if (e.key === 'Enter') {
        // 焦点已在按钮上时，Enter 会由按钮原生触发 click，此处跳过避免重复触发 onConfirm
        const el = document.activeElement as HTMLElement | null;
        if (el && el.tagName === 'BUTTON') return;
        onConfirm();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel, onConfirm]);

  // 打开时记录触发元素，关闭时归还焦点，便于键盘操作
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    return () => {
      if (prev && document.contains(prev)) prev.focus();
    };
  }, [open]);

  if (!shouldRender) return null;

  const cfg = TYPE_CONFIG[type];
  const Icon = cfg.icon;
  const acceptText = confirmText || cfg.defaultText;

  return createPortal(
    <div
      className={`modal-overlay fixed top-[var(--mobile-chrome-h)] inset-x-0 bottom-0 desktop:top-0 desktop:inset-y-0 desktop:left-64 bg-ink-900/40 z-[var(--z-confirm)] flex items-center justify-center p-4 transition-opacity duration-[var(--motion-base)] ${visible ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-describedby={msgId}
        className={`bg-[var(--bg-modal)] rounded-xl2 shadow-lift w-full max-w-sm p-6 transition-[transform,opacity] duration-[var(--motion-base)] ${visible ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-4 opacity-0 scale-95'}`}
        onClick={(e) => e.stopPropagation()}
        style={{ transitionTimingFunction: 'var(--ease-emphasized)' }}
      >
        {/* 图标 */}
        <div className="text-center mb-6">
          <div
            className="inline-flex items-center justify-center w-16 h-16 rounded-full mb-4"
            style={{ backgroundColor: cfg.bg }}
          >
            <Icon className="w-7 h-7" style={{ color: cfg.color }} />
          </div>
          <p
            id={msgId}
            className="text-sm leading-relaxed text-center text-balance"
            style={{ color: 'var(--text-primary)' }}
          >
            {message}
          </p>
        </div>
        {/* 按钮 */}
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 px-4 py-2 rounded-lg text-sm font-medium transition-colors border border-ink-200 text-gray-700 bg-[var(--bg-secondary)] hover:bg-ink-50"
          >
            {cancelText}
          </button>
          <button
            autoFocus
            onClick={onConfirm}
            className="flex-1 px-4 py-2 rounded-lg text-sm font-medium text-white transition-colors hover:opacity-90"
            style={{ backgroundColor: cfg.btn }}
          >
            {acceptText}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
