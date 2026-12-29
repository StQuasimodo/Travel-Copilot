'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { scrollBehavior } from '@/lib/motion';
import type { WorkspaceNotice as Notice } from '@/components/trip/workspace-status';
import type { WorkspaceMode } from '@/components/trip/mobile-workspace-tabs';
import { ApiError, commitReplacement, deleteActivity, duplicateTrip, getActiveMapConfig, getPlanProgress, getTrip, lockActivity, moveActivity, planTrip, reorderDay, searchMealAlternatives, setTripDates, restoreVersion, reviewRequirements, getBudget, saveBudget, getTripExport, getPreflight, savePreflight, getSchedule, scheduleActivity, updateActivity, type MealCandidate, type PlanProgress } from '@/lib/api';
import { usePlanVersions } from '@/lib/use-plan-versions';
import { preflightContext } from '@/lib/preflight';
import type { ActiveMapConfig, Activity, PreflightItem, PreflightReport, PlanRequestPayload, PlanTrigger, ReplanResponse, TripDetail, RestoreVersionPayload, RequirementReview, BudgetReport, SaveBudgetPayload, TripExportSnapshot, ScheduleReport, SchedulePayload } from '@/lib/types';

const PLAN_TRIGGER_TITLES: Record<PlanTrigger, string> = {
  initial: '已生成行程',
  preferences_changed: '已按新偏好重新规划',
  natural_language: '已按你的要求重新规划',
  manual_edit: '已更新行程',
  regenerate: '已重新规划',
  restore_version: '已恢复历史版本',
};

function findActivity(detail: TripDetail, activityKey: string): Activity | undefined {
  for (const day of detail.itinerary.days) {
    const matched = day.activities.find((activity) => activity.key === activityKey);
    if (matched) return matched;
  }
  return undefined;
}

