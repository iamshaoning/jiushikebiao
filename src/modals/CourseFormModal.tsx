/**
 * 课程表单模态框
 *
 * 重写自课表 courseFormTemplate.js + courseFormEvents.js
 * 添加/编辑课程：日期/课型/学生选择/费用/时间/备注
 */
import { useState, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import Modal from '@/components/Modal';
import DatePicker from '@/components/DatePicker';
import RingTimeRange from '@/components/RingTimeRange';
import ConfirmDialog from '@/components/ConfirmDialog';
import { useStore } from '@/stores/useStore';
import { useToast } from '@/components/Toast';
import type { Course, Student, LessonType } from '@/lib/types';
import {
  createCourseObject,
  addCourse,
  updateCourse,
  calculateOneOnOneFee,
  sortStudents,
  checkMultiStudentSelection,
  type PasteConflict,
} from '@/lib/course';
import { findConflictingCourses } from '@/lib/conflict';
import { generateColor, generateId, formatAmount } from '@/lib/utils';
import { recordAddCourse, recordBatchAddCourses, recordUpdateCourse } from '@/lib/history';
import { ensureOnline } from '@/lib/data';
import { CalendarPlus, CircleDollarSign } from 'lucide-react';

interface CourseFormModalProps {
  open: boolean;
  onClose: () => void;
  date: string;
  /** 批量添加时的全部目标日期（单日时为 [date]） */
  dates?: string[];
  editCourse?: Course | null;
  /** 冲突回调：conflicts 为冲突课程，added 为批量添加中无冲突的课程（解决后一并添加） */
  onConflict: (conflicts: PasteConflict[], added: Course[]) => void;
}

export default function CourseFormModal({
  open,
  onClose,
  date,
  dates,
  editCourse,
  onConflict,
}: CourseFormModalProps) {
  const students = useStore((s) => s.students);
  const courses = useStore((s) => s.courses);
  const toast = useToast();
  const isEdit = !!editCourse;
  // 批量添加：非编辑模式且 dates 长度 > 1
  const isBatchAdd = !isEdit && (dates?.length ?? 0) > 1;
  const batchDates = isBatchAdd ? dates! : [];

  // 表单状态
  const [formDate, setFormDate] = useState(date);
  const [lessonType, setLessonType] = useState<LessonType>('一对一');
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [startTime, setStartTime] = useState('08:00');
  const [duration, setDuration] = useState(120);
  const [fee, setFee] = useState<number>(0);
  const [feeFocused, setFeeFocused] = useState(false);
  const [feeOverflow, setFeeOverflow] = useState(0);
  const feeEditRef = useRef<HTMLSpanElement>(null);
  const feeViewportRef = useRef<HTMLDivElement>(null);
  const feeEditingRef = useRef(false);
  const cancelFeeEditRef = useRef(false);
  // 冻结课程手动输入值：学生姓名（多个用空格/逗号/顿号分隔）、机构、年级
  const [manualNames, setManualNames] = useState('');
  const [manualOrg, setManualOrg] = useState('');
  const [manualGrade, setManualGrade] = useState('');
  // 冻结课程提交前的同名关联询问：linkableNames 为存在同名学生的姓名，submit 决定是否关联后继续提交
  const [linkConfirm, setLinkConfirm] = useState<{
    linkableNames: string[];
    submit: (link: boolean) => void;
  } | null>(null);

  // 是否为冻结课程编辑：进入手动输入模式，可纠错冻结数据
  const isFrozenEdit = isEdit && !!editCourse?.frozen;
  // 一对一课时费自动计算；多人课与冻结课程可手动修改费用
  const feeEditable = lessonType !== '一对一' || isFrozenEdit;

  // 初始化/重置表单
  useEffect(() => {
    if (!open) return;
    feeEditingRef.current = false;
    cancelFeeEditRef.current = false;
    setFeeFocused(false);
    if (editCourse) {
      setFormDate(editCourse.date);
      setLessonType(editCourse.lessonType);
      setSelectedStudentIds(editCourse.studentIds || []);
      setStartTime(editCourse.startTime);
      setDuration(editCourse.duration);
      setFee(editCourse.fees[0] ?? 0);
      setManualNames((editCourse.studentNames || []).join('、'));
      setManualOrg(editCourse.organizations?.[0] ?? '');
      setManualGrade(editCourse.grades?.[0] ?? '');
    } else {
      setFormDate(date);
      setLessonType('一对一');
      setSelectedStudentIds([]);
      setStartTime('08:00');
      setDuration(120);
      setFee(0);
      setManualNames('');
      setManualOrg('');
      setManualGrade('');
    }
  }, [open, editCourse, date]);

  // 排序后的学生列表
  const sortedStudents = useMemo(() => sortStudents(students), [students]);

  // 开始时间 + 时长超过 24:00 时，自动将时长截断为当天剩余时间，以便正确计算费用
  useEffect(() => {
    const parts = startTime.split(':');
    if (parts.length < 2) return;
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    if (isNaN(h) || isNaN(m)) return;
    const startMins = h * 60 + m;
    if (startMins + duration > 24 * 60) {
      setDuration(24 * 60 - startMins);
    }
  }, [startTime, duration]);

  // 费用展示与原地编辑（仅多人课 / 冻结课程可编辑，直接在大号数字上改，不切换输入框样式）
  const formatFeeNumber = (value: number) => formatAmount(value);
  // 整数部分超过 4 位时，显示区域收窄为 4 位并启用滚动；4 位以内允许完整显示至两位小数
  const feeLongInteger = Math.abs(Math.trunc(Number.isFinite(fee) ? fee : 0)) >= 10000;
  const resetFeeNode = (value: number) => {
    if (feeEditRef.current) feeEditRef.current.textContent = formatFeeNumber(value);
  };
  const selectAllFee = () => {
    const el = feeEditRef.current;
    if (!el) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  };
  /** 编辑时让光标保持可见（金额超出 4 位数显示区域时横向滚动） */
  const ensureFeeCaretVisible = () => {
    const vp = feeViewportRef.current;
    const sel = window.getSelection();
    if (!vp || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0).cloneRange();
    range.collapse(false);
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    const vpRect = vp.getBoundingClientRect();
    if (rect.right > vpRect.right - 2) vp.scrollLeft += rect.right - vpRect.right + 2;
    else if (rect.left < vpRect.left + 2) vp.scrollLeft -= vpRect.left - rect.left + 2;
  };
  /** 输入限制：只允许数字与一个小数点，小数最多两位 */
  const sanitizeFeeText = (raw: string) => {
    let out = raw.replace(/[^\d.]/g, '');
    const dot = out.indexOf('.');
    if (dot !== -1) {
      out = out.slice(0, dot + 1) + out.slice(dot + 1).replace(/\./g, '').slice(0, 2);
    }
    return out;
  };
  const handleFeeInput = () => {
    const el = feeEditRef.current;
    if (!el) return;
    const raw = el.innerText || '';
    const clean = sanitizeFeeText(raw);
    if (clean !== raw) {
      el.textContent = clean;
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    requestAnimationFrame(ensureFeeCaretVisible);
  };
  const handleFeeFocus = () => {
    feeEditingRef.current = true;
    cancelFeeEditRef.current = false;
    setFeeFocused(true);
    selectAllFee();
    // 鼠标点击时浏览器会在 focus 之后重设光标位置，下一帧再全选一次
    requestAnimationFrame(selectAllFee);
  };
  const commitFeeEdit = () => {
    const el = feeEditRef.current;
    if (!el) return;
    const parsed = parseFloat((el.innerText || '').replace(/[^\d.]/g, ''));
    const next = Number.isFinite(parsed) && parsed >= 0 ? parsed : fee;
    feeEditingRef.current = false;
    if (next !== fee) setFee(next);
    resetFeeNode(next);
    if (feeViewportRef.current) feeViewportRef.current.scrollLeft = 0;
  };
  const handleFeeBlur = () => {
    setFeeFocused(false);
    if (cancelFeeEditRef.current) {
      cancelFeeEditRef.current = false;
      feeEditingRef.current = false;
      resetFeeNode(fee);
      if (feeViewportRef.current) feeViewportRef.current.scrollLeft = 0;
      return;
    }
    commitFeeEdit();
  };
  const handleFeeKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      feeEditRef.current?.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelFeeEditRef.current = true;
      feeEditRef.current?.blur();
    }
  };

  // 非编辑状态下保持金额文本与 state 同步，并测量是否超出 4 位数显示宽度
  useLayoutEffect(() => {
    if (!feeEditingRef.current) resetFeeNode(fee);
    const vp = feeViewportRef.current;
    const el = feeEditRef.current;
    if (!vp || !el) {
      setFeeOverflow(0);
      return;
    }
    const diff = vp.scrollWidth - vp.clientWidth;
    setFeeOverflow(diff > 1 ? diff : 0);
  }, [fee, feeFocused, feeEditable, open, lessonType]);

  // 一对一费用自动计算
  useEffect(() => {
    // 冻结课程：费用手动输入，不自动重算
    if (editCourse?.frozen) return;
    if (lessonType === '一对一' && selectedStudentIds.length > 0) {
      const student = students.find((s) => s.id === selectedStudentIds[0]);
      if (student) {
        setFee(calculateOneOnOneFee(student, duration));
      }
    }
  }, [lessonType, selectedStudentIds, duration, students]);

  // 学生选择
  const toggleStudent = (student: Student) => {
    if (lessonType === '一对一') {
      const isReselect = selectedStudentIds[0] === student.id;
      setSelectedStudentIds([student.id]);
      // 新选择学生时，同步套用其预设的基础时长（课时费随之按比例重算）
      if (!isReselect) {
        const baseDuration = student.fees?.['一对一_duration'];
        setDuration(baseDuration && baseDuration > 0 ? baseDuration : 120);
      }
    } else {
      // 多人课：检查同机构同年级
      const selected = students.filter((s) => selectedStudentIds.includes(s.id));
      if (!selectedStudentIds.includes(student.id)) {
        const { organizationMatch, gradeMatch } = checkMultiStudentSelection(selected, student);
        if (!organizationMatch) {
          toast.warning('多人课只能选择同一机构的学生');
          return;
        }
        if (!gradeMatch) {
          toast.warning('多人课只能选择同一年级的学生');
          return;
        }
      }
      setSelectedStudentIds((prev) =>
        prev.includes(student.id)
          ? prev.filter((id) => id !== student.id)
          : [...prev, student.id],
      );
    }
  };

  // 所选学生的机构/年级汇总（去重展示，仅用于只读展示）
  const selectedStudentsInfo = useMemo(() => {
    const sel = students.filter((s) => selectedStudentIds.includes(s.id));
    const orgs = [...new Set(sel.map((s) => s.organization).filter(Boolean))];
    const grades = [...new Set(sel.map((s) => s.grade).filter(Boolean))];
    return {
      orgs: orgs.join('、'),
      grades: grades.join('、'),
    };
  }, [students, selectedStudentIds]);

  // 提交表单（支持单日/批量多日添加）
  const handleSubmit = () => {
    if (!ensureOnline(isEdit ? '修改课程' : '添加课程')) return;
    // 冻结课程编辑：手动输入模式，不校验学生选择
    if (!isFrozenEdit && selectedStudentIds.length === 0) {
      toast.warning('请选择学生');
      return;
    }
    if (!startTime) {
      toast.warning('请选择开始时间');
      return;
    }

    const selectedStudents = students.filter((s) => selectedStudentIds.includes(s.id));

    // 批量添加：为每个日期创建课程，检查冲突
    if (isBatchAdd) {
      const coursesToAdd: Course[] = [];
      const conflicts: PasteConflict[] = [];

      batchDates.forEach((d) => {
        const courseData = createCourseObject(
          {
            date: d,
            lessonType,
            startTime,
            duration,
            studentIds: selectedStudentIds,
            fees: lessonType === '一对一' ? undefined : [fee],
          },
          selectedStudents,
        );

        // 检查与已有课程的冲突（排除自身，但批量添加都是新的）
        const targetDateCourses = courses.filter((c) => c.date === d);
        const conflictingCourses = findConflictingCourses(courseData, targetDateCourses);

        if (conflictingCourses.length > 0) {
          conflicts.push({ newCourse: courseData, conflictingCourses });
        } else {
          // 检查与已加入队列的课程冲突（同日期）
          const hasQueueConflict = coursesToAdd.some(
            (added) => added.date === d && findConflictingCourses(courseData, [added]).length > 0,
          );
          if (!hasQueueConflict) {
            coursesToAdd.push(courseData);
          }
        }
      });

      if (conflicts.length > 0) {
        // 无冲突的课程随回调一并传递，由冲突解决流程统一提交，避免被静默丢弃
        onConflict(conflicts, coursesToAdd);
        return;
      }

      // 无冲突：批量添加
      if (coursesToAdd.length > 0) {
        useStore.getState().mutateData((draft) => {
          draft.courses.push(...coursesToAdd);
        });
        recordBatchAddCourses(coursesToAdd);
        toast.success(`批量添加 ${coursesToAdd.length} 节课程成功`);
      }
      onClose();
      return;
    }

    // 冻结课程编辑：所有字段手动输入，更新冻结课程（纠错冻结数据）
    if (isFrozenEdit) {
      if (!formDate) {
        toast.warning('请选择日期');
        return;
      }
      if (!startTime) {
        toast.warning('请选择开始时间');
        return;
      }
      const names = manualNames
        .split(/[\s,，、]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (names.length === 0) {
        toast.warning('请输入学生姓名');
        return;
      }
      if (lessonType === '一对一' && names.length > 1) {
        toast.warning('一对一课程只能输入一位学生姓名');
        return;
      }

      // 提交动作：link 为 true 时，同名学生复用其 ID（统计并入现有学生）；否则使用虚拟 ID（统计独立）
      const doSubmit = (link: boolean) => {
        const count = names.length;
        const frozenId = isEdit && editCourse ? editCourse.id : generateId();
        const now = new Date().toISOString();
        const studentIds = names.map((name, idx) => {
          const matched = link ? students.find((s) => s.name === name) : undefined;
          return matched ? matched.id : `frozen:${frozenId}:${idx}`;
        });
        const frozenCourse: Course = {
          id: frozenId,
          date: formDate,
          lessonType,
          startTime,
          duration,
          fees: Array(count).fill(fee),
          studentIds,
          studentNames: names,
          organizations: Array(count).fill(manualOrg),
          grades: Array(count).fill(manualGrade),
          colors: names.map(() => generateColor(manualOrg || '未分配', 'organization')),
          frozen: true,
          createdAt: isEdit && editCourse ? editCourse.createdAt : now,
          updatedAt: now,
        };

        // 检查冲突
        const otherCourses = courses.filter((c) => c.id !== frozenCourse.id);
        const conflicts = findConflictingCourses(frozenCourse, otherCourses);
        if (conflicts.length > 0) {
          onConflict([{ newCourse: frozenCourse, conflictingCourses: conflicts }], []);
          return;
        }

        if (isEdit && editCourse) {
          updateCourse(frozenCourse);
          recordUpdateCourse(editCourse, frozenCourse);
          toast.success('课程已更新');
        } else {
          addCourse(frozenCourse);
          recordAddCourse(frozenCourse);
          toast.success('课程已添加');
        }
        onClose();
      };

      // 存在同名学生时先询问是否关联到现有学生（减少统计人数虚增）
      const linkable = [...new Set(names.filter((n) => students.some((s) => s.name === n)))];
      if (linkable.length > 0) {
        setLinkConfirm({ linkableNames: linkable, submit: doSubmit });
        return;
      }
      doSubmit(false);
      return;
    }

    // 单日添加/编辑
    if (!formDate) {
      toast.warning('请选择日期');
      return;
    }

    const courseData = createCourseObject(
      {
        date: formDate,
        lessonType,
        startTime,
        duration,
        studentIds: selectedStudentIds,
        fees: lessonType === '一对一' ? undefined : [fee],
      },
      selectedStudents,
    );

    if (isEdit && editCourse) {
      courseData.id = editCourse.id;
      courseData.createdAt = editCourse.createdAt;
    }

    // 检查冲突
    const otherCourses = courses.filter((c) => c.id !== courseData.id);
    const conflicts = findConflictingCourses(courseData, otherCourses);

    if (conflicts.length > 0) {
      onConflict([{ newCourse: courseData, conflictingCourses: conflicts }], []);
      return;
    }

    // 无冲突：直接添加/更新
    if (isEdit) {
      updateCourse(courseData);
      recordUpdateCourse(editCourse!, courseData);
      toast.success('课程已更新');
    } else {
      addCourse(courseData);
      recordAddCourse(courseData);
      toast.success('课程已添加');
    }
    onClose();
  };

  return (
    <>
    <Modal
      open={open}
      onClose={onClose}
      title={isFrozenEdit ? '冻结课程（纠错）' : isEdit ? '编辑课程' : isBatchAdd ? `批量添加课程（${batchDates.length}天）` : '添加课程'}
      icon={<CalendarPlus className="w-4 h-4" />}
      width="max-w-lg"
      footer={
        <>
          <button onClick={onClose} className="btn-secondary">
            取消
          </button>
          <button onClick={handleSubmit} className="btn-primary">
            {isEdit ? '保存' : isBatchAdd ? `批量添加` : '添加'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {/* 日期 / 批量日期 */}
        <div>
          <label className="block text-xs text-gray-500 mb-1.5">
            {isBatchAdd ? `批量添加到 ${batchDates.length} 个日期` : '日期'}
          </label>
          {isBatchAdd ? (
            <div className="px-3 py-2 rounded-lg border border-ink-200 bg-[var(--bg-content)] text-sm text-gray-600 max-h-24 overflow-y-auto">
              {[...batchDates].sort().map((d) => (
                <span key={d} className="inline-block mr-2 mb-1 px-2 py-0.5 rounded bg-ink-100 text-ink-700 text-xs">
                  {d}
                </span>
              ))}
            </div>
          ) : (
            <DatePicker value={formDate} onChange={setFormDate} className="w-full" />
          )}
        </div>

        {/* 课型 */}
        <div>
          <label className="block text-xs text-gray-500 mb-1.5">课型</label>
          <div className="flex gap-1 p-1 rounded-lg bg-ink-50">
            {(['一对一', '多人课'] as LessonType[]).map((lt) => (
              <button
                key={lt}
                type="button"
                onClick={() => {
                  setLessonType(lt);
                  setSelectedStudentIds([]);
                }}
                className={`flex-1 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                  lessonType === lt
                    ? 'bg-white text-ink shadow-soft'
                    : 'text-gray-500'
                }`}
              >
                {lt}
              </button>
            ))}
          </div>
        </div>

        {/* 学生（冻结模式：手动输入姓名；普通模式：点击选择） */}
        <div>
          <label className="block text-xs text-gray-500 mb-1.5">
            {isFrozenEdit
              ? lessonType === '一对一'
                ? '学生姓名（仅一位）'
                : '学生姓名（多位，用空格、逗号或顿号分隔）'
              : lessonType === '一对一'
              ? '点击选择一位学生'
              : '点击可选多位学生（同机构同年级）'}
          </label>
          {isFrozenEdit ? (
            <input
              value={manualNames}
              onChange={(e) => setManualNames(e.target.value)}
              placeholder={lessonType === '一对一' ? '输入学生姓名' : '如：张三、李四、王五'}
              className="input-field"
            />
          ) : sortedStudents.length === 0 ? (
            <div className="text-sm p-3 border rounded-md text-gray-500 border-ink-200 bg-[var(--bg-content)]">
              暂无学生，请先添加学生
            </div>
          ) : (
            <div className="border rounded-md p-3 max-h-32 overflow-y-auto border-ink-200 bg-[var(--bg-content)]">
              <div className="flex flex-wrap gap-2">
                {sortedStudents.map((student) => {
                  const color = generateColor(student.organization);
                  const isSelected = selectedStudentIds.includes(student.id);
                  return (
                    <button
                      key={student.id}
                      type="button"
                      onClick={() => toggleStudent(student)}
                      className="px-3 py-1 rounded-full text-sm border-2 transition-[transform,border-color] duration-[var(--motion-fast)]"
                      style={{
                        borderColor: color,
                        color: isSelected ? '#fff' : color,
                        backgroundColor: isSelected ? color : 'transparent',
                      }}
                    >
                      {student.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* 所选学生的机构/年级（普通课程只读展示；冻结模式手动输入） */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-gray-500 mb-1.5">机构</label>
            <input
              value={isFrozenEdit ? manualOrg : selectedStudentsInfo.orgs}
              onChange={(e) => setManualOrg(e.target.value)}
              disabled={!isFrozenEdit}
              placeholder="未设置"
              className={`input-field ${
                !isFrozenEdit ? 'bg-[var(--bg-content)] cursor-default opacity-70 border border-ink-200' : ''
              }`}
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1.5">年级</label>
            <input
              value={isFrozenEdit ? manualGrade : selectedStudentsInfo.grades}
              onChange={(e) => setManualGrade(e.target.value)}
              disabled={!isFrozenEdit}
              placeholder="未设置"
              className={`input-field ${
                !isFrozenEdit ? 'bg-[var(--bg-content)] cursor-default opacity-70 border border-ink-200' : ''
              }`}
            />
          </div>
        </div>

        {/* 上课时间（环形区间）与课时费同一行；按实际可用宽度自动换行，窄屏只要放得下就不折行。
            右侧费用做成与左卡等高的摘要卡片，避免右下方留白 */}
        <div className="flex flex-wrap items-stretch gap-3">
          <div className="flex w-fit shrink-0 flex-col">
            <label className="block text-xs text-gray-500 mb-1.5">上课时间</label>
            <RingTimeRange
              startTime={startTime}
              duration={duration}
              onChange={(t, d) => {
                setStartTime(t);
                setDuration(d);
              }}
            />
          </div>
          <div className="flex min-w-[140px] max-w-[184px] flex-1 flex-col">
            <label className="block text-xs text-gray-500 mb-1.5">
              {lessonType === '一对一' ? '课时费' : '总课时费'}
            </label>
            <div className="flex flex-1 items-center justify-center rounded-lg border border-ink-200 bg-[var(--bg-content)] px-4 py-2.5 min-[480px]:flex-col min-[480px]:px-3 min-[480px]:py-3">
              <div className="flex items-center gap-3 min-[480px]:flex-col min-[480px]:gap-0">
                <div className="shrink-0 rounded-xl bg-amber-50 p-2.5 min-[480px]:mb-2">
                  <CircleDollarSign className="h-6 w-6 text-amber-500" />
                </div>
                <div className="flex flex-col items-start min-[480px]:items-center">
                  <div className="flex min-h-[38px] w-full items-center justify-center">
                    <div className="flex items-center px-1 font-num text-3xl font-bold leading-tight text-amber-500">
                      <span aria-hidden="true">¥</span>
                      <div
                        ref={feeViewportRef}
                        className={`no-scrollbar min-w-0 overflow-x-auto ${
                          feeLongInteger ? 'max-w-[4.6ch]' : 'max-w-[7.1ch]'
                        }`}
                      >
                        <span
                          ref={feeEditRef}
                          contentEditable={feeEditable}
                          suppressContentEditableWarning
                          spellCheck={false}
                          inputMode={feeEditable ? 'decimal' : undefined}
                          role={feeEditable ? 'textbox' : undefined}
                          title={
                            feeEditable
                              ? `点击可直接修改${lessonType === '一对一' ? '课时费' : '总课时费'}`
                              : undefined
                          }
                          aria-label={
                            feeEditable
                              ? lessonType === '一对一'
                                ? '手动输入课时费'
                                : '手动输入总课时费'
                              : '课时费'
                          }
                          onFocus={feeEditable ? handleFeeFocus : undefined}
                          onBlur={feeEditable ? handleFeeBlur : undefined}
                          onInput={feeEditable ? handleFeeInput : undefined}
                          onKeyDown={feeEditable ? handleFeeKeyDown : undefined}
                          className={`inline-block whitespace-nowrap align-middle outline-none ${
                            feeEditable ? 'min-w-[1ch] cursor-text caret-amber-500' : ''
                          } ${feeOverflow > 0 && !feeFocused ? 'marquee-run' : ''}`}
                          style={
                            feeOverflow > 0 && !feeFocused
                              ? ({
                                  '--marquee-shift': `-${feeOverflow}px`,
                                  '--marquee-duration': `${Math.max(4, Math.round(feeOverflow / 22))}s`,
                                } as CSSProperties)
                              : undefined
                          }
                        >
                          {formatFeeNumber(fee)}
                        </span>
                      </div>
                    </div>
                  </div>
                  {/* 始终保留提示行高度（一对一隐藏），切换课型时图标与金额位置不抖动 */}
                  <div
                    aria-hidden={!feeEditable}
                    className={`mt-1 w-full text-left text-[11px] leading-4 min-[480px]:text-center ${
                      feeEditable ? 'text-gray-400' : 'invisible select-none'
                    }`}
                  >
                    点击金额可修改
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Modal>

    {/* 冻结课程：手输姓名存在同名学生时，询问是否关联到现有学生 */}
    <ConfirmDialog
      open={!!linkConfirm}
      type="confirm"
      confirmText="关联"
      cancelText="不关联"
      message={
        <span>
          以下姓名已存在同名学生，是否关联到现有学生？
          <span className="mt-2 block space-y-1.5">
            {linkConfirm?.linkableNames.map((n) => {
              const s = students.find((x) => x.name === n);
              const nameColor = generateColor(n);
              const orgColor = generateColor(s?.organization || '未分配', 'organization');
              const gradeColor = generateColor(s?.grade || '未设置', 'grade');
              const tagCls = 'px-2 py-0.5 text-xs font-medium rounded-full whitespace-nowrap';
              return (
                <span key={n} className="flex justify-center items-center gap-1.5">
                  <span
                    className={tagCls}
                    style={{ backgroundColor: `color-mix(in srgb, ${nameColor} 15%, transparent)`, color: nameColor }}
                  >
                    {n}
                  </span>
                  <span
                    className={tagCls}
                    style={{ backgroundColor: `color-mix(in srgb, ${orgColor} 15%, transparent)`, color: orgColor }}
                  >
                    {s?.organization || '未分配'}
                  </span>
                  <span
                    className={tagCls}
                    style={{ backgroundColor: `color-mix(in srgb, ${gradeColor} 15%, transparent)`, color: gradeColor }}
                  >
                    {s?.grade || '未设置'}
                  </span>
                </span>
              );
            })}
          </span>
          关联后并入现有学生；不关联记为独立学生。
        </span>
      }
      onConfirm={() => {
        linkConfirm?.submit(true);
        setLinkConfirm(null);
      }}
      onCancel={() => {
        linkConfirm?.submit(false);
        setLinkConfirm(null);
      }}
    />
    </>
  );
}
