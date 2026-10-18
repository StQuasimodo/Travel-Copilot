'use client';

import { Clock, MapPin, Navigation, Star, X } from 'lucide-react';
import { useEffect } from 'react';

import { PlaceImage } from '@/components/ui/place-image';
import { buildImageQuery, usePlaceImage } from '@/lib/use-place-image';
import { ACTIVITY_KIND_LABELS, SOURCE_LABELS } from '@/lib/activity-kinds';
import { amapNavigationUrl, formatDistance, formatMoney } from '@/lib/format';
import type { Activity } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * 右侧地点详情浮层。
 *
 * 设计取舍：
 * - 与左侧行程面板共用玻璃令牌，形成左右平衡，而不是再造一套卡片风格；
 * - 字段按"有数据才显示"处理：评分、营业时间、交通、游客经验都先判空，
 *   没有就整行隐藏或显示明确的"暂无数据"，绝不用编造内容把版面填满；
 * - 主图用 PlaceImage，当前无图源时是类型色渐变占位，
 *   接入真实图片后无需改这里。
 *
 * 交互：关闭按钮、外部地图入口；容器复用（切换地点时不重新挂载），
 * 避免整张卡片闪烁。
 */
export function PlaceDetailCard({
  activity,
  onClose,
  className,
}: {
  activity: Activity;
  onClose: () => void;
  className?: string;
}) {
  const place = activity.place;

  /*
   * 只为**真实 POI** 请求图片。
   * 演示数据（provider === 'none'）没有真实地点与之对应，
   * 用图源搜出来的图并不属于它 —— 拿它当实景就是在编造。
   * 这类地点直接显示渐变占位。
   */
  const isRealPlace = Boolean(place && place.provider !== 'none');
  const imageQuery = place && isRealPlace ? buildImageQuery(place) : null;
  const { image } = usePlaceImage(imageQuery, { enabled: isRealPlace });

  // Esc 关闭：浮层是覆盖在地图上的，用户需要能快速退出
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (!place) {
    return null;
  }

  const navigationUrl = amapNavigationUrl(
    place.location.lng,
    place.location.lat,
    place.name,
  );
  const evidence = activity.evidence;
  const transit = activity.transit_from_previous;

  return (
    <aside
      aria-label={`地点详情：${place.name}`}
      className={cn(
        'glass-panel-solid animate-pop-in flex max-h-[calc(100dvh-6rem)] w-[22rem] flex-col overflow-hidden rounded-panel',
        className,
      )}
    >
      {/* 主图 + 关闭按钮。关闭按钮压在图右上，用半透明底保证在亮暗图上都可见 */}
      <div className="relative shrink-0">
        <PlaceImage
          /*
           * 图源优先级：
           *   1. 地图服务商 POI 自带实景图 —— 图片就是这个地点，匹配度最高
           *   2. 外部图库按关键词检索的参考图 —— 实测匹配度不稳，仅作兜底
           *   3. 类型色渐变占位
           */
          src={place.photo_urls?.[0] ?? image?.url}
          alt={`${place.name}的图片`}
          kind={place.kind}
          aspect="video"
          rounded="rounded-none"
          attribution={place.photo_urls?.length ? null : image?.attribution}
          attributionHref={place.photo_urls?.length ? undefined : (image?.source_page_url ?? undefined)}
        />
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭地点详情"
          className="absolute right-2 top-2 flex size-8 items-center justify-center rounded-pill bg-black/35 text-white backdrop-blur-sm transition-colors duration-150 hover:bg-black/55"
        >
          <X className="size-4" aria-hidden />
        </button>
        {/* 底部渐隐，让下方标题区与图片过渡自然，也提升白字可读性 */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/25 to-transparent"
        />
      </div>

      <div className="scrollbar-slim min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {/* 图片说明：图源是按关键词检索的通用图库，不保证是该地点实拍。
            不加这句会让一张不相关的照片看起来像"这个地方长这样"。 */}
        {/* 只有走外部图库时才需要这句说明；POI 自带图就是该地点的实景 */}
        {!place.photo_urls?.length && image ? (
          <p className="text-[11px] leading-relaxed text-fg-subtle">
            上方为按关键词检索的参考图，不保证是该地点实拍。
          </p>
        ) : null}

        {/* 名称与类别 */}
        <div className="space-y-1">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-[15px] font-semibold leading-snug text-fg">{place.name}</h2>
            <span className="mt-0.5 shrink-0 rounded-pill bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">
              {ACTIVITY_KIND_LABELS[place.kind]}
            </span>
          </div>
          {place.category ? (
            <p className="text-[12px] text-fg-muted">{place.category}</p>
          ) : null}
        </div>

        {/* 评分：只有真实评分才显示。演示数据没有评分，这里会整行隐藏 */}
        {place.rating !== null ? (
          <div className="flex items-center gap-1.5 text-[12px]">
            <Star className="size-3.5 fill-warning text-warning" aria-hidden />
            <span className="font-medium tabular text-fg">{place.rating.toFixed(1)}</span>
            <span className="text-fg-subtle">
              来自 {SOURCE_LABELS[place.source] ?? place.source}
            </span>
          </div>
        ) : null}

        <dl className="space-y-2 text-[12px]">
          {place.address ? (
            <div className="flex gap-2">
              <dt className="shrink-0 text-fg-subtle">
                <MapPin className="mt-0.5 size-3.5" aria-hidden />
                <span className="sr-only">地址</span>
              </dt>
              <dd className="leading-relaxed text-fg-muted">{place.address}</dd>
            </div>
          ) : null}

          {/* 营业时间：来自 POI 结构化字段；没有就写"未知"，不写"营业中" —— 
              营业状态需要实时数据，仅凭时段推断并不可靠 */}
          <div className="flex gap-2">
            <dt className="shrink-0 text-fg-subtle">
              <Clock className="mt-0.5 size-3.5" aria-hidden />
              <span className="sr-only">营业时间</span>
            </dt>
            <dd className="leading-relaxed text-fg-muted">
              {place.opening_hours ? (
                formatOpeningHours(place.opening_hours)
              ) : (
                <span className="text-fg-subtle">营业时间未知（POI 未提供结构化字段）</span>
              )}
            </dd>
          </div>

          <div className="flex gap-2">
            <dt className="shrink-0 text-fg-subtle">
              <Navigation className="mt-0.5 size-3.5" aria-hidden />
              <span className="sr-only">停留与交通</span>
            </dt>
            <dd className="leading-relaxed text-fg-muted">
              停留 {activity.duration_minutes} 分钟
              {transit ? (
                <>
                  {' · '}
                  {transit.verified && transit.duration_minutes !== null
                    ? `从上一站 ${formatDistance(transit.distance_meters)}，约 ${transit.duration_minutes} 分钟`
                    : '从上一站的路程未取得真实路线'}
                </>
              ) : (
                <span className="text-fg-subtle"> · 当日首个地点</span>
              )}
            </dd>
          </div>
        </dl>

        {/* AI 推荐理由：模型产出的解释，标明来源不是"事实" */}
        {activity.reason ? (
          <div className="rounded-lg bg-surface-2 px-3 py-2">
            <p className="text-[11px] font-medium text-fg-subtle">安排理由</p>
            <p className="mt-0.5 text-[12px] leading-relaxed text-fg-muted">{activity.reason}</p>
          </div>
        ) : null}

        {/* 游客经验：产品核心差异点。没有数据时明确说没有，不编造 */}
        <div className="space-y-1.5 border-t border-line pt-3">
          <p className="text-[11px] font-medium text-fg-subtle">
            游客经验
            {evidence.length > 0 ? (
              <span className="ml-1 font-normal text-fg-subtle">（{evidence.length} 条）</span>
            ) : null}
          </p>
          {evidence.length > 0 ? (
            <ul className="space-y-1.5">
              {evidence.slice(0, 3).map((item, index) => (
                <li key={`${item.source}-${index}`} className="text-[12px] leading-relaxed">
                  <p className="text-fg-muted">{item.summary}</p>
                  <p className="mt-0.5 text-[11px] text-fg-subtle">
                    {item.source_label}
                    {item.is_sample_data ? ' · 示例数据' : ''}
                    {item.contradictory ? ' · 说法互相矛盾' : ''}
                    {item.published_at ? ` · ${item.published_at.slice(0, 10)}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[12px] leading-relaxed text-fg-subtle">
              暂无游客经验。后端目前没有接入经验数据源，这里不会用示例内容填充。
            </p>
          )}
        </div>

        {/* 操作：外部地图是真实可用的出口；其余操作当前没有后端支撑，不渲染假按钮 */}
        <div className="flex items-center gap-2 border-t border-line pt-3">
          {navigationUrl ? (
            <a
              href={navigationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-brand px-3 text-[12px] font-medium text-brand-fg transition-colors duration-150 hover:bg-brand-hover"
            >
              <Navigation className="size-3.5" aria-hidden />
              在地图应用中打开
            </a>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-9 items-center justify-center rounded-lg border border-line px-3 text-[12px] font-medium text-fg-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg"
          >
            返回地图
          </button>
        </div>

        {place.ticket.amount !== null ? (
          <p className="text-[11px] text-fg-subtle">
            门票参考 {formatMoney(place.ticket.amount)}
            {place.ticket.note ? `（${place.ticket.note}）` : ''}
          </p>
        ) : null}
      </div>
    </aside>
  );
}

/** 把结构化营业时间格式化成一行可读文本 */
function formatOpeningHours(hours: NonNullable<Activity['place']>['opening_hours']): string {
  if (!hours) return '';
  /*
   * 只做展示，不推断"当前是否营业" —— 那需要实时数据，
   * 仅凭时段推断会把"看起来在营业时间内"说成营业中，属于编造状态。
   */
  const parts: string[] = [];
  if (hours.open_time && hours.close_time) {
    parts.push(`${hours.open_time}–${hours.close_time}`);
  }
  if (hours.closed_days.length > 0) {
    const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    parts.push(`${hours.closed_days.map((d) => names[d] ?? `星期${d}`).join('、')}休息`);
  }
  if (hours.raw_text) parts.push(hours.raw_text);
  if (!hours.verified) parts.push('未经核实');
  return parts.length > 0 ? parts.join(' · ') : '营业时间未知';
}
