/**
 * 备份管理模态框
 *
 * 快照区：自动快照栏位（保留 BACKUP_QUOTA.auto 个）+ 手动快照栏位（保留 BACKUP_QUOTA.manual 个），
 * 支持恢复、覆盖、删除；回滚备份区：本地 / 服务器各一份写入前备份，可回滚
 */
import { useState, useEffect, useCallback } from 'react';
import Modal from '@/components/Modal';
import ConfirmDialog from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { useAuth } from '@/context/AuthContext';
import {
  listSnapshots,
  createSnapshot,
  restoreSnapshot,
  deleteSnapshot,
  BACKUP_QUOTA,
} from '@/lib/snapshot';
import type { Snapshot, SnapshotType } from '@/lib/types';
import {
  ensureOnline,
  getLocalBackup,
  loadServerBackup,
  restoreFromBackup,
  type BackupRecord,
} from '@/lib/data';
import { Camera, Clock, DatabaseBackup, RefreshCw, Trash2, Replace } from 'lucide-react';

interface SnapshotModalProps {
  open: boolean;
  onClose: () => void;
}

const TYPE_META: Record<SnapshotType, { icon: typeof Camera; color: string }> = {
  auto: { icon: RefreshCw, color: 'text-green-600' },
  manual: { icon: Camera, color: 'text-amber-600' },
};

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function SnapshotModal({ open, onClose }: SnapshotModalProps) {
  const { user } = useAuth();
  const toast = useToast();
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [confirmRestore, setConfirmRestore] = useState<Snapshot | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Snapshot | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState<Snapshot | null>(null);
  const [restoring, setRestoring] = useState(false);
  // 写入前备份（本地 / 服务器）
  const [localBackup, setLocalBackup] = useState<BackupRecord | null>(null);
  const [serverBackup, setServerBackup] = useState<BackupRecord | null>(null);
  const [confirmBackup, setConfirmBackup] = useState<'local' | 'server' | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);

  const refreshBackups = useCallback(async () => {
    setLocalBackup(getLocalBackup());
    setServerBackup(await loadServerBackup());
  }, []);

  const refresh = useCallback(() => {
    if (user) setSnapshots(listSnapshots(user.id));
  }, [user]);

  useEffect(() => {
    if (open) {
      refresh();
      void refreshBackups();
      setConfirmRestore(null);
      setConfirmDelete(null);
      setConfirmOverwrite(null);
      setConfirmBackup(null);
    }
  }, [open, refresh, refreshBackups]);

  /** 用备份覆盖当前数据 */
  /** 用备份回滚当前数据 */
  const handleRestoreBackup = async () => {
    if (!confirmBackup) return;
    if (!ensureOnline('回滚备份')) return;
    setRestoringBackup(true);
    const ok = await restoreFromBackup(confirmBackup);
    setRestoringBackup(false);
    setConfirmBackup(null);
    if (ok) {
      toast.success('回滚成功');
      onClose();
    } else {
      toast.error('回滚失败');
    }
  };

  const handleCreate = () => {
    if (!ensureOnline('创建快照')) return;
    const snap = createSnapshot('manual', '手动快照');
    if (snap) {
      toast.success('快照创建成功');
      refresh();
    } else {
      toast.error('快照创建失败');
    }
  };

  const handleRestore = async () => {
    if (!confirmRestore) return;
    if (!ensureOnline('恢复快照')) return;
    setRestoring(true);
    const ok = await restoreSnapshot(confirmRestore.id);
    setRestoring(false);
    setConfirmRestore(null);
    if (ok) {
      toast.success('快照恢复成功');
      onClose();
    } else {
      toast.error('快照恢复失败');
    }
  };

  const handleDelete = () => {
    if (!confirmDelete) return;
    if (!ensureOnline('删除快照')) return;
    const ok = deleteSnapshot(confirmDelete.id);
    setConfirmDelete(null);
    if (ok) {
      toast.success('快照已删除');
      refresh();
    } else {
      toast.error('快照删除失败');
    }
  };

  const handleOverwrite = () => {
    if (!confirmOverwrite) return;
    if (!ensureOnline('覆盖快照')) return;
    // 覆盖 = 先删除旧快照腾出配额，再创建新快照
    // （若先创建会触发配额trim丢弃最旧快照，再删除快照会导致额外数据丢失）
    const overwriteId = confirmOverwrite.id;
    const deleted = deleteSnapshot(overwriteId);
    if (!deleted) {
      toast.error('快照覆盖失败');
      return;
    }
    const newSnap = createSnapshot('manual', '手动快照');
    if (newSnap) {
      setConfirmOverwrite(null);
      toast.success('快照覆盖成功');
      refresh();
    } else {
      // 创建失败：尝试恢复被删除的旧快照（数据已在 deleteSnapshot 中从存储移除，
      // 无法直接恢复，提示用户手动重建）
      toast.error('快照覆盖失败，旧快照已被删除');
      refresh();
    }
  };

  // 按类型分组
  const autoSnapshots = snapshots.filter((s) => s.type === 'auto');
  const autoEmptySlots = Math.max(0, BACKUP_QUOTA.auto - autoSnapshots.length);
  const manualSnapshots = snapshots.filter((s) => s.type === 'manual');
  const manualEmptySlots = Math.max(0, BACKUP_QUOTA.manual - manualSnapshots.length);

  /** 渲染单条备份 */
  const renderSnapshotItem = (snap: Snapshot, showOverwrite = false, showDelete = false) => {
    const meta = TYPE_META[snap.type];
    const Icon = meta.icon;
    return (
      <div
        key={snap.id}
        className="p-3 border border-ink-200 rounded-lg mb-2 min-h-[70px] flex justify-between items-center bg-white"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Icon className={`w-4 h-4 shrink-0 ${meta.color}`} />
          <div className="min-w-0">
            <div className="text-sm font-medium text-gray-800">
              {formatTime(snap.createdAt)}
            </div>
            <div className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
              <Clock className="w-3 h-3" />
              {snap.data.courses?.length || 0} 节课程 · {snap.data.students?.length || 0} 位学生
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => setConfirmRestore(snap)}
            disabled={restoring}
            className="px-2.5 py-1.5 rounded text-xs bg-green-600 text-white hover:bg-green-700 transition-colors inline-flex items-center gap-1"
            title="恢复"
          >
            <RefreshCw className="w-3 h-3" />
            <span className="hidden desktop:inline">恢复</span>
          </button>
          {showOverwrite && (
            <button
              onClick={() => setConfirmOverwrite(snap)}
              className="px-2.5 py-1.5 rounded text-xs bg-blue-600 text-white hover:bg-blue-700 transition-colors inline-flex items-center gap-1"
              title="覆盖"
            >
              <Replace className="w-3 h-3" />
              <span className="hidden desktop:inline">覆盖</span>
            </button>
          )}
          {showDelete && (
            <button
              onClick={() => setConfirmDelete(snap)}
              className="px-2.5 py-1.5 rounded text-xs bg-red-600 text-white hover:bg-red-700 transition-colors inline-flex items-center gap-1"
              title="删除"
            >
              <Trash2 className="w-3 h-3" />
              <span className="hidden desktop:inline">删除</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="备份管理"
      icon={<DatabaseBackup className="w-4 h-4" />}
      width="max-w-lg"
    >
      <div className="max-h-[70vh] overflow-y-auto">
        {/* 快照：自动栏位（3 个）+ 手动栏位（1 个） */}
        <div className="mb-6">
          <h3 className="text-sm font-medium mb-2 text-gray-700">快照管理</h3>
          {autoSnapshots.map((snap) => renderSnapshotItem(snap, false, false))}
          {Array.from({ length: autoEmptySlots }).map((_, i) => (
            <div
              key={`auto-empty-${i}`}
              className="p-3 border border-ink-200 rounded-lg mb-2 min-h-[70px] flex flex-col justify-center items-center bg-white"
            >
              <div className="flex items-center gap-1.5 text-sm text-gray-500">
                <Clock className="w-4 h-4 text-gray-400" />
                自动快照 {autoSnapshots.length + i + 1}
              </div>
            </div>
          ))}
          {manualSnapshots.map((snap) => renderSnapshotItem(snap, true, true))}
          {/* 手动空栏位：点击创建 */}
          {Array.from({ length: manualEmptySlots }).map((_, i) => (
            <button
              key={`manual-empty-${i}`}
              onClick={handleCreate}
              className="w-full p-3 border border-ink-200 rounded-lg mb-2 min-h-[70px] flex flex-col justify-center items-center cursor-pointer bg-white hover:bg-ink-50 transition-colors"
            >
              <div className="text-sm text-gray-500">手动快照</div>
              <div className="text-xs text-gray-500 mt-0.5">点击创建快照</div>
            </button>
          ))}
        </div>

        {/* 写入前备份：本地 / 服务器各一份，每次写入前自动生成 */}
        <div className="mb-2">
          <h3 className="text-sm font-medium mb-2 text-gray-700">回滚备份</h3>
          {(['local', 'server'] as const).map((key) => {
            const rec = key === 'local' ? localBackup : serverBackup;
            return (
              <div
                key={key}
                className="p-3 border border-ink-200 rounded-lg mb-2 bg-white flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-gray-700">
                    {key === 'local' ? '本地备份' : '服务器备份'}
                  </div>
                  <div className={`text-xs mt-0.5 ${rec ? 'text-gray-500' : 'text-gray-400'}`}>
                    {rec
                      ? `${formatTime(rec.savedAt)} · ${rec.data.students?.length ?? 0} 名学生 · ${rec.data.courses?.length ?? 0} 节课`
                      : '暂无'}
                  </div>
                </div>
                <button
                  onClick={() => setConfirmBackup(key)}
                  disabled={!rec || restoringBackup}
                  className="shrink-0 px-2.5 py-1.5 rounded text-xs bg-amber-600 text-white hover:bg-amber-700 transition-colors inline-flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <RefreshCw className="w-3 h-3" />
                  回滚
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* 恢复确认 */}
      <ConfirmDialog
        open={!!confirmRestore}
        type="warning"
        confirmText="恢复"
        message="确认用此快照覆盖当前数据吗？此操作可撤销。"
        onConfirm={() => {
          setConfirmRestore(null);
          handleRestore();
        }}
        onCancel={() => setConfirmRestore(null)}
      />

      {/* 覆盖确认 */}
      <ConfirmDialog
        open={!!confirmOverwrite}
        type="delete"
        confirmText="覆盖"
        message="确认用当前数据覆盖此快照吗？此操作不可撤销。"
        onConfirm={handleOverwrite}
        onCancel={() => setConfirmOverwrite(null)}
      />

      {/* 删除确认 */}
      <ConfirmDialog
        open={!!confirmDelete}
        type="delete"
        message="确认删除此快照吗？此操作不可撤销。"
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
      />

      {/* 回滚确认 */}
      <ConfirmDialog
        open={!!confirmBackup}
        type="warning"
        confirmText="回滚"
        message={`确认用${confirmBackup === 'local' ? '本地' : '服务器'}备份回滚当前数据吗？回滚前会把当前数据存入同一份备份，可再次回滚。`}
        onConfirm={handleRestoreBackup}
        onCancel={() => setConfirmBackup(null)}
      />
    </Modal>
  );
}
