'use client';

/** 地图、日期与详情共享控制器；所有修改保留原有后端校验和并发守卫。 */
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Copy, MapPinned, RefreshCw, Sparkles } from 'lucide-react';
import { AppHeader } from '@/components/app-header';
import { DayTimeline } from '@/components/timeline/day-timeline';
import { BudgetEditor } from '@/components/trip/budget-editor';
import { DateEditor } from '@/components/trip/date-editor';
import { RequirementClarification } from '@/components/trip/requirement-clarification';
import { VersionHistory } from '@/components/trip/version-history';
import { TripExport } from '@/components/trip/trip-export';
import { PreflightChecklist } from '@/components/trip/preflight-checklist';
import { ScheduleEditor } from '@/components/trip/schedule-editor';
import { TripPlaceSearch } from '@/components/trip/trip-place-search';
import { TripWeatherChip } from '@/components/trip/trip-weather-chip';
import { TripPanelHeader } from '@/components/trip/trip-panel-header';
import { TripAiComposer } from '@/components/trip/trip-ai-composer';
import { WorkspaceStatus } from '@/components/trip/workspace-status';
import { EditToolbar } from '@/components/trip/edit-toolbar';
import { PlaceDetailCard } from '@/components/map/place-detail-card';
import { DayExperiencePanel } from '@/components/trip/day-experience-panel';
import { IssuesPanel } from '@/components/trip/issues-panel';
import { PlanReview } from '@/components/trip/plan-review';
import { MealPlanPanel } from '@/components/trip/meal-plan-panel';
import { MobileTripDrawer } from '@/components/trip/mobile-trip-drawer';
import { MobileWorkspaceTabs } from '@/components/trip/mobile-workspace-tabs';
import { OverviewPanel } from '@/components/trip/overview-panel';
import { Alert, Badge, Button, EmptyState, LoadingState } from '@/components/ui';
import { formatDateRange, formatDateTime } from '@/lib/format';
import type { Activity, TripDetail } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useTripWorkspace } from '@/lib/use-trip-workspace';

const MapView = dynamic(() => import('@/components/map').then(module => module.MapView), {
  ssr: false,
  loading: () => <div role="status" className="grid h-full place-items-center bg-surface-2 text-sm text-fg-muted">正在加载地图…</div>,
});

const SECONDARY_LINK_CLASSES =
  'inline-flex h-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface px-3 text-[13px] font-medium text-fg transition-colors hover:bg-surface-2';

type WorkbenchTab = 'itinerary' | 'preflight' | 'budget' | 'tools';
const WORKBENCH_TABS: Array<{ key: WorkbenchTab; label: string }> = [
  { key: 'itinerary', label: '行程' },
  { key: 'preflight', label: '核对' },
  { key: 'budget', label: '预算' },
  { key: 'tools', label: '工具与导出' },
];

export default function TripWorkspacePage() {
  const { id: tripId } = useParams<{ id: string }>();
  return <TripWorkspaceContent key={tripId} tripId={tripId} />;
}

