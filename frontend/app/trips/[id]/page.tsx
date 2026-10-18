'use client';

/**
 * 行程工作台（产品核心界面）。
 *
 * 关键设计：
 * - 地图与时间轴共享同一个 selectedKey：点地图高亮卡片、点卡片高亮地图标记，
 *   这是"地图上的点"和"时间轴上的卡片"一一对应的产品要求（docs/PRD.md §6.6）。
 * - 所有修改都走后端接口，成功后整体替换 detail（含 issues 与 degraded），
 *   绝不在前端本地拼装一份与校验结果不一致的行程（AGENTS.md §3.9）。
 * - 移动端把地图排在时间轴之前：先建立地理概念，再看具体安排。
 * - 时间轴卡片由 DayTimeline 提供 `id="activity-{key}"`，这里据此做滚动定位。
 */

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MapPinned, RefreshCw, Sparkles } from 'lucide-react';

import { AppHeader } from '@/components/app-header';
import { MapView } from '@/components/map';
import { DayTimeline } from '@/components/timeline/day-timeline';
import { EditToolbar } from '@/components/trip/edit-toolbar';
import { PlaceDetailCard } from '@/components/map/place-detail-card';
import { DayExperiencePanel } from '@/components/trip/day-experience-panel';
import { IssuesPanel } from '@/components/trip/issues-panel';
import { MealPlanPanel } from '@/components/trip/meal-plan-panel';
import { MobileTripDrawer } from '@/components/trip/mobile-trip-drawer';
import { MobileWorkspaceTabs, type WorkspaceMode } from '@/components/trip/mobile-workspace-tabs';
import { OverviewPanel } from '@/components/trip/overview-panel';
import { Alert, Badge, Button, EmptyState, LoadingState } from '@/components/ui';
import {
  ApiError,
  deleteActivity,
  getActiveMapConfig,
  getTrip,
  lockActivity,
  moveActivity,
  planTrip,
} from '@/lib/api';
import { formatDateRange, formatDateTime } from '@/lib/format';
import type {
  ActiveMapConfig,
  Activity,
  PlanRequestPayload,
  PlanTrigger,
  ReplanResponse,
  TripDetail,
} from '@/lib/types';
import { cn } from '@/lib/utils';

interface Notice {
  tone: 'info' | 'success' | 'warning' | 'danger' | 'config';
  title: string;
  message: string;
  /** 配置类与危险类错误带出的修复指引 */
  hint?: string | null;
  /** 后端 Pydantic 校验失败的字段明细，必须让用户看到 */
  fields?: { field: string; message: string }[];
}

const PLAN_TRIGGER_TITLES: Record<PlanTrigger, string> = {
  initial: '已生成行程',
  preferences_changed: '已按新偏好重新规划',
  natural_language: '已按你的要求重新规划',
  manual_edit: '已更新行程',
  regenerate: '已重新规划',
};

/**
 * 与 Button variant="secondary" size="sm" 保持一致的链接样式。
 * Button 渲染的是 <button>，把 <Link> 塞进去会产生 button 嵌套 a 的无效结构。
 */
const SECONDARY_LINK_CLASSES =
  'inline-flex h-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface px-3 text-[13px] font-medium text-fg transition-colors hover:bg-surface-2';

function findActivity(detail: TripDetail, activityKey: string): Activity | undefined {
  for (const day of detail.itinerary.days) {
    const matched = day.activities.find((activity) => activity.key === activityKey);
    if (matched) return matched;
  }
  return undefined;
}

/** 把任意异常收敛成可渲染的提示，并按错误码选择语气（配置缺失 ≠ 失败，重试没用）。 */
function noticeFromApiError(caught: unknown, title: string): Notice {
  if (caught instanceof ApiError) {
    const tone: Notice['tone'] = caught.isConfigurationError
      ? 'config'
      : caught.isRateLimited
        ? 'warning'
        : 'danger';
    return {
      tone,
      title,
      message: caught.message,
      hint: caught.hint,
      fields: caught.fieldErrors,
    };
  }
  return {
    tone: 'danger',
    title,
    message: caught instanceof Error ? caught.message : '发生了未知错误，请稍后重试。',
    hint: null,
    fields: [],
  };
}

