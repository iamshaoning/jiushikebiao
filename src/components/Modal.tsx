import { type ReactNode, useState, useEffect, useRef, useId } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useInertBackground } from '@/hooks/useInertBackground';
import { pushModal, popModal, isTopModal } from '@/lib/modalStack';

interface ModalProps {
  open: boolean;
  title?: ReactNode;
  /** 标题左侧图标，统一渲染为浅绿圆角方块，保证各弹窗头部风格一致 */
  icon?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  width?: string;
  /** 嵌套模态框（二级），z-index 更高 */
  nested?: boolean;
  /** 是否点击遮罩关闭，默认 true */
  closeOnOverlay?: boolean;
  /** 隐藏默认头部 */
  hideHeader?: boolean;
  /** 内容区使用 overflow-visible（用于含下拉菜单等绝对定位元素的模态框） */
  overflowVisible?: boolean;
}

const FADE_MS = 200;

/** 可聚焦元素选择器，用于 Tab 焦点陷阱 */
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function Modal({
  open,
  title,
  icon,
  children,
  onClose,
  footer,
  width = 'max-w-md',
  nested = false,
  closeOnOverlay = true,
  hideHeader = false,
  overflowVisible = false,
}: ModalProps) {
  // shouldRender 控制 DOM 是否存在；visible 控制淡入/淡出过渡
  const [shouldRender, setShouldRender] = useState(false);
  const [visible, setVisible] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const modalIdRef = useRef(Symbol('modal'));
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // 打开时背景不可聚焦/不可被读屏访问
  useInertBackground(open);

  // 点击弹窗外的任意区域（含导航栏空白区）关闭最上层弹窗
  useEffect(() => {
    if (!open) return;
    const id = modalIdRef.current;
    pushModal(id);
    const onPointerDown = (e: PointerEvent) => {
      if (!isTopModal(id)) return;
      const target = e.target as Element | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      // 其他弹窗 / 下拉浮层 / Toast 上的点击不视为“外部点击”
      if (target.closest('[role="dialog"], [role="alertdialog"], [data-popover], [data-toast]')) return;
      onCloseRef.current();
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
      // 双重 rAF 确保初始 opacity:0 先渲染到 DOM，再触发淡入
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true));
      });
      return () => cancelAnimationFrame(raf);
    } else {
      setVisible(false);
      // 等淡出动画完成后再移除 DOM
      const t = setTimeout(() => setShouldRender(false), FADE_MS);
      return () => clearTimeout(t);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!isTopModal(modalIdRef.current)) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // 焦点陷阱：Tab 在弹窗内循环，避免焦点跑到弹窗背后的页面元素上。
  // 绑定在弹窗面板上（而非 window），嵌套弹窗因是独立 Portal 子树不会互相干扰。
  const trapTab = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const panel = panelRef.current;
    if (!panel) return;
    const focusables = panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // 打开时把焦点移入弹窗（键盘可达），关闭时归还给原来的触发元素
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => panelRef.current?.focus());
    return () => {
      cancelAnimationFrame(raf);
      if (prev && document.contains(prev)) prev.focus();
    };
  }, [open]);

  if (!shouldRender) return null;

  // 遮罩覆盖内容区域：移动端从顶部导航块下方开始（--mobile-chrome-h），避免模态框伸进导航栏被遮盖；
  // 桌面端从侧边栏右侧开始（desktop:left-64），顶部贴顶。
  // 断点统一为 desktop(1100px)，与侧边栏显示断点一致，避免 md/lg 与 desktop 错位产生空白
  const overlayCls = nested
    ? 'modal-overlay fixed top-[var(--mobile-chrome-h)] inset-x-0 bottom-0 desktop:top-0 desktop:inset-y-0 desktop:left-64 bg-black/70 z-[var(--z-modal)] flex items-center justify-center p-4'
    : 'modal-overlay fixed top-[var(--mobile-chrome-h)] inset-x-0 bottom-0 desktop:top-0 desktop:inset-y-0 desktop:left-64 bg-ink-900/40 z-[var(--z-modal-base)] flex items-center justify-center p-4';

  // 遮罩关闭：用 onMouseDown + target 判断，而非 onClick。
  // onClick 会在 mousedown/mouseup 目标不一致时触发在共同祖先（遮罩）上，
  // 导致从输入框拖拽框选文本跨出模态框释放时误关弹窗。
  // 仅当按下点就是遮罩本身时才关闭，内容区按下（含拖拽选择）不关闭；
  // 同时保留事件冒泡，不影响 CustomSelect 等基于 document mousedown 的关闭逻辑。
  return createPortal(
    <div
      className={`${overlayCls} transition-opacity duration-[var(--motion-base)] ${visible ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
      onMouseDown={
        closeOnOverlay
          ? (e: React.MouseEvent) => {
              if (e.target === e.currentTarget) onClose();
            }
          : undefined
      }
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={`bg-[var(--bg-modal)] rounded-xl2 shadow-lift w-full ${width} max-h-[calc(100dvh-var(--mobile-chrome-h)-16px)] desktop:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden transition-[transform,opacity] duration-[var(--motion-base)] focus:outline-hidden ${visible ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-4 opacity-0 scale-95'}`}
        onKeyDown={trapTab}
        onClick={(e) => e.stopPropagation()}
        style={{ transitionTimingFunction: 'var(--ease-emphasized)' }}
      >
        {!hideHeader && (
          <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-ink-100 shrink-0">
            <h2
              id={titleId}
              className="font-display text-lg font-bold text-ink-700 flex items-center gap-2 min-w-0"
            >
              {icon && (
                <span className="w-7 h-7 rounded-lg bg-ink-50 flex items-center justify-center shrink-0 text-ink">
                  {icon}
                </span>
              )}
              <span className="truncate">{title}</span>
            </h2>
            <button
              onClick={onClose}
              className="p-1 rounded hover:bg-ink-50 text-gray-400 hover:text-ink-700 tap-target"
              aria-label="关闭"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <div className={`flex-1 min-h-0 px-5 py-4 text-sm text-gray-700 leading-relaxed ${overflowVisible ? 'overflow-visible' : 'overflow-y-auto'}`}>
          {children}
        </div>
        {footer && (
          <div className="px-5 py-3 border-t border-ink-100 flex justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