function TripWorkspaceContent({ tripId }: { tripId: string }) {
  const router = useRouter();
  const [desktop, setDesktop] = useState(false);
  const [hasOpenedMap, setHasOpenedMap] = useState(false);
  const [workbenchTab, setWorkbenchTab] = useState<WorkbenchTab>('itinerary');
  const [dropDayIndex, setDropDayIndex] = useState<number | null>(null);
  const [duplicating, setDuplicating] = useState(false);

  useEffect(() => {
    const breakpoint = window.matchMedia('(min-width: 768px)');
    const update = () => setDesktop(breakpoint.matches);
    update();
    breakpoint.addEventListener('change', update);
    return () => breakpoint.removeEventListener('change', update);
  }, []);
  const {
    operationBusy, detailOpen, detailFocusRequest, detail,
    versionHistory, loading, error, notice, setNotice,
    selectedKey, panelCollapsed, busyKey, planning, planProgress, budgetReport,
    preflightLoading, scheduleReport, scheduleLoading, scheduleError, budgetLoading,
    exporting, exportError, budgetError, budgetMessage, requirementReview,
    checkingRequirements, requirementError, setReloadToken, mobileMode, setMobileMode,
    handlePlanRequest, handleSaveDates, handleRegenerate, handleLoadBudget, handleBudgetPlan,
    handleSaveBudget, handleReviewRequirements, handleClarifiedPlan, handleRestoreVersion, handleSelectActivity,
    closeDetails, openTools, handleSelectDay, handleDeleteActivity, handleMoveActivity,
    handleToggleLock, handleUpdateActivity, handleReorderDay, handleMoveActivityToDay, handleDuplicateTrip,
    replacingMealKey, committingCandidateId, mealCandidates, handleSearchMealAlternatives, handleCommitMealCandidate,
    days, safeDayIndex, selectedDay, selectedDayActivities,
    selectedActivity, isEmpty, readonly, mutationBlocked, currentPreflight,
    handleLoadSchedule, handleSchedule, handleLoadPreflight, handleCheckPreflight, handleLocatePreflight,
    handlePrepareExport, mealReplaceBlockedReason, showTimeline, showExperience, hideMapOnMobile,
    selectedDayEvidenceCount,
  } = useTripWorkspace(tripId);

  const editControls = detail ? (
    <div className={cn('space-y-3', mobileMode !== 'itinerary' && 'hidden md:block')}>
      {!isEmpty ? <Link href={`/trips/${encodeURIComponent(tripId)}/go`} className={SECONDARY_LINK_CLASSES}>打开出行视图</Link> : null}
      <Link href={`/trips/${encodeURIComponent(tripId)}/recap`} className={SECONDARY_LINK_CLASSES}>出行复盘与实付账本</Link>
      <Link href={`/trips/${encodeURIComponent(tripId)}/reservations`} className={SECONDARY_LINK_CLASSES}>交通、住宿与预约</Link>
      <Link href={`/trips/${encodeURIComponent(tripId)}/backup`} className={SECONDARY_LINK_CLASSES}>备份与恢复</Link>
      <Link href={`/trips/${encodeURIComponent(tripId)}/workspace`} className={SECONDARY_LINK_CLASSES}>Agent、提醒与扩展功能</Link>
      <Button
        size="sm"
        variant="secondary"
        loading={duplicating}
        disabled={mutationBlocked}
        icon={<Copy className="size-3.5" />}
        onClick={() => {
          setDuplicating(true);
          void handleDuplicateTrip()
            .then((copyId) => {
              if (copyId) router.push(`/trips/${encodeURIComponent(copyId)}`);
            })
            .finally(() => setDuplicating(false));
        }}
      >
        复制为新行程（A/B 对比）
      </Button>
      {!isEmpty ? <ScheduleEditor key={`schedule:${tripId}:${detail.plan_version}`} report={scheduleReport} version={detail.plan_version}
        busy={mutationBlocked} loading={scheduleLoading} error={scheduleError} onLoad={handleLoadSchedule} onSave={handleSchedule} onReload={() => setReloadToken(value => value + 1)} /> : null}
      <PreflightChecklist key={`preflight:${tripId}:${detail.plan_version}`} report={currentPreflight?.report ?? null}
        loading={preflightLoading} busy={mutationBlocked} error={currentPreflight?.error ?? null} message={currentPreflight?.message ?? null}
        pageVersion={detail.plan_version} onLoad={handleLoadPreflight} onCheck={handleCheckPreflight} onLocate={handleLocatePreflight} />
      <TripExport key={`export:${tripId}`}
        planState={`${detail.plan_version}:${budgetReport?.state_token ?? 'unread'}`}
        preflightState={currentPreflight?.report?.state_token}
        available={!isEmpty} days={days} busy={operationBusy} loading={exporting} error={exportError} onPrepare={handlePrepareExport} />
      <DateEditor key={`${tripId}-${detail.request.start_date ?? 'flexible'}`}
        startDate={detail.request.start_date} durationDays={detail.summary.duration_days}
        busy={mutationBlocked} onSave={handleSaveDates} />
      <BudgetEditor key={`budget:${tripId}:${budgetReport?.state_token ?? 'unread'}`}
        report={budgetReport} loading={budgetLoading} busy={mutationBlocked} error={budgetError} message={budgetMessage}
        onLoad={handleLoadBudget} onSave={handleSaveBudget} onPlan={handleBudgetPlan} planBudget={detail.planning_budget} />
      <RequirementClarification key={`requirements:${tripId}:${requirementReview?.state_token ?? 'unread'}`}
        review={requirementReview} loading={checkingRequirements} error={requirementError}
        busy={mutationBlocked} onCheck={handleReviewRequirements} onPlan={handleClarifiedPlan} />
      <EditToolbar
        key={`${tripId}:${JSON.stringify(detail.request)}`}
        preferences={detail.preferences}
        request={detail.request}
        busy={mutationBlocked}
        onPlan={handlePlanRequest}
      />
      {detail.plan_version > 0 ? <VersionHistory history={versionHistory} currentVersion={detail.plan_version}
        busy={mutationBlocked} onRestore={handleRestoreVersion} /> : null}
    </div>
  ) : null;

  return (
    <div className="min-h-screen">
      <AppHeader
        context={detail?.summary.destination}
        search={
          detail && !isEmpty ? (
            <TripPlaceSearch
              days={days}
              destination={detail.summary.destination}
              existingMustVisits={detail.request.must_visit_places}
              canAdd={!mutationBlocked}
              addingBusy={planning}
              onSelect={(dayIndex, key, focusDetails) => {
                handleSelectDay(dayIndex);
                handleSelectActivity(key, focusDetails);
              }}
              onAddMustVisit={(placeName) => {
                const nextMustVisits = Array.from(
                  new Set([...(detail.request.must_visit_places ?? []), placeName]),
                ).slice(0, 10);
                void handlePlanRequest({
                  preference_overrides: { must_visit_places: nextMustVisits },
                });
              }}
            />
          ) : undefined
        }
      />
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
          detail && !isEmpty && 'md:space-y-0 md:py-0',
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
                !isEmpty && 'hidden',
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

            {isEmpty ? <><WorkspaceStatus detail={detail} notice={notice} planning={planning} planProgress={planProgress} onDismiss={() => setNotice(null)} />{editControls}</> : null}

            {/* 手机端三模式切换。放在这里是因为它控制的是下方工作台区域，
                放在页头会让人以为切换的是整页。 */}
            <MobileWorkspaceTabs
              mode={mobileMode}
              onChange={mode => {
                if (mode === 'map') setHasOpenedMap(true);
                setMobileMode(mode);
              }}
              experienceCount={selectedDayEvidenceCount}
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
               * 手机端切换地图、行程与上下文详情，保留底部行程抽屉。
               * 底部行程抽屉（由 MobileWorkspaceTabs 切换）。
               *
               * relative + lg:absolute 的组合：窄屏保持原来的单列文档流，
               * 宽屏才把地图抽出来做背景。
               */
              <section
                className={cn(
                  'relative grid grid-cols-1 gap-5 md:block md:gap-0',
                  // 宽屏下 section 只是地图与面板的定位锚点，本身不占高度
                  'md:h-0',
                )}
              >
                <button type="button" className="panel-toggle glass-panel-solid" onClick={() => window.dispatchEvent(new Event('toggle-planner-panel'))}>{panelCollapsed ? '展开行程' : '收起行程'} <span aria-hidden>{panelCollapsed ? '⌄' : '⌃'}</span></button>
                <div
                  id="workspace-panel-map" role="tabpanel" aria-labelledby="workspace-tab-map"
                  className={cn(
                    'order-1 mobile-map-layer',
                    hideMapOnMobile && 'hidden md:block',
                  )}
                >
                  {desktop || hasOpenedMap ? <MapCanvasLayer
                    activities={selectedDayActivities}
                    selectedKey={selectedKey}
                    onSelectActivity={handleSelectActivity}
                    compactNotice={mobileMode === 'map'}
                  /> : null}
                </div>

                {selectedActivity?.place ? (
                  <div className="place-details-shell pointer-events-none" data-open={detailOpen} data-map-obstacle={detailOpen ? '' : undefined} inert={!detailOpen}>
                    <PlaceDetailCard
                      activity={selectedActivity}
                      open={detailOpen}
                      focusRequest={detailFocusRequest}
                      onClose={closeDetails}
                      onUpdateActivity={handleUpdateActivity}
                      updating={busyKey === selectedActivity.key}
                      className="pointer-events-auto"
                    />
                  </div>
                ) : null}

                {/* 行程面板：宽屏下同样相对视口固定，悬浮在地图左侧。
                    与地图同属 fixed 层，用 z-10 保证压在图上。 */}
                <div
                  data-map-obstacle
                  className={cn(
                    'itinerary-shell order-2 space-y-5 md:fixed md:z-10 md:space-y-0',
                    // 收起后彻底移出布局，让地图拿到全部宽度
                    panelCollapsed && 'md:hidden',
                    detailOpen && selectedActivity?.place && 'md:max-xl:hidden',
                    mobileMode === 'map' && 'hidden md:block',
                  )}
                >
                  <div className="glass-panel itinerary-panel flex flex-col overflow-hidden rounded-panel md:h-full">
                    {/* 面板头部：始终可见，承担"我在编辑哪一天"与视图/日期切换 */}
                    <div className="itinerary-heading shrink-0 p-0">
                      <TripPanelHeader detail={detail} />
                      {/* 工作台主视图标签：行程 / 核对 / 预算 / 工具与导出 */}
                      <div role="tablist" aria-label="工作台视图" className="mb-2 flex gap-1 rounded-lg bg-surface-2/70 p-1">
                        {WORKBENCH_TABS.map((item) => {
                          const active = workbenchTab === item.key;
                          return (
                            <button
                              key={item.key}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              onClick={() => setWorkbenchTab(item.key)}
                              className={cn(
                                'flex-1 rounded-md px-2 py-1.5 text-[12px] font-medium transition-colors',
                                active
                                  ? 'bg-surface text-brand-strong shadow-xs'
                                  : 'text-fg-muted hover:text-fg',
                              )}
                            >
                              {item.label}
                            </button>
                          );
                        })}
                      </div>
                      {/* 日期切换：行程视图下展示 */}
                      {workbenchTab === 'itinerary' ? (
                        <div className="scrollbar-slim -mx-1 flex gap-1.5 overflow-x-auto px-1">
                          {days.map((day, index) => {
                            const active = index === safeDayIndex;
                            const isDropTarget = dropDayIndex === day.day_index && index !== safeDayIndex;
                            return (
                              <button
                                key={day.day_index}
                                type="button"
                                aria-pressed={active}
                                onClick={() => handleSelectDay(index)}
                                onDragOver={(event) => {
                                  if (index === safeDayIndex || mutationBlocked) return;
                                  event.preventDefault();
                                  event.dataTransfer.dropEffect = 'move';
                                  if (dropDayIndex !== day.day_index) setDropDayIndex(day.day_index);
                                }}
                                onDragLeave={() => {
                                  if (dropDayIndex === day.day_index) setDropDayIndex(null);
                                }}
                                onDrop={(event) => {
                                  event.preventDefault();
                                  setDropDayIndex(null);
                                  const key = event.dataTransfer.getData('text/plain');
                                  if (key && index !== safeDayIndex) {
                                    void handleMoveActivityToDay(key, day.day_index);
                                  }
                                }}
                                className={cn(
                                  'flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-[11px] transition-colors',
                                  isDropTarget
                                    ? 'border-brand bg-brand/15 text-brand-strong ring-2 ring-brand/40'
                                    : active
                                      ? 'border-brand/25 bg-brand-soft text-brand-strong'
                                      : 'border-line bg-surface/70 text-fg hover:bg-surface-2',
                                )}
                              >
                                <span className="font-medium">第 {index + 1} 天</span>
                                <span className={cn('tabular', active ? 'text-brand-strong' : 'text-fg-muted')}>
                                  {day.date?.slice(5) ?? '日期未定'}
                                </span>
                              </button>
                            );
                          })}
                          <TripWeatherChip
                            tripId={tripId}
                            day={selectedDay}
                            days={days}
                            destination={detail.summary.destination}
                          />
                        </div>
                      ) : null}
                    </div>

                    {/* 面板主体：按 workbenchTab 切换，桌面端在这里独立滚动 */}
                    <div className="scrollbar-slim min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-2.5" data-itinerary-scroll>
                      <WorkspaceStatus compact detail={detail} notice={notice} planning={planning} planProgress={planProgress} onDismiss={() => setNotice(null)} />

                      {workbenchTab === 'itinerary' ? (
                        <>
                          <div
                            id="workspace-panel-itinerary" role="tabpanel" aria-labelledby="workspace-tab-itinerary"
                            className={cn(
                              planning && 'pointer-events-none opacity-60',
                              !showTimeline && 'hidden md:block',
                            )}
                            aria-busy={planning || undefined}
                          >
                            {selectedDay ? (
                              <DayTimeline
                                day={selectedDay}
                                selectedKey={selectedKey}
                                onSelectActivity={handleSelectActivity}
                                onDeleteActivity={handleDeleteActivity}
                                onMoveActivity={handleMoveActivity}
                                onReorderDay={(dayIndex, keys) => void handleReorderDay(dayIndex, keys)}
                                onToggleLock={handleToggleLock}
                                busyKey={busyKey}
                                readonly={readonly}
                                review={<PlanReview detail={detail} onLocate={(dayIndex, key) => {
                                  handleSelectDay(dayIndex);
                                  handleSelectActivity(key);
                                }} />}
                              />
                            ) : (
                              <EmptyState
                                title="这一天还没有安排"
                                description="这一天尚无活动，可在「工具与导出」中调整偏好并重新规划。"
                              />
                            )}
                          </div>

                          {selectedDay ? (
                            <div id="workspace-panel-experience" role="tabpanel" aria-labelledby="workspace-tab-experience" className={cn(!showExperience && 'hidden md:block')}>
                              <DayExperiencePanel day={selectedDay} />
                            </div>
                          ) : null}

                          <MealPlanPanel
                            day={selectedDay}
                            currency={detail.summary.currency || 'CNY'}
                            onReplaceMeal={(activityKey) => void handleSearchMealAlternatives(activityKey)}
                            mealCandidates={mealCandidates}
                            onCommitMealCandidate={(candidateId) => void handleCommitMealCandidate(candidateId)}
                            replacingKey={replacingMealKey}
                            committingCandidateId={committingCandidateId}
                            replaceBlockedReason={mealReplaceBlockedReason}
                            className={cn(!showTimeline && 'hidden md:block')}
                          />

                          <div className={cn(!showTimeline && 'hidden md:block')}>
                            <IssuesPanel
                              issues={detail.issues}
                              selectedDayIndex={safeDayIndex}
                              onSelectDay={handleSelectDay}
                            />
                          </div>
                        </>
                      ) : null}

                      {workbenchTab === 'preflight' ? (
                        <div className="space-y-3">
                          <div className="flex flex-wrap gap-2">
                            <Link href={`/trips/${encodeURIComponent(tripId)}/reservations`} className={SECONDARY_LINK_CLASSES}>
                              交通、住宿与预约记录
                            </Link>
                            {!isEmpty ? (
                              <Link href={`/trips/${encodeURIComponent(tripId)}/go`} className={SECONDARY_LINK_CLASSES}>
                                打开出行执行视图
                              </Link>
                            ) : null}
                          </div>
                          <PreflightChecklist
                            key={`preflight-tab:${tripId}:${detail.plan_version}`}
                            report={currentPreflight?.report ?? null}
                            loading={preflightLoading}
                            busy={mutationBlocked}
                            error={currentPreflight?.error ?? null}
                            message={currentPreflight?.message ?? null}
                            pageVersion={detail.plan_version}
                            onLoad={handleLoadPreflight}
                            onCheck={handleCheckPreflight}
                            onLocate={(item) => {
                              setWorkbenchTab('itinerary');
                              handleLocatePreflight(item);
                            }}
                          />
                        </div>
                      ) : null}

                      {workbenchTab === 'budget' ? (
                        <div className="space-y-3">
                          <div className="flex flex-wrap gap-2">
                            <Link href={`/trips/${encodeURIComponent(tripId)}/recap`} className={SECONDARY_LINK_CLASSES}>
                              实付账本与出行复盘
                            </Link>
                          </div>
                          <BudgetEditor
                            key={`budget-tab:${tripId}:${budgetReport?.state_token ?? 'unread'}`}
                            report={budgetReport}
                            loading={budgetLoading}
                            busy={mutationBlocked}
                            error={budgetError}
                            message={budgetMessage}
                            onLoad={handleLoadBudget}
                            onSave={handleSaveBudget}
                            onPlan={handleBudgetPlan}
                            planBudget={detail.planning_budget}
                          />
                        </div>
                      ) : null}

                      {workbenchTab === 'tools' ? (
                        <div className="space-y-3">
                          <OverviewPanel
                            detail={detail}
                            onSelectDay={(index) => {
                              handleSelectDay(index);
                              setWorkbenchTab('itinerary');
                            }}
                          />
                          {editControls}
                        </div>
                      ) : null}
                    </div>
                    <div className={cn(mobileMode !== 'itinerary' && 'hidden md:block')}>
                      <TripAiComposer
                        key={tripId}
                        dayIndex={safeDayIndex}
                        busy={mutationBlocked}
                        onPlan={handlePlanRequest}
                        onOpenTools={() => {
                          setWorkbenchTab('tools');
                          openTools();
                        }}
                      />
                    </div>
                  </div>
                </div>
              </section>
            )}

            <p className="pt-1 text-[12px] leading-relaxed text-fg-muted md:sr-only">
              {describeDataSource(detail)}
            </p>

            {mobileMode === 'map' && selectedDay ? (
              <MobileTripDrawer
                covered={detailOpen}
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
                          onClick={event => handleSelectActivity(activity.key, event.detail === 0)}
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
  onSelectActivity: (activityKey: string, focusDetails?: boolean) => void;
  compactNotice: boolean;
}) {
  return (
    // map-fill 让画布跟着容器高度走（覆盖 MapView 的像素高度）。
    // 窄屏下容器高度是 auto，map-canvas 仍有确定高度，地图可正常初始化。
    <div className="map-fill h-full">
      <MapView
        activities={activities}
        selectedKey={selectedKey}
        onSelectActivity={onSelectActivity}
        className="map-fill h-full"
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
