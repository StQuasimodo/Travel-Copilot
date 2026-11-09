/**
 * 地图图例。
 *
 * 为什么必须有它：地图上的线型本身就是一种"断言" —— 实线暗示"这是真实可走的路线"。
 * 因此每种线型都必须在图例里写明含义，尤其是"示意连线"必须明确标注为非真实道路路线，
 * 否则用户会把示意连线当成导航路径（见 AGENTS.md §3.1/§3.2）。
 */

export interface MapLegendProps {
  /** 当前底图提供方名称，例如「高德地图」或从瓦片署名推导出的名称 */
  providerLabel: string;
  /** key = 已配置地图厂商 Key；no-key = 免 Key 底图 */
  mode: 'key' | 'no-key';
  /** 是否存在真实路线段；存在时同时说明实线/虚线两种状态（某一段属于哪种由数据决定） */
  hasRealRoutes: boolean;
  /** 是否存在示意连线（非真实道路路线） */
  hasSchematicLines: boolean;
}

export function MapLegend({
  providerLabel,
  mode,
  hasRealRoutes,
  hasSchematicLines,
}: MapLegendProps) {
  return (
    <details className="glass-panel-solid max-w-sm rounded-xl border border-line px-3 text-[11px] leading-relaxed text-fg-muted">
      <summary className="cursor-pointer py-2.5 font-medium text-fg">{hasSchematicLines ? '示意连线 · 非真实道路路线' : hasRealRoutes ? '路线图例与数据来源' : '地点图例与数据来源'}</summary>
      <div className="max-h-44 space-y-1.5 overflow-y-auto pb-3">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-fg">底图：{providerLabel}</span>
        <span className="rounded-full border border-line bg-surface px-1.5 py-0.5 text-[10px] text-fg-muted">
          {mode === 'key' ? '厂商 Key 模式' : '免 Key 模式'}
        </span>
      </p>

      <ul className="space-y-1">
        <li className="flex items-center gap-2">
          <span
            aria-hidden
            className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-surface-3 text-[9px] font-semibold text-brand-fg"
          >
            1
          </span>
          标记编号与时间轴顺序一致，点击标记或卡片会双向高亮
        </li>

        {hasRealRoutes ? (
          <>
            <li className="flex items-center gap-2">
              <span
                aria-hidden
                className="inline-block h-0 w-6 shrink-0 border-t-2 border-solid border-line-strong"
              />
              实线：已核实的真实路线
            </li>
            <li className="flex items-center gap-2">
              <span
                aria-hidden
                className="inline-block h-0 w-6 shrink-0 border-t-2 border-dashed border-line-strong"
              />
              虚线：路线未验证，耗时未知
            </li>
          </>
        ) : null}

        {hasSchematicLines ? (
          <li className="flex items-center gap-2">
            <span
              aria-hidden
              className="inline-block h-0 w-6 shrink-0 border-t-2 border-dotted border-line-strong opacity-60"
            />
            示意连线（非真实道路路线）
          </li>
        ) : null}
      </ul>

      {mode === 'no-key' ? (
        <p className="text-[10px] text-fg-muted">
          免 Key 模式只负责底图渲染：地点搜索与路径规划需要地图厂商 Key，未配置时这两项功能不可用；
          地图也不会用直线距离冒充真实路线。
        </p>
      ) : null}
      </div>
    </details>
  );
}
