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
    <div className="space-y-1.5 rounded-xl border border-sand-200 bg-sand-50 px-3 py-2 text-[11px] leading-relaxed text-sand-600">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-sand-700">底图：{providerLabel}</span>
        <span className="rounded-full border border-sand-300 bg-white px-1.5 py-0.5 text-[10px] text-sand-500">
          {mode === 'key' ? '厂商 Key 模式' : '免 Key 模式'}
        </span>
      </p>

      <ul className="space-y-1">
        <li className="flex items-center gap-2">
          <span
            aria-hidden
            className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-sand-500 text-[9px] font-semibold text-white"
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
                className="inline-block h-0 w-6 shrink-0 border-t-2 border-solid border-sand-500"
              />
              实线：已核实的真实路线
            </li>
            <li className="flex items-center gap-2">
              <span
                aria-hidden
                className="inline-block h-0 w-6 shrink-0 border-t-2 border-dashed border-sand-400"
              />
              虚线：路线未验证，耗时未知
            </li>
          </>
        ) : null}

        {hasSchematicLines ? (
          <li className="flex items-center gap-2">
            <span
              aria-hidden
              className="inline-block h-0 w-6 shrink-0 border-t-2 border-dotted border-sand-400 opacity-60"
            />
            示意连线（非真实道路路线）
          </li>
        ) : null}
      </ul>

      {mode === 'no-key' ? (
        <p className="text-[10px] text-sand-500">
          免 Key 模式只负责底图渲染：地点搜索与路径规划需要地图厂商 Key，未配置时这两项功能不可用；
          地图也不会用直线距离冒充真实路线。
        </p>
      ) : null}
    </div>
  );
}