export default function TripWorkspacePage() {
  const { id: tripId } = useParams<{ id: string }>();

  const [detail, setDetail] = useState<TripDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [selectedDayIndex, setSelectedDayIndex] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  /*
   * 面板收起状态。收起后地图获得全部宽度 —— 这是左侧图标栏「地图」按钮的真实作用。
   * 用 window 自定义事件与 NavRail 通信：面板只存在于本页，
   * 为它引入全局 Context 会让 layout 承担不该知道的页面细节。
   */
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  // 用于「重新加载」按钮：递增即可重跑下面的加载 effect
  const [reloadToken, setReloadToken] = useState(0);
  /** 当前地图能力，用于判断饮食面板的"替换餐厅"是否真的可用 */
  const [mapConfig, setMapConfig] = useState<ActiveMapConfig | null>(null);
  /**
   * 手机端视图模式。桌面与平板不使用它（宽度足够并排，切换只会增加操作）。
   * 默认"行程"：打开工作台时最常做的是看当天怎么安排。
   */
  const [mobileMode, setMobileMode] = useState<WorkspaceMode>('itinerary');
  /**
   * 同一帧内的连点只能靠 ref 拦住：React 的 state 更新是异步的，
   * 只按 planning / busyKey 判断会漏掉快速双击，导致一次点击触发两次规划。
   */
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!tripId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelectedKey(null);
    setSelectedDayIndex(0);

    getTrip(tripId)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(
          caught instanceof ApiError ? caught.message : '无法读取行程，请稍后重试。',
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    /*
     * 同时读取地图能力：饮食面板要靠它判断"能不能真的检索附近的餐厅"。
     * 这不是可选信息 —— 没有这个判断就无法区分"能换餐厅"和"换了也拿不到数据"，
     * 后者若仍显示可点的按钮，就成了点了没反应的假按钮。
     * 失败不阻塞行程渲染，只是把替换能力按不可用处理。
     */
    getActiveMapConfig()
      .then((config) => {
        if (!cancelled) setMapConfig(config);
      })
      .catch(() => {
        if (!cancelled) setMapConfig(null);
      });

    return () => {
      cancelled = true;
    };
  }, [tripId, reloadToken]);

  // 选中任一活动（地图标记或时间轴卡片）后，把对应卡片滚到视野中央
  useEffect(() => {
    if (!selectedKey || typeof document === 'undefined') return;
    const node = document.getElementById(`activity-${selectedKey}`);
    node?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [selectedKey]);

  const applyReplanResponse = useCallback((response: ReplanResponse, title: string) => {
    setDetail(response.detail);
    // 被删掉或被替换的活动可能已不在行程里，清掉选中状态，避免高亮悬空
    setSelectedKey((previous) =>
      previous && findActivity(response.detail, previous) ? previous : null,
    );
    setNotice({
      tone: 'success',
      title,
      message:
        response.applied_summary ||
        `已更新到方案 v${response.plan_version}，并重新跑过约束校验。`,
    });
  }, []);

  const runPlan = useCallback(
    async (payload: PlanRequestPayload) => {
      if (!tripId || inFlightRef.current) return;
      inFlightRef.current = true;
      setPlanning(true);
      setNotice(null);
      try {
        const response = await planTrip(tripId, payload);
        applyReplanResponse(
          response,
          PLAN_TRIGGER_TITLES[response.trigger] ?? '行程已更新',
        );
      } catch (caught: unknown) {
        setNotice(noticeFromApiError(caught, '规划失败'));
      } finally {
        inFlightRef.current = false;
        setPlanning(false);
      }
    },
    [tripId, applyReplanResponse],
  );

  // EditToolbar 的 onPlan 在 effect 依赖里可能出现，保持引用稳定
  const handlePlanRequest = useCallback(
    (payload: PlanRequestPayload) => {
      void runPlan(payload);
    },
    [runPlan],
  );

  const handleRegenerate = () => {
    void runPlan({ regenerate: true });
  };

  const handleSelectActivity = (activityKey: string) => {
    setSelectedKey(activityKey);
  };

  const handleSelectDay = (index: number) => {
    setSelectedDayIndex(index);
    const target = detail?.itinerary.days[index];
    if (selectedKey && target && !target.activities.some((item) => item.key === selectedKey)) {
      setSelectedKey(null);
    }
  };

  const handleDeleteActivity = async (activityKey: string) => {
    // 规划或其它修改在途时不再发起第二个请求：并发修改同一份行程会互相覆盖
    if (!tripId || inFlightRef.current) return;
    inFlightRef.current = true;
    setBusyKey(activityKey);
    setNotice(null);
    try {
      const response = await deleteActivity(tripId, activityKey);
      applyReplanResponse(response, '已删除该活动');
    } catch (caught: unknown) {
      setNotice(noticeFromApiError(caught, '删除失败'));
    } finally {
      inFlightRef.current = false;
      setBusyKey(null);
    }
  };

  const handleMoveActivity = async (activityKey: string, direction: -1 | 1) => {
    if (!tripId || !detail || inFlightRef.current) return;
    const target = findActivity(detail, activityKey);
    if (!target) return;
    inFlightRef.current = true;
    setBusyKey(activityKey);
    setNotice(null);
    try {
      // 后端要求显式带上 day_index（顺序调整只在当天内进行）
      const response = await moveActivity(tripId, activityKey, target.day_index, direction);
      applyReplanResponse(response, direction === -1 ? '已上移该活动' : '已下移该活动');
    } catch (caught: unknown) {
      setNotice(noticeFromApiError(caught, '调整顺序失败'));
    } finally {
      inFlightRef.current = false;
      setBusyKey(null);
    }
  };

  const handleToggleLock = async (activityKey: string, locked: boolean) => {
    if (!tripId || inFlightRef.current) return;
    inFlightRef.current = true;
    setBusyKey(activityKey);
    setNotice(null);
    try {
      const updated = await lockActivity(tripId, activityKey, locked);
      setDetail(updated);
      setSelectedKey((previous) =>
        previous && findActivity(updated, previous) ? previous : null,
      );
      // 只说"状态已保存"：锁定对排程的影响由后端决定，前端不替后端承诺结果
      setNotice({
        tone: 'success',
        title: locked ? '已锁定该安排' : '已取消锁定',
        message: '锁定状态已保存。',
      });
    } catch (caught: unknown) {
      setNotice(noticeFromApiError(caught, '锁定状态修改失败'));
    } finally {
      inFlightRef.current = false;
      setBusyKey(null);
    }
  };

  const days = detail ? detail.itinerary.days : [];
  // 重新规划后日期数量可能变化，这里夹紧索引，保证不会越界崩溃
  const safeDayIndex = days.length === 0 ? 0 : Math.min(Math.max(selectedDayIndex, 0), days.length - 1);
  const selectedDay = days[safeDayIndex] ?? null;
  const selectedDayActivities = selectedDay ? selectedDay.activities : [];

  /* 左侧图标栏「地图」按钮通过自定义事件切换面板收起 */
  useEffect(() => {
    const onToggle = () => setPanelCollapsed((previous) => !previous);
    window.addEventListener('toggle-planner-panel', onToggle);
    return () => window.removeEventListener('toggle-planner-panel', onToggle);
  }, []);

  /*
   * 当前选中的活动对象。用于右侧详情浮层。
   * 必须从 selectedDayActivities 里取 —— 直接用全局 activities 会在切换日期后
   * 仍显示不属于当天的地点。
   */
  const selectedActivity = selectedKey
    ? (selectedDayActivities.find((item) => item.key === selectedKey) ?? null)
    : null;
  const hasAnyActivity = days.some((day) => day.activities.length > 0);
  const isEmpty = detail !== null && (detail.plan_version === 0 || !hasAnyActivity);
  const mutationBlocked = planning || busyKey !== null;

  /*
   * 判断"替换餐厅"是否真的可用。
   *
   * 替换餐厅需要按坐标检索附近的真实餐厅，因此依赖地图服务商的
   * place_search / nearby_search 能力。判断依据取后端返回的 **enabled**
   * （当前配置下真正可用的能力）而不是 supported（设计上支持的能力）——
   * 一把 Key 不等于开通了所有服务。
   *
   * 不可用时给出具体原因，由面板显示在按钮位置，而不是渲染一个点了没反应的按钮。
   */
  const mealReplaceBlockedReason = ((): string | null => {
    if (detail === null) return null;
    const isDemoData = days.some((day) =>
      day.activities.some(
        (activity) => activity.kind === 'meal' && activity.place?.provider === 'none',
      ),
    );
    const enabled = mapConfig?.capabilities.enabled ?? [];
    const canSearchNearby =
      enabled.includes('nearby_search') || enabled.includes('place_search');

    if (!canSearchNearby) {
      const providerName = mapConfig?.display_name ?? '地图服务商';
      return `当前未启用地点检索能力（${providerName}），因此无法取得真实的备选餐厅。在地图 Provider 配置好之前，这里不提供替换操作 —— 没有候选数据时给出按钮只会让人以为能换。`;
    }
    if (isDemoData) {
      return '当天的用餐地点是演示数据，不是地图检索结果，因此没有可供比较的备选餐厅。配置地图 API Key 并重新规划后即可替换。';
    }
    return null;
  })();

  /**
   * 手机端各面板的显隐。
   *
   * 三种模式是互斥的"专注视图"：一次只做好一件事，避免在窄屏上
   * 于时间轴与地图之间反复长距离滚动。
   * md 以上一律显示 —— 平板与桌面宽度足够并排，切换只会增加操作。
   */
  const showTimeline = mobileMode === 'itinerary';
  const showExperience = mobileMode === 'experience';
  /** 手机上不在行程模式时，地图列让位给当前模式 */
  const hideMapOnMobile = mobileMode !== 'map';
  /** 经验模式标签上的计数：当前选中日的证据条数，为 0 时显示 0 而不是隐藏 */
  const selectedDayEvidenceCount =
    selectedDay?.activities.reduce((sum, activity) => sum + activity.evidence.length, 0) ?? 0;

  return (
    <div className="min-h-screen">
      <AppHeader />
      {/*
       * 宽屏下把垂直内边距收掉：地图要铺满 header 以下的整个视口，
       * main 的 py 会让"铺满"差掉那几十像素，面板也会因此超出视口底部。
       * 窄屏保持原有间距（那时地图是文档流里的一块内容，不是背景）。
       */}
      <main
        className={cn(
          'mx-auto w-full max-w-[1400px] space-y-5 px-4 py-5 sm:px-6 sm:py-6',
          /*
           * 宽屏下不设高度也不裁剪：地图与行程面板都以视口为基准固定定位，
           * 工作区 section 在文档流里收缩到 0 高是正常结果。
           * 若这里保留 h-[calc(...)] 与 overflow-hidden，固定定位的浮层
           * 反而可能被裁掉（实测过：整张地图被裁到视口外）。
           */
          detail && !isEmpty && 'lg:space-y-0 lg:py-0',
        )}
      >
        {loading ? (
          <LoadingState
            title="正在读取行程…"
            description="加载行程详情、约束校验结果与降级说明。"
          />
        ) : null}

        {!loading && error ? (
          <Alert
            tone="danger"
            title="行程读取失败"
            action={
              <Button variant="secondary" size="sm" onClick={() => setReloadToken((token) => token + 1)}>
                重新加载
              </Button>
            }
          >
            <p>{error}</p>
          </Alert>
        ) : null}

        {!loading && !error && detail ? (
          <>
            <header
              className={cn(
                'flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between',
                /*
                 * 宽屏下不参与文档流：地图与行程面板都以视口为基准固定定位，
                 * 页头摘要留在流里只会把后面的内容往下推，而地图并不需要它 ——
                 * 目的地、日期、人数都已在面板头部重复呈现。
                 */
                'lg:hidden',
                mobileMode === 'map' && 'hidden md:flex',
              )}
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-semibold tracking-tight text-fg sm:text-2xl">
                    {detail.summary.destination}
                  </h1>
                  <Badge tone={detail.plan_version > 0 ? 'info' : 'muted'}>
                    {detail.plan_version > 0 ? `方案 v${detail.plan_version}` : '尚未生成方案'}
                  </Badge>
                </div>
                <p className="text-[13px] leading-relaxed text-fg-muted">
                  {formatDateRange(detail.summary.start_date, detail.summary.end_date)}
                  <span className="mx-1.5 text-fg-subtle">·</span>
                  {detail.summary.duration_days} 天
                  <span className="mx-1.5 text-fg-subtle">·</span>
                  {detail.summary.traveler_count} 人
                  {detail.generated_at ? (
                    <>
                      <span className="mx-1.5 text-fg-subtle">·</span>
                      生成于 {formatDateTime(detail.generated_at)}
                    </>
                  ) : null}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Link href="/trips" className={SECONDARY_LINK_CLASSES}>
                  返回列表
                </Link>
                <Button
                  size="sm"
                  loading={planning}
                  disabled={mutationBlocked}
                  onClick={handleRegenerate}
                  icon={<RefreshCw className="size-4" />}
                >
                  重新规划
                </Button>
              </div>
            </header>

            {/* 降级说明必须始终可见：它解释了哪些数据被替换、哪些能力被削弱 */}
            {detail.degraded.map((item, index) => (
              <Alert
                key={`${item.feature}-${index}`}
                tone="warning"
                title={`能力降级：${item.feature}`}
              >
                <p>{item.reason}</p>
                {item.hint ? <p className="text-fg-muted">{item.hint}</p> : null}
              </Alert>
            ))}

            {detail.is_sample_notes ? (
              <Alert tone="warning" title="游客经验数据为示例数据">
                <p>
                  当前展示的游客经验数据为示例数据，不是真实小红书笔记，请勿当成真实游客反馈使用。
                </p>
              </Alert>
            ) : null}

            {notice ? (
              <Alert
                tone={notice.tone}
                title={notice.title}
                action={
                  <Button variant="ghost" size="sm" onClick={() => setNotice(null)}>
                    知道了
                  </Button>
                }
              >
                <p>{notice.message}</p>
                {notice.hint ? <p>{notice.hint}</p> : null}
                {notice.fields && notice.fields.length > 0 ? (
                  <ul className="list-disc space-y-0.5 pl-4">
                    {notice.fields.map((item) => (
                      <li key={item.field}>
                        <code className="font-mono">{item.field}</code>：{item.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </Alert>
            ) : null}

            {planning ? (
              <Alert tone="info" title="正在重新规划…">
                <p>
                  正在检索真实地点、计算通勤耗时并重跑 12 类约束校验，通常需要 30 秒到 2
                  分钟。期间请不要重复提交。
                </p>
              </Alert>
            ) : null}

            <EditToolbar
              preferences={detail.preferences}
              busy={planning}
              onPlan={handlePlanRequest}
              // 宽屏下与页头同理：不参与文档流，避免把固定定位的地图挤出视口
              className={cn('lg:hidden', mobileMode === 'map' && 'hidden md:block')}
            />

            {/* 手机端三模式切换。放在这里是因为它控制的是下方工作台区域，
                放在页头会让人以为切换的是整页。 */}
            <MobileWorkspaceTabs
              mode={mobileMode}
              onChange={setMobileMode}
              experienceCount={selectedDayEvidenceCount}
            />

            {/*
             * 概览面板（窄屏位置）。
             *
             * 宽屏下它被移到左侧悬浮面板内部 —— 不能简单隐藏：
             * 预算与偏好只在这里出现，隐藏等于让宽屏用户失去"预算是否超支"
             * 这类与行程质量直接相关的信息（实测被 ui-check 抓到"概览"文案消失）。
             */}
            <OverviewPanel
              detail={detail}
              onSelectDay={handleSelectDay}
              className={cn('lg:hidden', mobileMode === 'map' && 'hidden md:block')}
            />

            {isEmpty ? (
              <EmptyState
                icon={<MapPinned className="size-9" />}
                title="还没有生成行程"
                description="这个行程目前没有任何安排。点击下方按钮后，后端会按你的偏好检索真实地点、计算通勤耗时，并跑完 12 类约束校验后给出可执行的行程。"
                action={
                  <Button
                    size="lg"
                    loading={planning}
                    disabled={mutationBlocked}
                    onClick={handleRegenerate}
                    icon={<Sparkles className="size-4" />}
                  >
                    生成行程
                  </Button>
                }
              />
            ) : (
              /*
               * 工作台布局：**全屏地图 + 左侧悬浮行程面板**。
               *
               * 为什么改成这样：地图在旅行规划里是判断"这样安排走不走得通"的
               * 主要依据，而不是配图。把它限制在右栏 22–24rem 里，等于让用户
               * 在一个小窗口里看路线合理性 —— 这正是最常见的返工原因。
               * 因此桌面端把地图铺满工作区，行程面板以毛玻璃浮层压在左侧；
               * 面板内独立滚动，长行程不会把整页撑长。
               *
               * 手机端不套用这套结构：浮层会遮掉大半地图，改为地图主视口 +
               * 底部行程抽屉（由 MobileWorkspaceTabs 切换）。
               *
               * relative + lg:absolute 的组合：窄屏保持原来的单列文档流，
               * 宽屏才把地图抽出来做背景。
               */
              <section
                className={cn(
                  'relative grid grid-cols-1 gap-5 lg:block lg:gap-0',
                  // 宽屏下 section 只是地图与面板的定位锚点，本身不占高度
                  'lg:h-0',
                )}
              >
                {/*
                 * 地图层：宽屏下相对**视口**固定，铺满 header 以下区域。
                 *
                 * 为什么用 fixed 而不是 absolute：地图前面的页头、工具栏、
                 * 概览仍占据约 1000px 的文档流高度，把承载地图的 section
                 * 推到视口下方；absolute 的包含块是那个 section，
                 * 于是地图跟着跑到视口外（实测 canvas 顶部落在 1010px，
                 * 而视口高度只有 1000），再被 main 的 overflow-hidden 裁掉 ——
                 * 表现就是"地图不见了"，且没有任何报错。
                 * fixed 的包含块是视口，不受前面的兄弟元素影响。
                 */}
                <div
                  className={cn(
                    'order-1 lg:fixed lg:left-16 lg:right-0 lg:top-14 lg:bottom-0 lg:z-0',
                    hideMapOnMobile && 'hidden lg:block',
                  )}
                >
                  <MapCanvasLayer
                    activities={selectedDayActivities}
                    selectedKey={selectedKey}
                    onSelectActivity={handleSelectActivity}
                    compactNotice={mobileMode === 'map'}
                  />
                </div>

                {/*
                 * 右侧地点详情浮层。
                 *
                 * 与左侧行程面板共用玻璃令牌，形成左右平衡。
                 * 外层 pointer-events-none + 内层 auto：浮层之外的区域仍然可以
                 * 拖动地图，不会被一层透明容器挡住交互。
                 * 只在宽屏出现 —— 手机上详情由底部抽屉承担，再叠一层会互相遮挡。
                 */}
                {selectedActivity && selectedActivity.place ? (
                  <div className="pointer-events-none fixed right-6 top-19 z-20 hidden lg:block">
                    <PlaceDetailCard
                      activity={selectedActivity}
                      onClose={() => setSelectedKey(null)}
                      className="pointer-events-auto"
                    />
                  </div>
                ) : null}

                {/* 行程面板：宽屏下同样相对视口固定，悬浮在地图左侧。
                    与地图同属 fixed 层，用 z-10 保证压在图上。 */}
                <div
                  className={cn(
                    'order-2 space-y-5 lg:fixed lg:bottom-5 lg:left-20 lg:top-19 lg:z-10 lg:w-[24rem] lg:space-y-0 xl:w-[26rem]',
                    // 收起后彻底移出布局，让地图拿到全部宽度
                    panelCollapsed && 'lg:hidden',
                  )}
                >                  <div className="glass-panel scrollbar-slim flex flex-col overflow-hidden rounded-md lg:h-full lg:overflow-y-auto">
                    {/* 面板头部：始终可见，承担"我在编辑哪一天"与日期切换 */}
                    <div className="glass-bar sticky top-0 z-10 space-y-3 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="editorial-label">正在规划</p>
                          <h2 className="mt-1 truncate font-serif text-xl leading-snug text-fg">
                            {detail.summary.destination}
                          </h2>
                          <p className="tabular mt-1 text-[12px] text-fg-muted">
                            {formatDateRange(detail.summary.start_date, detail.summary.end_date)}
                            <span className="mx-1 text-fg-subtle">·</span>
                            {detail.summary.duration_days} 天
                            <span className="mx-1 text-fg-subtle">·</span>
                            {detail.summary.traveler_count} 人
                          </p>
                        </div>
                        {detail.plan_version > 0 ? (
                          <Badge tone="neutral">v{detail.plan_version}</Badge>
                        ) : null}
                      </div>

                      {/* 日期切换：面板内的主要导航 */}
                      <div className="scrollbar-slim -mx-1 flex gap-1.5 overflow-x-auto px-1">
                        {days.map((day, index) => {
                          const active = index === safeDayIndex;
                          return (
                            <button
                              key={day.day_index}
                              type="button"
                              aria-pressed={active}
                              onClick={() => handleSelectDay(index)}
                              className={cn(
                                'flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition-colors',
                                active
                                  ? 'border-brand bg-brand text-brand-fg'
                                  : 'border-line bg-surface/70 text-fg hover:bg-surface-2',
                              )}
                            >
                              <span className="font-medium">第 {index + 1} 天</span>
                              <span className={cn('tabular', active ? 'text-brand-fg/75' : 'text-fg-muted')}>
                                {day.date.slice(5)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 面板主体：时间轴 + 餐饮 + 校验。桌面端在这里独立滚动 */}
                    <div className="space-y-5 p-4 pt-3">
                      {/*
                       * 概览（宽屏位置）。
                       * 预算与偏好只在这里出现，不能因为布局改成悬浮面板就丢掉 ——
                       * 那等于让宽屏用户看不到"预算是否超支"。默认折叠，展开才占空间。
                       */}
                      <div className="hidden lg:block">
                        <OverviewPanel detail={detail} onSelectDay={handleSelectDay} />
                      </div>

                      <div
                        className={cn(
                          planning && 'pointer-events-none opacity-60',
                          !showTimeline && 'hidden lg:block',
                        )}
                        aria-busy={planning || undefined}
                      >
                        {selectedDay && selectedDay.activities.length > 0 ? (
                          <DayTimeline
                            day={selectedDay}
                            selectedKey={selectedKey}
                            onSelectActivity={handleSelectActivity}
                            onDeleteActivity={handleDeleteActivity}
                            onMoveActivity={handleMoveActivity}
                            onToggleLock={handleToggleLock}
                            busyKey={busyKey}
                          />
                        ) : (
                          <EmptyState
                            title="这一天还没有安排"
                            description="这一天的活动已被删空。可以在上方工具栏里调整偏好后重新规划，或直接重新生成整份行程。"
                          />
                        )}
                      </div>

                      {/* 经验模式：当天的游客经验 */}
                      {selectedDay ? (
                        <DayExperiencePanel
                          day={selectedDay}
                          className={cn(!showExperience && 'hidden lg:block')}
                        />
                      ) : null}

                      <MealPlanPanel
                        day={selectedDay}
                        currency={detail.summary.currency || 'CNY'}
                        replaceBlockedReason={mealReplaceBlockedReason}
                        className={cn(!showTimeline && 'hidden lg:block')}
                      />

                      <IssuesPanel
                        issues={detail.issues}
                        selectedDayIndex={safeDayIndex}
                        onSelectDay={handleSelectDay}
                      />
                    </div>
                  </div>
                </div>
              </section>
            )}

            <p className="pt-1 text-[12px] leading-relaxed text-fg-muted lg:sr-only">
              {describeDataSource(detail)}
            </p>

            {/*
             * 手机端底部行程抽屉（仅地图模式）。
             *
             * 手机上不沿用桌面端的左侧浮层：那会遮掉大半地图，失去"地图还在"的感觉。
             * 抽屉默认只露一条摘要（第几天 / 几个地点 / 多久），展开后才占下半屏，
             * 地图始终在上半部分可见。点某个地点仍走 selectedKey，联动不丢。
             */}
            {mobileMode === 'map' && selectedDay ? (
              <MobileTripDrawer
                title={`第 ${safeDayIndex + 1} 天 · ${selectedDayActivities.filter((a) => a.place !== null).length} 个地点`}
                subtitle={`${selectedDay.activities.length} 个活动 · 点条目可在地图上高亮`}
              >
                <ol className="space-y-1">
                  {selectedDayActivities
                    .filter((activity) => activity.place !== null)
                    .map((activity, index) => (
                      <li key={activity.key}>
                        <button
                          type="button"
                          onClick={() => handleSelectActivity(activity.key)}
                          className={cn(
                            'flex w-full items-baseline gap-2 rounded-md px-2 py-2 text-left text-[13px] transition-colors',
                            selectedKey === activity.key
                              ? 'bg-brand text-brand-fg'
                              : 'text-fg hover:bg-surface-2',
                          )}
                        >
                          <span
                            className={cn(
                              'tabular w-4 shrink-0',
                              selectedKey === activity.key ? 'text-brand-fg/70' : 'text-fg-subtle',
                            )}
                          >
                            {index + 1}
                          </span>
                          <span
                            className={cn(
                              'tabular shrink-0',
                              selectedKey === activity.key ? 'text-brand-fg/80' : 'text-fg-muted',
                            )}
                          >
                            {activity.start_time}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{activity.title}</span>
                        </button>
                      </li>
                    ))}
                </ol>
              </MobileTripDrawer>
            ) : null}
          </>
        ) : null}
      </main>
    </div>
  );
}

/**
 * 地图画布层。
 *
 * 独立成组件的原因：桌面端它要铺满整个工作区（绝对定位 + 100% 高度），
 * 而 MapView 的 height 是像素值。这里用一层容器把"铺满"和"地图内部尺寸"
 * 两件事分开，避免把布局意图塞进地图组件本身。
 */
function MapCanvasLayer({
  activities,
  selectedKey,
  onSelectActivity,
  compactNotice,
}: {
  activities: Activity[];
  selectedKey: string | null;
  onSelectActivity: (activityKey: string) => void;
  compactNotice: boolean;
}) {
  return (
    // map-fill 让画布跟着容器高度走（覆盖 MapView 的像素高度）。
    // 窄屏下容器高度是 auto，map-canvas 仍有确定高度，地图可正常初始化。
    <div className="map-fill lg:h-full">
      <MapView
        activities={activities}
        selectedKey={selectedKey}
        onSelectActivity={onSelectActivity}
        className="map-fill lg:h-full"
        height={mobileMapHeight(compactNotice)}
        // 地图模式下提示折叠为一行：地图是主视图，完整说明交给行程模式
        variant={compactNotice ? 'compact' : 'full'}
      />
    </div>
  );
}

/**
 * 地图高度：桌面端由容器决定（CSS 覆盖），这里只给窄屏一个明确值。
 * 窄屏下地图是页面里的一块内容，必须有确定高度，否则 MapLibre 无法初始化。
 */
function mobileMapHeight(compactNotice: boolean): number {
  return compactNotice ? 560 : 460;
}
/**
 * 生成数据来源脚注。
 *
 * 为什么不能写死"来自高德"：演示行程（无任何地图 Key 时由 seed_demo.py 生成）
 * 的地点并非任何地图服务商的检索结果。写死厂商名会让用户以为这些是真实 POI 数据 ——
 * 这正是 AGENTS.md §3.5 明确禁止的"把模拟数据伪装成真实外部数据"。
 * 因此这里根据行程里地点实际的来源动态生成说明。
 */
function describeDataSource(detail: TripDetail): string {
  const providers = new Set<string>();
  for (const day of detail.itinerary.days) {
    for (const activity of day.activities) {
      if (activity.place) providers.add(activity.place.provider);
    }
  }

  const providerLabels: Record<string, string> = {
    amap: '高德地图',
    baidu: '百度地图',
    huawei: '华为地图',
  };

  const named = [...providers].filter((provider) => provider in providerLabels);
  const hasDemoData = providers.has('none') || providers.has('fixture');

  if (named.length === 0) {
    return (
      '本行程的地点为演示数据，不是任何地图服务商的检索结果，也没有真实路径规划耗时。' +
      '排程、加总与 12 类约束校验由后端确定性代码完成。标为估算或未知的数据不会被当作事实展示。' +
      '配置地图与模型 API Key 后重新规划即可生成真实行程。'
    );
  }

  const sourceText = named.map((provider) => providerLabels[provider]).join('、');
  const demoNote = hasDemoData
    ? '行程中另有标注为「演示数据」的地点，它们不是地图检索结果。'
    : '';

  return (
    `地点、坐标与通勤耗时来自${sourceText}；` +
    `排程、加总与 12 类约束校验由后端确定性代码完成，模型只负责挑选地点与解释理由。` +
    `${demoNote}标为估算或未知的数据不会被当作事实展示。`
  );
}
