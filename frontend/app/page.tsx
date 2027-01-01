import { ArrowRight, BookMarked, MapPin, Route, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

import { AppHeader } from '@/components/app-header';
import { BackendStatus } from '@/components/backend-status';
import { Badge, Card, Section } from '@/components/ui';
import { getMetaOptions, listTrips, safeFetch } from '@/lib/api';
import { formatDateRange } from '@/lib/format';
import type { MetaOptions, TripSummary } from '@/lib/types';

const PILLARS: { icon: typeof MapPin; title: string; body: string }[] = [
  {
    icon: BookMarked,
    title: '真实经验负责判断',
    body: '游客经验透镜把碎片化的分享整理成可追溯的依据，并标明来源、时间与是否有多个独立来源支持。',
  },
  {
    icon: Route,
    title: 'AI 负责规划',
    body: '模型只在真实检索到的候选地点里挑选并解释理由；排程、加总与冲突判断由确定性代码完成。',
  },
  {
    icon: MapPin,
    title: '地图负责验证',
    body: '每段交通耗时来自路径规划接口，不用直线距离冒充；取不到时明确标为未知。',
  },
  {
    icon: ShieldCheck,
    title: '每个字段标来源',
    body: '地点、路线、费用分别标注已核实／估算／未知；缺少凭证时明确报错，不伪造成功结果。',
  },
];

const EMPTY_META: MetaOptions = {
  interests: [],
  interest_labels: {},
  paces: [],
  pace_labels: {},
  walking_tolerances: [],
  walking_labels: {},
  tolerances: [],
  activity_kinds: [],
  transit_modes: [],
  confidence_levels: [],
  cost_sources: [],
};

export default async function DiscoverPage() {
  const [metaResult, tripsResult] = await Promise.all([
    safeFetch(getMetaOptions, EMPTY_META),
    safeFetch(listTrips, [] as TripSummary[]),
  ]);

  const meta = metaResult.data;
  const trips = tripsResult.data;
  const backendDown = metaResult.failed || tripsResult.failed;

  // 只展示已生成过行程的条目：草稿（尚未规划）在首页没有意义，属于行程库的范畴
  const plannedTrips = trips.filter((trip) => trip.status === 'planned').slice(0, 3);

  const interests = meta.interests.map((value) => ({
    value,
    label: meta.interest_labels[value] ?? value,
  }));

  return (
    <>
      <AppHeader />

      <main>
        <section className="discover-hero border-b border-line">
          <div className="mx-auto grid max-w-[1400px] items-center gap-8 px-4 py-9 sm:px-6 sm:py-12 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] lg:gap-10 lg:px-8 lg:py-16">
            <div>
              <p className="editorial-label">Travel Copilot — Plan with evidence</p>
              <h1 className="discover-title mt-4 font-serif font-medium tracking-tight text-fg">
                <span className="block">旅行攻略负责提供灵感，</span>
                <span className="block">真实体验负责判断，</span>
                <span className="block text-brand">地图负责验证。</span>
              </h1>
              <p className="mt-5 max-w-md text-[15px] leading-relaxed text-fg-muted">
                按时间、预算与兴趣规划旅行，在一张地图上查看路线、调整每天的安排，并核对地点与行程依据。
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link href="/trips/new" className="pressable group inline-flex min-h-11 items-center justify-center gap-2 rounded-pill bg-brand px-5 text-sm font-medium text-brand-fg shadow-sm hover:bg-brand-hover active:bg-brand-strong dark:active:bg-brand-hover">
                  开始规划一次旅行
                  <ArrowRight className="size-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" aria-hidden />
                </Link>
                <Link href="/trips" className="pressable inline-flex min-h-11 items-center justify-center rounded-pill border border-line bg-surface/85 px-5 text-sm font-medium text-fg shadow-xs hover:bg-surface">
                  查看我的行程
                </Link>
              </div>
            </div>

            <figure className="discover-preview liquid-glass-regular min-w-0 rounded-[var(--radius-widget)] p-2.5" aria-labelledby="workspace-preview-caption">
              <div className="flex items-center justify-between gap-3 px-2.5 py-1.5">
                <span className="flex items-center gap-1.5 text-[13px] font-semibold tracking-tight text-fg"><MapPin className="size-4 text-brand" aria-hidden />杭州行程</span>
                <Badge tone="info">工作台示例</Badge>
              </div>
              <div className="discover-preview-image mt-1 overflow-hidden rounded-[var(--radius-card)] border border-line/70" role="img" aria-label="杭州示例行程的实际界面截图，时间轴与地图上的编号对应，右侧显示选中的地点详情。" />
              <figcaption id="workspace-preview-caption" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2.5 pt-2.5 pb-1 text-[11px] text-fg-muted">
                <span>示例行程 · 路线连线为示意</span>
                <span><a href="https://openfreemap.org/" className="underline underline-offset-2">OpenFreeMap</a> · <a href="https://www.openstreetmap.org/copyright" className="underline underline-offset-2">© OpenStreetMap</a></span>
              </figcaption>
            </figure>
          </div>
        </section>

        <div className="mx-auto max-w-[1400px] px-4 pt-5 sm:px-6">
          <BackendStatus />
        </div>

        {/* ── 能力主张 ─────────────────────────────────────── */}
        <Section
          className="mx-auto max-w-[1400px] px-4 py-12 sm:px-6"
          title="从灵感到可执行的行程"
        >
          <ul className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
            {PILLARS.map((pillar) => (
              <li key={pillar.title} className="flex gap-4">
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-line bg-surface text-brand shadow-xs">
                  <pillar.icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <h3 className="flex items-baseline gap-2 text-sm font-semibold text-fg">
                    {pillar.title}
                  </h3>
                  <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">{pillar.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </Section>

        {/* ── 主题灵感（真实枚举，点击带入创建流程）──────────── */}
        <Section
          className="mx-auto max-w-[1400px] border-t border-line px-4 py-12 sm:px-6"
          title="按主题找灵感"
          description="选择主题会直接带入规划流程的偏好设置，不会替你决定具体地点。"
        >
          {interests.length === 0 ? (
            <Card className="text-[13px] text-fg-muted">
              暂时读不到主题选项。请确认后端已启动，然后刷新页面。
            </Card>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {interests.map((interest) => (
                <li key={interest.value}>
                  <Link
                    href={`/trips/new?interest=${encodeURIComponent(interest.value)}`}
                    className="inline-flex min-h-9 items-center rounded-pill border border-line bg-surface px-4 text-[13px] text-fg transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand"
                  >
                    {interest.label}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {/* ── 我的行程（真实数据）────────────────────────────── */}
        <Section
          className="mx-auto max-w-[1400px] border-t border-line px-4 py-12 sm:px-6"
          title="继续规划"
          description="最近生成过行程的目的地。"
        >
          {plannedTrips.length === 0 ? (
            <EmptyLibrary backendDown={backendDown} />
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {plannedTrips.map((trip) => (
                <li key={trip.id}>
                  <Link href={`/trips/${trip.id}`} className="group block h-full">
                    <Card className="flex h-full flex-col gap-3 transition-colors group-hover:border-brand">
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="font-serif text-xl leading-snug text-fg">
                          {trip.destination}
                        </h3>
                        <Badge tone="neutral">方案 v{trip.current_version}</Badge>
                      </div>
                      <p className="tabular text-[13px] text-fg-muted">
                        {formatDateRange(trip.start_date, trip.end_date)}
                      </p>
                      <dl className="mt-auto flex flex-wrap gap-x-5 gap-y-1 border-t border-line pt-3 text-[12px] text-fg-muted">
                        <div className="flex gap-1.5">
                          <dt>天数</dt>
                          <dd className="tabular text-fg">{trip.duration_days}</dd>
                        </div>
                        <div className="flex gap-1.5">
                          <dt>人数</dt>
                          <dd className="tabular text-fg">{trip.traveler_count}</dd>
                        </div>
                        <div className="flex gap-1.5">
                          <dt>状态</dt>
                          <dd className="text-fg">
                            {trip.status === 'planned' ? '已生成' : '草稿'}
                          </dd>
                        </div>
                      </dl>
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          className="mx-auto max-w-[1400px] border-t border-line px-4 py-12 sm:px-6"
          title="把旅行经验带进规划"
          description="保存攻略原文，按来源与时间回看经验，在地点详情里核对与行程相关的内容。"
        >
          <Link href="/experiences" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-medium text-fg transition-colors duration-fast hover:bg-surface-2">
            查看经验库
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </Section>
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto max-w-[1400px] px-4 py-8 text-[12px] leading-relaxed text-fg-muted sm:px-6">
          <p>
            地点与坐标来自当前配置的地图服务商（未配置时为明确标注的演示数据）；
            路线耗时来自路径规划接口，取不到即标为未知。排程、加总与 12 类冲突判断
            由后端确定性代码完成，模型只负责挑选地点与解释理由。
          </p>
          <p className="mt-2">缺失的配置会在页面上明确指出，不会静默返回伪造结果。</p>
        </div>
      </footer>
    </>
  );
}

/**
 * 行程库为空时的引导。
 *
 * 区分两种情况：后端不可用（先解决服务问题）与确实还没有行程（引导去创建）。
 * 混在一起会让用户在后端没启动时反复点"新建"却始终失败。
 */
function EmptyLibrary({ backendDown }: { backendDown: boolean }) {
  return (
    <Card padding="lg" className="border-dashed">
      <h3 className="text-sm font-semibold text-fg">
        {backendDown ? '读不到行程数据' : '还没有生成过行程'}
      </h3>
      <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-fg-muted">
        {backendDown
          ? '后端服务似乎没有响应。请检查启动终端，再刷新本页。'
          : '填写旅行需求并生成行程后，最近的行程会显示在这里。'}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Link
          href="/trips/new"
          className="pressable inline-flex min-h-10 items-center gap-2 rounded-pill bg-brand px-4 text-[13px] font-medium text-brand-fg shadow-xs hover:bg-brand-hover"
        >
          开始规划
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
        <Link
          href="/trips"
          className="pressable inline-flex min-h-10 items-center rounded-pill border border-line bg-surface px-4 text-[13px] font-medium text-fg hover:bg-surface-2"
        >
          查看行程库
        </Link>
      </div>
    </Card>
  );
}
