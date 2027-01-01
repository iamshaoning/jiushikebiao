/**
 * 费用统计页面
 *
 * 布局：控制栏（标题 + 当前范围 + 筛选）→ 概览 KPI（含课型结构）→ 机构维度 → 课型维度 → 学生维度
 * 交互：课节数点击查看明细、学生表搜索与表头排序、窄屏课型 Tab 切换、导出 HTML
 */
import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '@/stores/useStore';
import { useToast } from '@/components/Toast';
import CustomSelect from '@/components/CustomSelect';
import Modal from '@/components/Modal';
import ConfirmDialog from '@/components/ConfirmDialog';
import PieChart, { type PieChartData } from '@/components/PieChart';
import PageLoading from '@/components/PageLoading';
import {
  calculateStats,
  filterCoursesForDetail,
  type StatFilters,
  type DetailFilter,
  type DetailedStatItem,
} from '@/lib/statistics';
import { exportStatsHTML } from '@/lib/export';
import { generateColor, scrollMainToTop } from '@/lib/utils';
import ScrollHelperButton from '@/components/ScrollHelperButton';
import {
  Download,
  ChevronLeft,
  ChevronRight,
  CalendarCheck,
  CalendarPlus,
  CircleDollarSign,
  UsersRound,
  List,
  Layers,
  Building2,
  Search,
  X,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
} from 'lucide-react';

/** 多人课固定标识色（与详情弹窗统计标签保持一致） */
const GROUP_LESSON_COLOR = '#B03A5E';

/** 金额格式化 */
function formatFee(value: number): string {
  return `¥${Math.round(value).toLocaleString()}`;
}

/** 学生表可排序字段 */
type StudentSortKey = 'name' | 'organization' | 'grade' | 'courseCount' | 'totalFee';

