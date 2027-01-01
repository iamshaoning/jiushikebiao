/**
 * 备份服务
 *
 * 重写自课表 snapshotUtils.js
 * localStorage key `coursemanagerSnapshots`，按 userId 隔离
 * 配额：auto 最多3、manual 最多1
 * 恢复时记录历史 + 同步服务器
 */
import { useStore } from '@/stores/useStore';
import type { AppState, Snapshot, SnapshotType } from './types';
import { generateId } from './utils';
import { recordRestoreSnapshot } from './history';
import { saveImmediate, isOffline } from './data';
import { useToastStore } from '@/components/Toast';

const STORAGE_KEY = 'coursemanagerSnapshots';
const AUTO_SNAPSHOT_INTERVAL = 15 * 60 * 1000; // 15分钟

/* ---------- 配额 ---------- */
/** 各类型备份保留数量（UI 空栏位数量同样以此为基准） */
export const BACKUP_QUOTA: Record<SnapshotType, number> = {
  auto: 3,
  manual: 1,
};

/* ---------- 存储读写 ---------- */

function getAllSnapshots(): Snapshot[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as Snapshot[];
  } catch {
    return [];
  }
}

function saveAllSnapshots(all: Snapshot[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch (e) {
    console.error('保存备份失败:', e);
  }
}

function getCurrentUserId(): string | null {
  return useStore.getState().user?.id || null;
}

function clone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj));
}

/* ---------- 备份操作 ---------- */

/** 创建备份 */
export function createSnapshot(type: SnapshotType, label?: string): Snapshot | null {
  const userId = getCurrentUserId();
  if (!userId) return null;

  // 离线限制：手动备份提示，自动备份静默跳过
  if (isOffline()) {
    if (type === 'manual') {
      useToastStore.getState().push('warning', '当前处于离线状态，仅可查看数据，无法修改');
    }
    return null;
  }

  const data = useStore.getState().getData();
  if (!data) return null;

  // 校验数据归属
  if (data.userid && data.userid !== userId) return null;

  const snapshot: Snapshot = {
    id: generateId(),
    type,
    data: clone(data),
    createdAt: Date.now(),
    userid: userId,
    label,
  };

  let all = getAllSnapshots();
  // 按类型分组，应用配额
  const mySnapshots = all.filter((s) => s.userid === userId);
  const otherSnapshots = all.filter((s) => s.userid !== userId);
  const sameType = mySnapshots.filter((s) => s.type === type);
  sameType.unshift(snapshot);
  const trimmed = sameType.slice(0, BACKUP_QUOTA[type]);
  const otherTypes = mySnapshots.filter((s) => s.type !== type);
  all = [...otherSnapshots, ...otherTypes, ...trimmed];
  saveAllSnapshots(all);

  return snapshot;
}

/** 列出当前用户备份（按时间倒序），并清理配额收紧后遗留的超额旧备份 */
export function listSnapshots(userId?: string): Snapshot[] {
  const uid = userId || getCurrentUserId();
  if (!uid) return [];
  const mine = getAllSnapshots()
    .filter((s) => s.userid === uid)
    .sort((a, b) => b.createdAt - a.createdAt);

  // 历史数据可能超出当前配额（如手动备份由 3 个收紧为 1 个）：按类型保留最新的若干条，其余丢弃
  const counts: Record<SnapshotType, number> = { auto: 0, manual: 0 };
  const kept: Snapshot[] = [];
  const dropped: string[] = [];
  for (const s of mine) {
    if (counts[s.type] < BACKUP_QUOTA[s.type]) {
      counts[s.type] += 1;
      kept.push(s);
    } else {
      dropped.push(s.id);
    }
  }
  if (dropped.length) {
    saveAllSnapshots(getAllSnapshots().filter((s) => !dropped.includes(s.id)));
  }
  return kept;
}

/** 恢复备份 */
export async function restoreSnapshot(id: string): Promise<boolean> {
  const userId = getCurrentUserId();
  if (!userId) return false;

  // 离线限制
  if (isOffline()) {
    useToastStore.getState().push('warning', '当前处于离线状态，仅可查看数据，无法修改');
    return false;
  }

  const all = getAllSnapshots();
  const snapshot = all.find((s) => s.id === id && s.userid === userId);
  if (!snapshot) return false;

  // 保存恢复前的当前数据
  const previousData = clone(useStore.getState().getData());
  // 备份数据（深拷贝，更新 lastupdated）
  const snapshotData = clone(snapshot.data);
  snapshotData.lastupdated = Date.now();

  // 记录到历史
  const snapshotDate = new Date(snapshot.createdAt).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const typeLabels: Record<SnapshotType, string> = {
    auto: '自动',
    manual: '手动',
  };
  recordRestoreSnapshot(previousData, snapshotData, {
    snapshotType: typeLabels[snapshot.type],
    snapshotDate,
  });

  // 替换数据：全面恢复系统当前状态（含 userid、升级计划与执行记录；旧备份无升级字段时视为无）
  useStore.getState().replaceData({
    students: snapshotData.students || [],
    courses: snapshotData.courses || [],
    organizations: snapshotData.organizations || [],
    grades: snapshotData.grades || [],
    organizationColors: snapshotData.organizationColors || {},
    gradeColors: snapshotData.gradeColors || {},
    lastupdated: snapshotData.lastupdated,
    userid: snapshotData.userid,
    upgradePlan: snapshotData.upgradePlan ?? null,
    lastUpgrade: snapshotData.lastUpgrade ?? null,
  });

  // 立即同步服务器
  try {
    await saveImmediate();
  } catch (e) {
    console.error('备份恢复后同步失败:', e);
  }

  return true;
}

/** 删除备份 */
export function deleteSnapshot(id: string): boolean {
  const userId = getCurrentUserId();
  if (!userId) return false;

  // 离线限制
  if (isOffline()) {
    useToastStore.getState().push('warning', '当前处于离线状态，仅可查看数据，无法修改');
    return false;
  }

  const all = getAllSnapshots();
  const idx = all.findIndex((s) => s.id === id && s.userid === userId);
  if (idx === -1) return false;
  all.splice(idx, 1);
  saveAllSnapshots(all);
  return true;
}

/* ---------- 自动备份定时器 ---------- */

let autoTimer: ReturnType<typeof setInterval> | null = null;

/** 启动自动备份定时器（15分钟），返回清理函数 */
export function startAutoSnapshotTimer(): () => void {
  stopAutoSnapshotTimer();
  autoTimer = setInterval(() => {
    createSnapshot('auto');
  }, AUTO_SNAPSHOT_INTERVAL);
  return stopAutoSnapshotTimer;
}

/** 停止自动备份定时器 */
export function stopAutoSnapshotTimer(): void {
  if (autoTimer) {
    clearInterval(autoTimer);
    autoTimer = null;
  }
}