function noticeFromApiError(caught: unknown, title: string): Notice {
  if (caught instanceof ApiError) {
    const tone: Notice['tone'] = ['INSTRUCTION_UNSUPPORTED', 'PLAN_IN_PROGRESS'].includes(caught.code)
      ? 'info'
      : ['PLAN_DEADLINE_EXCEEDED', 'PLAN_BUDGET_EXCEEDED'].includes(caught.code)
        ? 'warning'
        : caught.isConfigurationError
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

export function useTripWorkspace(tripId: string) {
  const selectionTrigger = useRef<HTMLElement | null>(null);
  const toolsRef = useRef<HTMLDetailsElement | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailFocusRequest, setDetailFocusRequest] = useState(0);
  const [detail, setDetail] = useState<TripDetail | null>(null);
  const versionHistory = usePlanVersions(tripId, detail?.plan_version ?? 0);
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
  const [replacingMealKey, setReplacingMealKey] = useState<string | null>(null);
  const [committingCandidateId, setCommittingCandidateId] = useState<string | null>(null);
  const [mealCandidates, setMealCandidates] = useState<{ activityKey: string; notice: string; items: MealCandidate[] } | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planProgress, setPlanProgress] = useState<PlanProgress | null>(null);
  const [savingDates, setSavingDates] = useState(false);
  const [budgetReport, setBudgetReport] = useState<BudgetReport | null>(null);
  const [preflightState, setPreflightState] = useState<{ context: string; report: PreflightReport | null; error: string | null; message: string | null } | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [savingPreflight, setSavingPreflight] = useState(false);
  const [scheduleReport, setScheduleReport] = useState<ScheduleReport | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState(false), [scheduling, setScheduling] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const preflightReading = useRef(false);
  const scheduleReading = useRef(false);
  const [budgetLoading, setBudgetLoading] = useState(false);
  const [savingBudget, setSavingBudget] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [budgetMessage, setBudgetMessage] = useState<string | null>(null);
  const budgetReading = useRef(false);
  const [requirementReview, setRequirementReview] = useState<RequirementReview | null>(null);
  const [checkingRequirements, setCheckingRequirements] = useState(false);
  const [requirementError, setRequirementError] = useState<string | null>(null);
  const reviewInFlight = useRef(false);
  const [restoringVersion, setRestoringVersion] = useState(false);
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
    setDetailOpen(false);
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
    if (node?.getClientRects().length) node.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
  }, [selectedKey]);

  // 规划进行中轻量轮询阶段进度，结束立即停止
  useEffect(() => {
    if (!planning || !tripId) {
      setPlanProgress(null);
      return;
    }
    let active = true;
    const poll = () => {
      void getPlanProgress(tripId)
        .then((data) => {
          if (active) setPlanProgress(data);
        })
        .catch(() => undefined);
    };
    poll();
    const timer = setInterval(poll, 800);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [planning, tripId]);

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
      if (!tripId || inFlightRef.current) return false;
      inFlightRef.current = true;
      setPlanning(true);
      setNotice(null);
      try {
        const response = await planTrip(tripId, payload);
        applyReplanResponse(
          response,
          PLAN_TRIGGER_TITLES[response.trigger] ?? '行程已更新',
        );
        return true;
      } catch (caught: unknown) {
        const notice = noticeFromApiError(caught, '规划失败');
        if (caught instanceof ApiError && !notice.hint) {
          if (caught.isConfigurationError) notice.hint = '请回首页查看模型和地点检索的配置状态。修改 .env 后重启应用。';
          else if (['PLAN_DEADLINE_EXCEEDED', 'PLAN_BUDGET_EXCEEDED'].includes(caught.code)) {
            notice.hint = '可先减少必去地点或缩小规划范围，再提交。';
          }
        }
        setNotice(notice);
        return false;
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
      return runPlan(payload);
    },
    [runPlan],
  );

  const handleSaveDates = async (startDate: string): Promise<boolean> => {
    if (!tripId || inFlightRef.current) return false;
    inFlightRef.current = true;
    setSavingDates(true);
    setNotice(null);
    try {
      const updated = await setTripDates(tripId, startDate);
      setDetail(updated);
      setNotice({ tone: 'info', title: '已保存出发日期',
        message: '地点、顺序和预算已保留，日期与时间轴已重新计算。请检查校验提示，并核实营业、预约和新日期路线。' });
      return true;
    } catch (caught: unknown) {
      setNotice(noticeFromApiError(caught, '保存日期失败'));
      return false;
    } finally {
      inFlightRef.current = false;
      setSavingDates(false);
    }
  };

  const handleRegenerate = () => {
    void runPlan({ regenerate: true });
  };

  const handleLoadBudget = async (): Promise<void> => {
    if (budgetReading.current) return;
    budgetReading.current = true; setBudgetLoading(true); setBudgetError(null); setBudgetMessage(null);
    try { setBudgetReport(await getBudget(tripId)); }
    catch (caught: unknown) { setBudgetError(noticeFromApiError(caught, '费用读取失败').message); }
    finally { budgetReading.current = false; setBudgetLoading(false); }
  };

  const handleBudgetPlan = async (payload: PlanRequestPayload): Promise<boolean> => {
    const success = await runPlan(payload);
    if (success) await handleLoadBudget();
    else setBudgetError('按费用规划未完成，原方案与已保存填报保留。请查看上方规划提示；状态已变化时先刷新分类费用。');
    return success;
  };

  const handleSaveBudget = async (payload: SaveBudgetPayload): Promise<boolean> => {
    if (inFlightRef.current) return false;
    inFlightRef.current = true; setSavingBudget(true); setBudgetError(null); setBudgetMessage(null);
    try {
      setBudgetReport(await saveBudget(tripId, payload));
      setBudgetMessage('分类费用已保存，请结合缺项提示核对。原有行程安排和地图费用仍保留。');
      return true;
    } catch (caught: unknown) { setBudgetError(noticeFromApiError(caught, '费用保存失败').message); return false; }
    finally { inFlightRef.current = false; setSavingBudget(false); }
  };

  const handleReviewRequirements = async (): Promise<void> => {
    if (reviewInFlight.current) return;
    reviewInFlight.current = true; setCheckingRequirements(true); setRequirementError(null);
    try { setRequirementReview(await reviewRequirements(tripId)); }
    catch (caught: unknown) { setRequirementError(noticeFromApiError(caught, '需求检查失败').message); }
    finally { reviewInFlight.current = false; setCheckingRequirements(false); }
  };

  const handleClarifiedPlan = async (payload: PlanRequestPayload): Promise<boolean> => {
    const success = await runPlan(payload);
    if (success) setRequirementReview(null);
    return success;
  };

  const handleRestoreVersion = async (version: number, payload: RestoreVersionPayload): Promise<string | null> => {
    if (!tripId || inFlightRef.current) return '当前有操作正在进行，请稍后重试。';
    inFlightRef.current = true;
    setRestoringVersion(true); setNotice(null);
    try {
      const updated = await restoreVersion(tripId, version, payload);
      setDetail(updated); setSelectedKey(null); setSelectedDayIndex(0);
      setNotice({ tone: 'info', title: '已恢复历史安排',
        message: `已另存为方案 v${updated.plan_version} 并重新排程与校验，旧历史全部保留。请继续核实相关信息。` });
      return null;
    } catch (caught: unknown) {
      const message = noticeFromApiError(caught, '恢复版本失败');
      setNotice(message);
      return message.message;
    } finally {
      inFlightRef.current = false; setRestoringVersion(false);
    }
  };

  const handleSelectActivity = useCallback((activityKey: string, focusDetails = false) => {
    selectionTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelectedKey(activityKey);
    setDetailFocusRequest(previous => focusDetails ? previous + 1 : 0);
    setDetailOpen(true);
  }, []);

  const closeDetails = useCallback(() => {
    setDetailOpen(false);
    // 保留地图选择，关闭详情不会重建标记或丢失原有选中上下文。
    requestAnimationFrame(() => {
      const trigger = selectionTrigger.current;
      if (trigger?.getClientRects().length) trigger.focus({ preventScroll: true });
    });
  }, []);

  const openTools = useCallback(() => {
    if (!toolsRef.current) return;
    toolsRef.current.open = true;
    toolsRef.current.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    toolsRef.current.querySelector('summary')?.focus();
  }, []);

  const handleSelectDay = (index: number) => {
    setSelectedDayIndex(index);
    setDetailOpen(false);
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

  const handleUpdateActivity = async (
    activityKey: string,
    payload: { duration_minutes?: number; tips?: string[] },
  ): Promise<boolean> => {
    if (!tripId || inFlightRef.current) return false;
    inFlightRef.current = true;
    setBusyKey(activityKey);
    setNotice(null);
    try {
      const response = await updateActivity(tripId, activityKey, payload);
      applyReplanResponse(response, '已更新活动时长与备注');
      return true;
    } catch (caught: unknown) {
      setNotice(noticeFromApiError(caught, '更新活动失败'));
      return false;
    } finally {
      inFlightRef.current = false;
      setBusyKey(null);
    }
  };

  const handleReorderDay = async (dayIndex: number, orderedKeys: string[]): Promise<void> => {
    if (!tripId || inFlightRef.current) return;
    inFlightRef.current = true;
    setBusyKey(orderedKeys[0] ?? 'reorder');
    setNotice(null);
    try {
      const response = await reorderDay(tripId, dayIndex, orderedKeys);
      applyReplanResponse(response, '已按拖拽顺序重排当天行程');
    } catch (caught: unknown) {
      setNotice(noticeFromApiError(caught, '拖拽排序失败'));
    } finally {
      inFlightRef.current = false;
      setBusyKey(null);
    }
  };

  const handleMoveActivityToDay = async (activityKey: string, targetDayIndex: number): Promise<void> => {
    if (!tripId || !detail || inFlightRef.current) return;
    const source = findActivity(detail, activityKey);
    if (!source || source.day_index === targetDayIndex) return;
    inFlightRef.current = true;
    setBusyKey(activityKey);
    setNotice(null);
    try {
      const currentSchedule = await getSchedule(tripId);
      const response = await scheduleActivity(tripId, activityKey, {
        state_token: currentSchedule.state_token,
        expected_current_version: detail.plan_version,
        source_day_index: source.day_index,
        target_day_index: targetDayIndex,
      });
      applyReplanResponse(response, `已将「${source.title}」移至第 ${targetDayIndex + 1} 天`);
      setSelectedDayIndex(targetDayIndex);
      setSelectedKey(activityKey);
    } catch (caught: unknown) {
      setNotice(noticeFromApiError(caught, '跨日拖拽移动失败'));
    } finally {
      inFlightRef.current = false;
      setBusyKey(null);
    }
  };

  const handleDuplicateTrip = async (): Promise<string | null> => {
    if (!tripId || inFlightRef.current) return null;
    inFlightRef.current = true;
    setNotice(null);
    try {
      const cloned = await duplicateTrip(tripId);
      return cloned.summary.id;
    } catch (caught: unknown) {
      setNotice(noticeFromApiError(caught, '复制行程失败'));
      return null;
    } finally {
      inFlightRef.current = false;
    }
  };

  const handleSearchMealAlternatives = async (activityKey: string): Promise<void> => {
    if (!tripId || !detail || inFlightRef.current) return;
    const target = findActivity(detail, activityKey);
    if (!target) return;
    inFlightRef.current = true;
    setReplacingMealKey(activityKey);
    setNotice(null);
    try {
      const currentSchedule = await getSchedule(tripId);
      const res = await searchMealAlternatives(tripId, {
        day_index: target.day_index,
        activity_key: activityKey,
        state_token: currentSchedule.state_token,
      });
      setMealCandidates({ activityKey, notice: res.notice, items: res.candidates });
    } catch (caught: unknown) {
      setNotice(noticeFromApiError(caught, '搜索周边餐厅失败'));
    } finally {
      inFlightRef.current = false;
      setReplacingMealKey(null);
    }
  };

  const handleCommitMealCandidate = async (candidateId: string): Promise<void> => {
    if (!tripId || inFlightRef.current) return;
    inFlightRef.current = true;
    setCommittingCandidateId(candidateId);
    setNotice(null);
    try {
      const updated = await commitReplacement(tripId, candidateId);
      setDetail(updated);
      setMealCandidates(null);
      setNotice({
        tone: 'success',
        title: '已替换餐厅',
        message: `已更新到方案 v${updated.plan_version}，并重新排程与校验。`,
      });
    } catch (caught: unknown) {
      setNotice(noticeFromApiError(caught, '替换餐厅失败'));
    } finally {
      inFlightRef.current = false;
      setCommittingCandidateId(null);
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
  const readonly = false;
  const operationBusy = planning || savingDates || restoringVersion || savingBudget || savingPreflight || exporting || scheduling || scheduleLoading || busyKey !== null;
  const mutationBlocked = readonly || operationBusy;
  const checklistContext = preflightContext(detail, budgetReport?.state_token);
  const currentPreflight = preflightState?.context === checklistContext ? preflightState : null;

  const handleLoadSchedule = async (): Promise<void> => {
    if (scheduleReading.current || inFlightRef.current) return;
    scheduleReading.current = true; setScheduleLoading(true); setScheduleError(null); setScheduleReport(null);
    try { setScheduleReport(await getSchedule(tripId)); }
    catch (caught) { setScheduleError(caught instanceof Error ? caught.message : '无法读取当前安排。'); }
    finally { scheduleReading.current = false; setScheduleLoading(false); }
  };
  const handleSchedule = async (key: string, payload: SchedulePayload): Promise<boolean> => {
    if (inFlightRef.current) return false;
    inFlightRef.current = true; setScheduling(true); setScheduleError(null);
    try {
      applyReplanResponse(await scheduleActivity(tripId, key, payload), '已调整日期与时段');
      setScheduleReport(null); setSelectedDayIndex(payload.target_day_index); setSelectedKey(key); return true;
    } catch (caught) { setScheduleError(caught instanceof Error ? caught.message : '局部调整失败。'); return false; }
    finally { inFlightRef.current = false; setScheduling(false); }
  };

  const handleLoadPreflight = async (): Promise<void> => {
    if (preflightReading.current || inFlightRef.current) return;
    preflightReading.current = true; setPreflightLoading(true);
    setPreflightState({ context: checklistContext, report: null, error: null, message: null });
    try {
      const report = await getPreflight(tripId);
      setPreflightState({ context: checklistContext, report, error: null, message: null });
    } catch (caught) {
      setPreflightState({ context: checklistContext, report: null, error: caught instanceof Error ? caught.message : '无法读取行前清单。', message: null });
    } finally { preflightReading.current = false; setPreflightLoading(false); }
  };

  const handleCheckPreflight = async (item: PreflightItem, checked: boolean): Promise<void> => {
    if (inFlightRef.current || preflightReading.current || !currentPreflight?.report || currentPreflight.error) return;
    inFlightRef.current = true; setSavingPreflight(true);
    try {
      const report = await savePreflight(tripId, { state_token: currentPreflight.report.state_token, item_key: item.key, checked });
      setPreflightState({ context: checklistContext, report, error: null, message: checked ? '已保存人工核对记录，原有未知和冲突仍保留。' : '已撤销该项人工核对记录。' });
    } catch (caught) {
      setPreflightState({ ...currentPreflight, message: null, error: caught instanceof Error ? caught.message : '核对记录保存失败。' });
    } finally { inFlightRef.current = false; setSavingPreflight(false); }
  };

  const handleLocatePreflight = (item: PreflightItem): void => {
    const index = days.findIndex(day => day.day_index === item.day_index);
    if (index < 0) return;
    handleSelectDay(index); setMobileMode('itinerary');
    const target = item.activity_key && days[index].activities.some(activity => activity.key === item.activity_key)
      ? item.activity_key : days[index].activities[0]?.key;
    if (target) {
      setSelectedKey(target);
      // 已选中的活动不会再次触发选中 effect；显式定位也支持连续查看同一项。
      requestAnimationFrame(() => document.getElementById(`activity-${target}`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' }));
    }
  };

  const handlePrepareExport = async (includeBudget: boolean, includePreflight: boolean, includeExecution: boolean, includeExpenses: boolean, includeReflection: boolean, includeReservations: boolean, includeReservationNotes: boolean): Promise<TripExportSnapshot | null> => {
    if (inFlightRef.current) return null;
    inFlightRef.current = true; setExporting(true); setExportError(null);
    try { return await getTripExport(tripId, includeBudget, includePreflight, includeExecution, includeExpenses, includeReflection, includeReservations, includeReservationNotes); }
    catch (caught) { setExportError(caught instanceof Error ? caught.message : '导出失败，请稍后重试。'); return null; }
    finally { inFlightRef.current = false; setExporting(false); }
  };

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

  
  return {
    operationBusy, toolsRef, detailOpen, detailFocusRequest, detail,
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
  };
}