export default function Statistics() {
  const courses = useStore((s) => s.courses);
  const dataLoaded = useStore((s) => s.dataLoaded);
  const organizations = useStore((s) => s.organizations);
  const organizationColors = useStore((s) => s.organizationColors);
  const gradeColors = useStore((s) => s.gradeColors);
  const toast = useToast();

  // 默认筛选当前年月（懒初始化，避免模块级常量跨天失效）
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [month, setMonth] = useState<number | 'all'>(() => new Date().getMonth());
  const [orgFilter, setOrgFilter] = useState('');

  // 课程详情弹窗筛选条件
  const [detailFilter, setDetailFilter] = useState<DetailFilter | null>(null);
  // 导出确认弹窗
  const [exportConfirm, setExportConfirm] = useState(false);
  // 学生表搜索与排序（仅影响展示，不影响统计口径）
  const [studentSearch, setStudentSearch] = useState('');
  const [studentSort, setStudentSort] = useState<{ key: StudentSortKey; dir: 'asc' | 'desc' }>({
    key: 'totalFee',
    dir: 'desc',
  });
  // 窄屏课型 Tab（桌面端两表并排，不使用该状态）
  const [lessonTab, setLessonTab] = useState<'一对一' | '多人课'>('一对一');
  // 机构环形图与表格联动高亮（机构名，null 表示无高亮）
  const [hoverOrg, setHoverOrg] = useState<string | null>(null);

  const filters: StatFilters = { year, month, organization: orgFilter };
  const stats = useMemo(
    () => calculateStats(courses, filters),
    [courses, year, month, orgFilter],
  );

  // 年月下拉选项：默认当前年前两年到后一年，若数据超出范围则自适应扩展
  const yearOptions = useMemo(() => {
    const currentYear = new Date().getFullYear();
    let minYear = currentYear - 2;
    let maxYear = currentYear + 1;
    for (const c of courses) {
      if (c.date) {
        const y = parseInt(c.date.substring(0, 4), 10);
        if (!isNaN(y)) {
          if (y < minYear) minYear = y;
          if (y > maxYear) maxYear = y;
        }
      }
    }
    const arr: { value: number; label: string }[] = [];
    for (let y = minYear; y <= maxYear; y++) {
      arr.push({ value: y, label: `${y}年` });
    }
    return arr;
  }, [courses]);

  const monthOptions = [
    { value: 'all' as const, label: '全年' },
    ...Array.from({ length: 12 }, (_, i) => ({ value: i as number, label: `${i + 1}月` })),
  ];

  const orgOptions = [
    { value: '', label: '全部机构' },
    ...organizations.map((o) => ({ value: o, label: o })),
  ];

  // 机构选择器固定宽度：等于「年份选择器 + 间距 + 月份选择器」的宽度，
  // 使其在窄屏换行后右边缘与月份选择器右边缘对齐（38 + 96 + 6 + 80 - 38 = 182）
  const ORG_SELECT_WIDTH = 182;

  // 月份切换
  const prevMonth = () => {
    if (month === 'all') {
      setYear(year - 1);
      return;
    }
    if (month === 0) {
      setYear(year - 1);
      setMonth(11);
    } else {
      setMonth(month - 1);
    }
  };
  const nextMonth = () => {
    if (month === 'all') {
      setYear(year + 1);
      return;
    }
    if (month === 11) {
      setYear(year + 1);
      setMonth(0);
    } else {
      setMonth(month + 1);
    }
  };

  const rangeLabel = `${year}年${month === 'all' ? '全年' : `${(month as number) + 1}月`}`;

  // 概览衍生指标（均由现有统计结果推导，不改变统计口径）
  const oneOnOneStat = stats.lessonTypeStats.find((s) => s.lessonType === '一对一');
  const groupStat = stats.lessonTypeStats.find((s) => s.lessonType === '多人课');
  const oneOnOneFee = oneOnOneStat?.totalFee ?? 0;
  const groupFee = groupStat?.totalFee ?? 0;
  const oneOnOnePct = stats.totalFee > 0 ? (oneOnOneFee / stats.totalFee) * 100 : 0;
  const groupPct = stats.totalFee > 0 ? (groupFee / stats.totalFee) * 100 : 0;
  const avgFeePerCourse = stats.totalCourses > 0 ? stats.totalFee / stats.totalCourses : 0;
  const avgFeePerStudent =
    stats.uniqueStudentCount > 0 ? stats.totalFee / stats.uniqueStudentCount : 0;

  // 饼图数据（按机构费用；图例信息由右侧机构表呈现，避免重复）
  const pieData: PieChartData[] = useMemo(
    () =>
      stats.orgStats.map((o) => ({
        label: o.organization,
        value: o.totalFee,
        color: organizationColors[o.organization] || generateColor(o.organization, 'organization'),
      })),
    [stats.orgStats, organizationColors],
  );

  // 环形图与机构表联动：悬停机构（来自色块或表格行）对应的统计项
  const hoveredOrgStat = hoverOrg
    ? stats.orgStats.find((o) => o.organization === hoverOrg)
    : undefined;
  const hoveredOrgPct =
    hoveredOrgStat && stats.totalFee > 0
      ? (hoveredOrgStat.totalFee / stats.totalFee) * 100
      : 0;

  // 机构表合计（按行求和，与表格展示保持一致）
  const orgTotals = useMemo(
    () =>
      stats.orgStats.reduce(
        (acc, o) => ({
          courses: acc.courses + o.courseCount,
          fee: acc.fee + o.totalFee,
          students: acc.students + o.studentCount,
        }),
        { courses: 0, fee: 0, students: 0 },
      ),
    [stats.orgStats],
  );

  // 一对一分布表行（重构为 org -> grade 排序）
  const oneOnOneRows = useMemo(() => {
    const orgMap: Record<string, { grade: string; item: DetailedStatItem }[]> = {};
    Object.entries(stats.detailedStats['一对一']).forEach(([grade, orgs]) => {
      Object.entries(orgs).forEach(([org, item]) => {
        if (item.courses === 0) return; // 过滤空行
        if (!orgMap[org]) orgMap[org] = [];
        orgMap[org].push({ grade, item });
      });
    });
    const rows: { org: string; grade: string; item: DetailedStatItem }[] = [];
    Object.keys(orgMap)
      .sort((a, b) => a.localeCompare(b))
      .forEach((org) => {
        orgMap[org].forEach(({ grade, item }) => rows.push({ org, grade, item }));
      });
    return rows;
  }, [stats.detailedStats]);

  // 多人课分布表行（重构为 org -> grade -> studentCount 排序）
  const groupRows = useMemo(() => {
    const orgMap: Record<string, { grade: string; studentCount: string; item: DetailedStatItem }[]> = {};
    Object.entries(stats.detailedStats['多人课']).forEach(([sc, gradeMap]) => {
      Object.entries(gradeMap).forEach(([grade, orgs]) => {
        Object.entries(orgs).forEach(([org, item]) => {
          if (item.courses === 0) return; // 过滤空行
          if (!orgMap[org]) orgMap[org] = [];
          orgMap[org].push({ grade, studentCount: sc, item });
        });
      });
    });
    const rows: { org: string; grade: string; studentCount: string; item: DetailedStatItem }[] = [];
    Object.keys(orgMap)
      .sort((a, b) => a.localeCompare(b))
      .forEach((org) => {
        orgMap[org]
          .sort((a, b) => parseInt(a.studentCount) - parseInt(b.studentCount))
          .forEach(({ grade, studentCount, item }) =>
            rows.push({ org, grade, studentCount, item }),
          );
      });
    return rows;
  }, [stats.detailedStats]);

  // 课型表合计
  const oneOnOneTotals = useMemo(
    () =>
      oneOnOneRows.reduce(
        (acc, r) => ({
          students: acc.students + r.item.studentCount,
          courses: acc.courses + r.item.courses,
          fee: acc.fee + r.item.fee,
        }),
        { students: 0, courses: 0, fee: 0 },
      ),
    [oneOnOneRows],
  );
  const groupTotals = useMemo(
    () =>
      groupRows.reduce(
        (acc, r) => ({
          students: acc.students + r.item.studentCount,
          courses: acc.courses + r.item.courses,
          fee: acc.fee + r.item.fee,
        }),
        { students: 0, courses: 0, fee: 0 },
      ),
    [groupRows],
  );

  // 窄屏课型 Tab：当前 Tab 对应表为空而另一表有数据时自动显示另一表，避免空白
  const effectiveLessonTab =
    lessonTab === '一对一' && oneOnOneRows.length === 0 && groupRows.length > 0
      ? '多人课'
      : lessonTab === '多人课' && groupRows.length === 0 && oneOnOneRows.length > 0
        ? '一对一'
        : lessonTab;

  // 学生表：搜索过滤 + 排序（不改变统计口径）
  const displayedStudentStats = useMemo(() => {
    const keyword = studentSearch.trim().toLowerCase();
    const list = keyword
      ? stats.studentStats.filter(
          (s) =>
            s.name.toLowerCase().includes(keyword) ||
            (s.organization || '').toLowerCase().includes(keyword) ||
            (s.grades.length > 0 ? s.grades : [s.grade]).some((g) =>
              (g || '').toLowerCase().includes(keyword),
            ),
        )
      : stats.studentStats;
    const dir = studentSort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (studentSort.key) {
        case 'name':
          return a.name.localeCompare(b.name, 'zh') * dir;
        case 'organization':
          return (a.organization || '').localeCompare(b.organization || '', 'zh') * dir;
        case 'grade':
          return (a.grades[0] || a.grade || '').localeCompare(
            b.grades[0] || b.grade || '',
            'zh',
          ) * dir;
        case 'courseCount':
          return (a.courseCount - b.courseCount) * dir;
        case 'totalFee':
          return (a.totalFee - b.totalFee) * dir;
        default:
          return 0;
      }
    });
  }, [stats.studentStats, studentSearch, studentSort]);

  const toggleStudentSort = (key: StudentSortKey) => {
    setStudentSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'courseCount' || key === 'totalFee' ? 'desc' : 'asc' },
    );
  };

  // 详情弹窗课程
  const detailCourses = useMemo(() => {
    if (!detailFilter) return [];
    return filterCoursesForDetail(courses, filters, detailFilter);
  }, [detailFilter, courses, year, month, orgFilter]);

  // 详情弹窗标题
  const detailTitle = useMemo(() => {
    if (!detailFilter) return '课节数详情';
    if (detailFilter.studentId) {
      // 从课程快照读取学生姓名，不依赖当前学生动态信息
      const first = detailCourses.find((c) => c.studentIds.includes(detailFilter.studentId!));
      if (first) {
        const idx = first.studentIds.indexOf(detailFilter.studentId!);
        const name = first.studentNames?.[idx];
        if (name) return `${name} 的课节详情`;
      }
      return '课节数详情';
    }
    const parts: string[] = [];
    if (detailFilter.org) parts.push(detailFilter.org);
    if (detailFilter.grade) parts.push(detailFilter.grade);
    if (detailFilter.lessonType) parts.push(detailFilter.lessonType);
    if (detailFilter.studentCount != null) parts.push(`${detailFilter.studentCount}人`);
    return parts.join(' · ') || '课节数详情';
  }, [detailFilter, detailCourses]);

  // 详情弹窗统计
  const detailStats = useMemo(() => {
    const oneOnOneCount = detailCourses.filter((c) => c.lessonType !== '多人课').length;
    const groupCount = detailCourses.filter((c) => c.lessonType === '多人课').length;
    const totalFee = detailCourses.reduce((sum, c) => {
      if (c.lessonType === '多人课' && c.fees[0] !== undefined) return sum + c.fees[0];
      if (c.fees && c.fees.length > 0) return sum + c.fees.reduce((s, f) => s + f, 0);
      return sum;
    }, 0);
    return { oneOnOneCount, groupCount, totalFee };
  }, [detailCourses]);

  // 辅助：获取机构色 / 年级色
  const getOrgColor = (org: string) =>
    organizationColors[org] || generateColor(org, 'organization');
  const getGradeColor = (grade: string) =>
    gradeColors[grade] || generateColor(grade, 'grade');

  // 渲染机构标签（超长名称在固定列宽内截断，避免溢出到相邻列）
  const renderOrgTag = (org: string) => {
    const color = getOrgColor(org);
    return (
      <span
        className="inline-flex items-center max-w-full px-2 py-1 text-xs font-medium rounded-full whitespace-nowrap"
        style={{ backgroundColor: `color-mix(in srgb, ${color} 20%, transparent)`, color }}
      >
        <span className="min-w-0 truncate">{org}</span>
      </span>
    );
  };
  // 渲染年级标签（超长名称截断）
  const renderGradeTag = (grade: string) => {
    const color = getGradeColor(grade);
    return (
      <span
        className="inline-flex items-center max-w-full px-2 py-1 text-xs font-medium rounded-full whitespace-nowrap"
        style={{ backgroundColor: `color-mix(in srgb, ${color} 20%, transparent)`, color }}
      >
        <span className="min-w-0 truncate">{grade}</span>
      </span>
    );
  };

  const handleExport = () => {
    if (stats.totalCourses === 0) {
      toast.warning('当前筛选无数据可导出');
      return;
    }
    setExportConfirm(true);
  };

  const performExport = () => {
    const orgLabel = orgFilter || '全部机构';
    exportStatsHTML(stats, rangeLabel, orgLabel, organizationColors, gradeColors);
    toast.success('已导出 HTML');
    setExportConfirm(false);
  };

  // 表头/单元格样式（仅水平边框，垂直边框由外层容器提供）
  // 所有列统一左对齐：配合固定列宽让各列内容间距均匀，避免右对齐数值列在左侧产生大小不一的空白
  const thCls =
    'px-3 py-2.5 text-left text-sm font-semibold text-gray-500 border-b border-ink-100';
  const thNumCls =
    'px-3 py-2.5 text-left text-sm font-semibold text-gray-500 border-b border-ink-100';
  const tdCls = 'px-3 py-3 text-sm text-gray-700 border-b border-ink-100';
  const tdNumCls = 'px-3 py-3 text-sm text-gray-700 font-num border-b border-ink-100';
  const tfootTdCls = 'px-3 py-3 text-sm font-semibold text-ink-700 border-t border-ink-100';
  const tfootTdNumCls =
    'px-3 py-3 text-sm font-semibold text-ink-700 font-num border-t border-ink-100';
  // 可点击课节数（查看明细）；左对齐列内用负左外边距抵消按钮内边距，使文字与表头对齐
  const courseLinkCls =
    'inline-flex items-center rounded-md px-2 py-0.5 -ml-2 font-medium cursor-pointer transition-colors hover:bg-ink-50';
  const courseLinkStyle = { color: 'var(--color-primary)' };

  // 学生表可排序表头
  const renderStudentSortTh = (
    label: string,
    key: StudentSortKey,
    align: 'left' | 'right' = 'left',
    hint?: string,
  ) => {
    const active = studentSort.key === key;
    const SortIcon = !active ? ArrowUpDown : studentSort.dir === 'asc' ? ArrowUp : ArrowDown;
    return (
      <th className={align === 'right' ? thNumCls : thCls}>
        <button
          type="button"
          onClick={() => toggleStudentSort(key)}
          title={hint}
          className={`inline-flex items-center gap-1 transition-colors hover:text-ink ${
            active ? 'text-ink' : ''
          }`}
        >
          {label}
          <SortIcon className={`w-3.5 h-3.5 shrink-0 ${active ? 'opacity-80' : 'opacity-35'}`} />
        </button>
      </th>
    );
  };

  // 数据未加载完成且本地为空时先显示加载态，避免闪一下「暂无数据」
  if (!dataLoaded && courses.length === 0) return <PageLoading label="正在加载统计数据…" />;

  return (
    <div className="space-y-5">
      {/* 控制栏：标题 + 当前范围 + 筛选 */}
      <div className="card p-4 desktop:p-5">
        <div className="flex flex-col desktop:flex-row desktop:items-center desktop:justify-between desktop:flex-wrap gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-bold text-ink-700">费用统计</h1>
            <p className="text-sm text-gray-500 mt-1.5 flex items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-ink-50 text-ink text-xs font-medium">
                {rangeLabel}
              </span>
              <span className="text-xs text-gray-400">·</span>
              <span className="text-xs">{orgFilter || '全部机构'}</span>
            </p>
          </div>

          {/* 筛选器：窄屏分两行（周期一行，机构+导出一行），桌面一行 */}
          <div className="flex items-center gap-1.5 desktop:gap-3 flex-wrap desktop:flex-nowrap">
            <button
              onClick={prevMonth}
              className="p-2 desktop:p-1.5 rounded-lg hover:bg-ink-50 shrink-0"
              aria-label="上一周期"
            >
              <ChevronLeft className="w-4 h-4 text-gray-500" />
            </button>
            <CustomSelect
              value={year}
              options={yearOptions}
              onChange={(v) => setYear(v as number)}
              className="w-24 shrink-0"
            />
            <CustomSelect
              value={month}
              options={monthOptions}
              onChange={(v) => setMonth(v as number | 'all')}
              className="w-20 shrink-0"
            />
            <button
              onClick={nextMonth}
              className="p-2 desktop:p-1.5 rounded-lg hover:bg-ink-50 shrink-0"
              aria-label="下一周期"
            >
              <ChevronRight className="w-4 h-4 text-gray-500" />
            </button>
            {/* 窄屏独占一行：左侧留出「上一周期」按钮的宽度与间距，使选择器左边缘与年份选择器对齐；桌面端由 contents 打回外层 */}
            <div className="basis-full pl-[38px] pr-4 flex items-center gap-1.5 desktop:pl-0 desktop:pr-0 desktop:basis-auto desktop:contents">
              <div className="shrink-0" style={{ width: ORG_SELECT_WIDTH }}>
                <CustomSelect
                  value={orgFilter}
                  options={orgOptions}
                  onChange={(v) => setOrgFilter(v as string)}
                  className="w-full"
                />
              </div>
              <button
                onClick={handleExport}
                className="btn-primary shrink-0 px-4"
                aria-label="导出统计"
              >
                <Download className="w-4 h-4" />
                导出
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 概览层：4 张 KPI 卡（含课型结构）
          注意：自定义 desktop 断点在构建 CSS 中排在 sm 之前，同属性会被 sm 覆盖，故此处用 lg 分 4 列 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="stat-card p-5 flex flex-col">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-sm font-medium mb-1 text-gray-500">总课时费</div>
              <p className="text-3xl font-bold font-num text-amber-500">
                {formatFee(stats.totalFee)}
              </p>
            </div>
            <div className="p-2 rounded-lg bg-amber-50">
              <CircleDollarSign className="w-5 h-5 text-amber-500" />
            </div>
          </div>
          <div className="mt-auto pt-3 border-t border-ink-100 text-xs text-gray-500">
            每节均价 <span className="font-num text-gray-700">{formatFee(avgFeePerCourse)}</span>
          </div>
        </div>

        <div className="stat-card p-5 flex flex-col">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-sm font-medium mb-1 text-gray-500">总课节数</div>
              <p className="text-3xl font-bold font-num text-ink-700">{stats.totalCourses}</p>
            </div>
            <div className="p-2 rounded-lg bg-ink-50">
              <CalendarCheck className="w-5 h-5 text-ink" />
            </div>
          </div>
          <div className="mt-auto pt-3 border-t border-ink-100 text-xs text-gray-500">
            一对一 <span className="font-num text-gray-700">{oneOnOneStat?.courseCount ?? 0}</span>{' '}
            节 · 多人课{' '}
            <span className="font-num text-gray-700">{groupStat?.courseCount ?? 0}</span> 节
          </div>
        </div>

        <div className="stat-card p-5 flex flex-col">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-sm font-medium mb-1 text-gray-500">学生人数</div>
              <p className="text-3xl font-bold font-num text-ink-300">
                {stats.uniqueStudentCount}
              </p>
            </div>
            <div className="p-2 rounded-lg bg-ink-50">
              <UsersRound className="w-5 h-5 text-ink-300" />
            </div>
          </div>
          <div className="mt-auto pt-3 border-t border-ink-100 text-xs text-gray-500">
            人均费用 <span className="font-num text-gray-700">{formatFee(avgFeePerStudent)}</span>
          </div>
        </div>

        <div className="stat-card p-5 flex flex-col">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-sm font-medium mb-1 text-gray-500">课型结构</div>
              <p className="text-3xl font-bold font-num text-ink-700">
                {oneOnOnePct.toFixed(0)}%
              </p>
            </div>
            <div className="p-2 rounded-lg bg-ink-50">
              <Layers className="w-5 h-5 text-ink" />
            </div>
          </div>
          <div className="mt-auto pt-3 border-t border-ink-100">
            <div className="flex h-2 rounded-full overflow-hidden bg-ink-50">
              <div
                style={{
                  width: `${oneOnOnePct}%`,
                  backgroundColor: 'var(--color-primary)',
                }}
              />
              <div style={{ width: `${groupPct}%`, backgroundColor: GROUP_LESSON_COLOR }} />
            </div>
            <div className="mt-2.5 space-y-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-gray-600">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: 'var(--color-primary)' }}
                  />
                  一对一
                </span>
                <span className="font-num text-gray-700">
                  {formatFee(oneOnOneFee)} · {oneOnOnePct.toFixed(0)}%
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-gray-600">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: GROUP_LESSON_COLOR }}
                  />
                  多人课
                </span>
                <span className="font-num text-gray-700">
                  {formatFee(groupFee)} · {groupPct.toFixed(0)}%
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {stats.totalCourses === 0 ? (
        <div className="card p-12 text-center">
          <div className="w-14 h-14 rounded-full bg-ink-50 flex items-center justify-center mx-auto mb-4">
            <CalendarPlus className="w-7 h-7 text-ink-300" />
          </div>
          <h2 className="font-display text-lg font-bold text-ink-700 mb-1">
            暂无数据
          </h2>
          <p className="text-sm text-gray-500 mb-4">
            {rangeLabel} 范围内没有课程记录
          </p>
          <Link to="/calendar" className="btn-primary">
            去添加课程
          </Link>
        </div>
      ) : (
        <>
          {/* 机构维度：左环形图 + 右机构明细表 */}
          <div className="card p-5">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-lg bg-ink-50 flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4 text-ink" />
                </span>
                <h2 className="font-display text-lg font-bold text-ink-700">机构维度</h2>
              </div>
              <span className="text-xs text-gray-500">共 {stats.orgStats.length} 家机构</span>
            </div>

            <div className="grid grid-cols-1 desktop:grid-cols-[260px_minmax(0,1fr)] gap-6 items-stretch">
              {/* 左：环形图（图例信息由右侧表格呈现，避免重复；与表格行联动高亮；随表格高度纵向居中） */}
              <div className="flex items-center justify-center">
                <PieChart
                  data={pieData}
                  showLegend={false}
                  activeLabel={hoverOrg}
                  onActiveLabelChange={setHoverOrg}
                  centerLabel={
                    hoveredOrgStat
                      ? `${hoveredOrgStat.organization} · ${hoveredOrgPct.toFixed(1)}%`
                      : '总费用'
                  }
                  centerValue={formatFee(
                    hoveredOrgStat ? hoveredOrgStat.totalFee : stats.totalFee,
                  )}
                />
              </div>

              {/* 右：机构详细数据表 */}
              <div className="min-w-0">
                <div className="rounded-lg overflow-hidden border border-ink-100">
                  <div className="overflow-x-auto">
                    <table
                      className="w-full min-w-[520px] border-separate border-spacing-0"
                      style={{ tableLayout: 'fixed' }}
                    >
                      <colgroup>
                        <col style={{ width: '21%' }} />
                        <col style={{ width: '16%' }} />
                        <col style={{ width: '18%' }} />
                        <col style={{ width: '16%' }} />
                        <col style={{ width: '29%' }} />
                      </colgroup>
                      <thead>
                        <tr className="bg-[var(--bg-content)]">
                          <th className={thCls}>机构名称</th>
                          <th className={thNumCls}>课节数</th>
                          <th className={thNumCls}>课时费</th>
                          <th className={thNumCls}>学生数</th>
                          <th className={thCls}>费用占比</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.orgStats.map((o) => {
                          const color = getOrgColor(o.organization);
                          const pct =
                            stats.totalFee > 0 ? (o.totalFee / stats.totalFee) * 100 : 0;
                          const isActive = hoverOrg === o.organization;
                          const isDimmed = hoverOrg !== null && !isActive;
                          return (
                            <tr
                              key={o.organization}
                              onMouseEnter={() => setHoverOrg(o.organization)}
                              onMouseLeave={() => setHoverOrg(null)}
                              className={`transition-[opacity,background-color] duration-200 ${
                                isActive
                                  ? 'bg-ink-50/45 [&>td]:border-t [&>td]:border-ink-100'
                                  : isDimmed
                                    ? 'opacity-40'
                                    : ''
                              }`}
                            >
                              <td
                                className={tdCls}
                                style={
                                  isActive
                                    ? { boxShadow: `inset 3px 0 0 ${color}` }
                                    : undefined
                                }
                              >
                                <span
                                  className={`inline-block transition-transform duration-200 ${
                                    isActive ? 'scale-110' : ''
                                  }`}
                                >
                                  {renderOrgTag(o.organization)}
                                </span>
                              </td>
                              <td className={tdNumCls}>{o.courseCount}节</td>
                              <td className={tdNumCls}>{formatFee(o.totalFee)}</td>
                              <td className={tdNumCls}>{o.studentCount}人</td>
                              <td className={tdCls}>
                                <div className="flex items-center gap-2">
                                  <div className="w-20 h-2 rounded-full overflow-hidden bg-ink-50 shrink-0">
                                    <div
                                      className="h-2 rounded-full transition-[width] duration-300"
                                      style={{
                                        width: `${Math.min(pct, 100)}%`,
                                        backgroundColor: color,
                                      }}
                                    />
                                  </div>
                                  <span className="text-xs text-gray-500 font-num shrink-0">
                                    {pct.toFixed(1)}%
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-ink-50/50">
                          <td className={tfootTdCls}>合计</td>
                          <td className={tfootTdNumCls}>{orgTotals.courses}节</td>
                          <td className={tfootTdNumCls}>{formatFee(orgTotals.fee)}</td>
                          <td className={tfootTdNumCls}>{orgTotals.students}人</td>
                          <td className={tfootTdCls}>
                            <span className="font-num">
                              {stats.totalFee > 0 ? '100.0%' : '0.0%'}
                            </span>
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 课型维度：一对一 / 多人课并排（窄屏 Tab 切换） */}
          <div className="card p-5">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-lg bg-ink-50 flex items-center justify-center shrink-0">
                  <Layers className="w-4 h-4 text-ink" />
                </span>
                <h2 className="font-display text-lg font-bold text-ink-700">课型维度</h2>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--color-primary) 10%, transparent)',
                    color: 'var(--color-primary)',
                  }}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: 'var(--color-primary)' }}
                  />
                  一对一 {oneOnOneStat?.courseCount ?? 0} 节 · {formatFee(oneOnOneFee)}
                </span>
                <span
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${GROUP_LESSON_COLOR} 12%, transparent)`,
                    color: GROUP_LESSON_COLOR,
                  }}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: GROUP_LESSON_COLOR }}
                  />
                  多人课 {groupStat?.courseCount ?? 0} 节 · {formatFee(groupFee)}
                </span>
              </div>
            </div>

            {/* 窄屏课型切换（桌面端两表并排，此条隐藏） */}
            <div className="desktop:hidden flex rounded-lg bg-ink-50 p-1 mb-4 gap-1">
              <button
                type="button"
                onClick={() => setLessonTab('一对一')}
                className={`flex-1 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                  effectiveLessonTab === '一对一'
                    ? 'bg-white text-ink shadow-soft'
                    : 'text-gray-500'
                }`}
              >
                一对一
              </button>
              <button
                type="button"
                onClick={() => setLessonTab('多人课')}
                className={`flex-1 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                  effectiveLessonTab === '多人课'
                    ? 'bg-white text-ink shadow-soft'
                    : 'text-gray-500'
                }`}
              >
                多人课
              </button>
            </div>

            <div className="grid grid-cols-1 desktop:grid-cols-2 gap-5 desktop:gap-6">
              {/* 一对一分布数据 */}
              <div
                className={`${
                  effectiveLessonTab === '一对一' ? 'block' : 'hidden'
                } desktop:block min-w-0`}
              >
                <h3 className="text-sm font-medium text-gray-600 mb-3">一对一</h3>
                {oneOnOneRows.length === 0 ? (
                  <div className="text-center py-8 text-sm text-gray-500">暂无数据</div>
                ) : (
                  <div className="rounded-lg overflow-hidden border border-ink-100">
                    <div className="overflow-x-auto">
                      <table
                        className="w-full min-w-[420px] border-separate border-spacing-0"
                        style={{ tableLayout: 'fixed' }}
                      >
                        <colgroup>
                          <col style={{ width: '24%' }} />
                          <col style={{ width: '20%' }} />
                          <col style={{ width: '20%' }} />
                          <col style={{ width: '16%' }} />
                          <col style={{ width: '20%' }} />
                        </colgroup>
                        <thead>
                          <tr className="bg-[var(--bg-content)]">
                            <th className={thCls}>机构</th>
                            <th className={thCls}>年级</th>
                            <th className={thNumCls}>学生数</th>
                            <th className={thNumCls}>课节数</th>
                            <th className={thNumCls}>课时费</th>
                          </tr>
                        </thead>
                        <tbody>
                          {oneOnOneRows.map((r, i) => (
                            <tr
                              key={`1v1-${i}`}
                              className="hover:bg-ink-50/40 transition-colors"
                            >
                              <td className={tdCls}>{renderOrgTag(r.org)}</td>
                              <td className={tdCls}>{renderGradeTag(r.grade)}</td>
                              <td className={tdNumCls}>{r.item.studentCount}人</td>
                              <td className={tdNumCls}>
                                <button
                                  type="button"
                                  className={courseLinkCls}
                                  style={courseLinkStyle}
                                  title="查看课程明细"
                                  onClick={() =>
                                    setDetailFilter({
                                      lessonType: '一对一',
                                      org: r.org,
                                      grade: r.grade,
                                    })
                                  }
                                >
                                  {r.item.courses}节
                                </button>
                              </td>
                              <td className={tdNumCls}>{formatFee(r.item.fee)}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-ink-50/50">
                            <td className={tfootTdCls}>合计</td>
                            <td className={tfootTdCls} />
                            <td className={tfootTdNumCls}>{oneOnOneTotals.students}人</td>
                            <td className={tfootTdNumCls}>{oneOnOneTotals.courses}节</td>
                            <td className={tfootTdNumCls}>{formatFee(oneOnOneTotals.fee)}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              {/* 多人课分布数据 */}
              <div
                className={`${
                  effectiveLessonTab === '多人课' ? 'block' : 'hidden'
                } desktop:block min-w-0`}
              >
                <h3 className="text-sm font-medium text-gray-600 mb-3">多人课</h3>
                {groupRows.length === 0 ? (
                  <div className="text-center py-8 text-sm text-gray-500">暂无数据</div>
                ) : (
                  <div className="rounded-lg overflow-hidden border border-ink-100">
                    <div className="overflow-x-auto">
                      <table
                        className="w-full min-w-[420px] border-separate border-spacing-0"
                        style={{ tableLayout: 'fixed' }}
                      >
                        <colgroup>
                          <col style={{ width: '24%' }} />
                          <col style={{ width: '20%' }} />
                          <col style={{ width: '20%' }} />
                          <col style={{ width: '16%' }} />
                          <col style={{ width: '20%' }} />
                        </colgroup>
                        <thead>
                          <tr className="bg-[var(--bg-content)]">
                            <th className={thCls}>机构</th>
                            <th className={thCls}>年级</th>
                            <th className={thNumCls}>上课人数</th>
                            <th className={thNumCls}>课节数</th>
                            <th className={thNumCls}>课时费</th>
                          </tr>
                        </thead>
                        <tbody>
                          {groupRows.map((r, i) => (
                            <tr
                              key={`grp-${i}`}
                              className="hover:bg-ink-50/40 transition-colors"
                            >
                              <td className={tdCls}>{renderOrgTag(r.org)}</td>
                              <td className={tdCls}>{renderGradeTag(r.grade)}</td>
                              <td className={tdNumCls}>{r.studentCount}人</td>
                              <td className={tdNumCls}>
                                <button
                                  type="button"
                                  className={courseLinkCls}
                                  style={courseLinkStyle}
                                  title="查看课程明细"
                                  onClick={() =>
                                    setDetailFilter({
                                      lessonType: '多人课',
                                      org: r.org,
                                      grade: r.grade,
                                      studentCount: parseInt(r.studentCount),
                                    })
                                  }
                                >
                                  {r.item.courses}节
                                </button>
                              </td>
                              <td className={tdNumCls}>{formatFee(r.item.fee)}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-ink-50/50">
                            <td className={tfootTdCls}>合计</td>
                            <td className={tfootTdCls} />
                            <td className={tfootTdNumCls}>{groupTotals.students}人</td>
                            <td className={tfootTdNumCls}>{groupTotals.courses}节</td>
                            <td className={tfootTdNumCls}>{formatFee(groupTotals.fee)}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 学生维度：搜索 + 表头排序 */}
          <div className="card p-5">
            <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-lg bg-ink-50 flex items-center justify-center shrink-0">
                  <UsersRound className="w-4 h-4 text-ink" />
                </span>
                <h2 className="font-display text-lg font-bold text-ink-700">学生维度</h2>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative">
                  <Search className="w-4 h-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="搜索学生 / 机构 / 年级"
                    aria-label="搜索学生"
                    className="input-field w-52 pl-8 pr-8 py-1.5 text-sm"
                  />
                  {studentSearch && (
                    <button
                      type="button"
                      onClick={() => setStudentSearch('')}
                      aria-label="清空搜索"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-gray-400 hover:text-gray-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <span className="text-xs text-gray-500">共 {displayedStudentStats.length} 人</span>
              </div>
            </div>

            {stats.studentStats.length === 0 ? (
              <div className="text-center py-8 text-sm text-gray-500">暂无数据</div>
            ) : (
              <div className="rounded-lg overflow-hidden border border-ink-100">
                <div className="overflow-x-auto">
                  <table
                    className="w-full min-w-[620px] border-separate border-spacing-0"
                    style={{ tableLayout: 'fixed' }}
                  >
                    <colgroup>
                      <col style={{ width: '19%' }} />
                      <col style={{ width: '24%' }} />
                      <col style={{ width: '20%' }} />
                      <col style={{ width: '18%' }} />
                      <col style={{ width: '19%' }} />
                    </colgroup>
                    <thead>
                      <tr className="bg-[var(--bg-content)]">
                        {renderStudentSortTh('学生姓名', 'name')}
                        {renderStudentSortTh('所属机构', 'organization')}
                        {renderStudentSortTh('年级', 'grade')}
                        {renderStudentSortTh(
                          '课节数',
                          'courseCount',
                          'left',
                          '按学生累计，多人课每位学生各计 1 节',
                        )}
                        {renderStudentSortTh('课时费', 'totalFee')}
                      </tr>
                    </thead>
                    <tbody>
                      {displayedStudentStats.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="px-4 py-10 text-center text-sm text-gray-500"
                          >
                            没有匹配的学生
                          </td>
                        </tr>
                      ) : (
                        displayedStudentStats.map((s) => (
                          <tr
                            key={s.studentId}
                            className="hover:bg-ink-50/40 transition-colors"
                          >
                            <td className="px-3 py-3 text-sm font-medium text-gray-900 border-b border-ink-100">
                              {s.name}
                            </td>
                            <td className={tdCls}>{renderOrgTag(s.organization || '未分配')}</td>
                            <td className={tdCls}>
                              <div className="flex flex-wrap gap-1">
                                {(s.grades && s.grades.length > 0 ? s.grades : [s.grade]).map(
                                  (g, gi) => (
                                    <span key={gi}>{renderGradeTag(g || '未设置')}</span>
                                  ),
                                )}
                              </div>
                            </td>
                            <td className={tdCls}>
                              <button
                                type="button"
                                className={courseLinkCls}
                                style={courseLinkStyle}
                                title="查看课程明细"
                                onClick={() => setDetailFilter({ studentId: s.studentId })}
                              >
                                {s.courseCount}节
                              </button>
                            </td>
                            <td className="px-3 py-3 text-sm font-medium text-gray-900 font-num border-b border-ink-100">
                              {formatFee(s.totalFee)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* 右下角快捷按钮：回到顶部 */}
      <ScrollHelperButton mode="top" onClick={scrollMainToTop} />

      {/* 课程详情弹窗（统一处理学生/课型/机构+年级+人数筛选） */}
      <Modal
        open={!!detailFilter}
        onClose={() => setDetailFilter(null)}
        title={
          <span className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-ink-50 flex items-center justify-center shrink-0">
              <List className="w-4 h-4 text-ink" />
            </span>
            <span className="truncate">{detailTitle}</span>
          </span>
        }
        width="max-w-lg"
      >
        {detailCourses.length === 0 ? (
          <>
            <div className="mb-3 text-sm text-gray-500">{rangeLabel}</div>
            <div className="text-center py-8 text-sm text-gray-500">暂无可显示的课程</div>
          </>
        ) : (
          <>
            {/* 摘要条：当前范围 + 课型统计 + 合计费用（沿用统计页色点/金额配色） */}
            <div className="flex items-center justify-between flex-wrap gap-2 px-3 py-2.5 mb-4 rounded-lg bg-ink-50/50 border border-ink-100">
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white text-ink text-xs font-medium border border-ink-100">
                {rangeLabel}
              </span>
              <div className="flex items-center gap-3 flex-wrap text-xs text-gray-600">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: 'var(--color-primary)' }}
                  />
                  一对一
                  <span className="font-num font-semibold text-gray-900">
                    {detailStats.oneOnOneCount}
                  </span>
                  节
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: GROUP_LESSON_COLOR }}
                  />
                  多人课
                  <span className="font-num font-semibold text-gray-900">
                    {detailStats.groupCount}
                  </span>
                  节
                </span>
                <span className="font-num font-semibold text-amber-500">
                  {formatFee(detailStats.totalFee)}
                </span>
              </div>
            </div>
            {/* 课程表格（与统计页表格统一样式：左对齐、浅绿行悬停、ink 边框） */}
            <div className="max-h-96 overflow-auto rounded-lg border border-ink-100 bg-[var(--bg-content)]">
              <table
                className="w-full text-sm border-separate border-spacing-0"
                style={{ tableLayout: 'fixed' }}
              >
                <colgroup>
                  <col style={{ width: '15%' }} />
                  <col style={{ width: '15%' }} />
                  <col style={{ width: '52%' }} />
                  <col style={{ width: '18%' }} />
                </colgroup>
                <thead>
                  <tr className="bg-[var(--bg-content)]">
                    <th className="px-3 py-2.5 text-left text-sm font-semibold text-gray-500 border-b border-ink-100">
                      日期
                    </th>
                    <th className="px-3 py-2.5 text-left text-sm font-semibold text-gray-500 border-b border-ink-100">
                      时间
                    </th>
                    <th className="px-3 py-2.5 text-left text-sm font-semibold text-gray-500 border-b border-ink-100">
                      学生
                    </th>
                    <th className="px-3 py-2.5 text-left text-sm font-semibold text-gray-500 border-b border-ink-100">
                      费用
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {detailCourses.map((c) => {
                    const studentNames = (c.studentNames || []).join('、') || '-';
                    const startTime = c.startTime ? c.startTime.substring(0, 5) : '-';
                    let feeDisplay = '-';
                    if (c.lessonType === '多人课' && c.fees?.[0] !== undefined) {
                      feeDisplay = `¥${Math.round(c.fees[0]).toLocaleString()}`;
                    } else if (c.fees && c.fees.length > 0) {
                      feeDisplay = `¥${Math.round(
                        c.fees.reduce((s, f) => s + f, 0),
                      ).toLocaleString()}`;
                    }
                    return (
                      <tr key={c.id} className="hover:bg-ink-50/40 transition-colors">
                        <td className="px-3 py-3 text-sm text-gray-700 border-b border-ink-100 whitespace-nowrap">
                          {c.date ? c.date.substring(5) : '-'}
                        </td>
                        <td className="px-3 py-3 text-sm text-gray-700 border-b border-ink-100">
                          {startTime}
                        </td>
                        <td className="px-3 py-3 text-sm text-gray-700 border-b border-ink-100 break-all">
                          {studentNames}
                        </td>
                        <td className="px-3 py-3 text-sm font-num font-semibold text-amber-500 border-b border-ink-100">
                          {feeDisplay}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Modal>

      {/* 导出确认弹窗 */}
      <ConfirmDialog
        open={exportConfirm}
        message={
          <>
            确定要导出这份课时统计数据吗？
            <br />
            <span className="text-xs text-gray-400">
              {rangeLabel} · {orgFilter || '全部机构'}
            </span>
          </>
        }
        type="confirm"
        confirmText="导出"
        onConfirm={performExport}
        onCancel={() => setExportConfirm(false)}
      />
    </div>
  );
}
