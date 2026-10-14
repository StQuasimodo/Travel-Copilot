/**
 * 发现首页（服务端组件）。
 *
 * 设计定位：这是刊物的封面，不是应用的仪表盘。
 * - 用衬线大标题 + 宽松留白 + 细分隔线建立编辑气质，而不是堆卡片。
 * - 所有列表都来自真实后端数据或真实的枚举选项；
 *   没有真实数据时显示有设计感的空状态与明确入口，绝不填充编造内容。
 * - 游客经验区如实说明数据源尚未接入，而不是摆几张假的"用户笔记"。
 */

import { ArrowRight, BookMarked, MapPin, Route, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

import { AppHeader } from '@/components/app-header';
import { BackendStatus } from '@/components/backend-status';
import { Badge, Card, Section } from '@/components/ui';
import { getMetaOptions, listTrips, safeFetch } from '@/lib/api';
import { formatDateRange } from '@/lib/format';
import type { MetaOptions, TripSummary } from '@/lib/types';

/** 产品主张：四条能力都能在实现里找到对应位置，不是宣传语。 */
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
        {/* ── 刊头区：编辑式大标题 ─────────────────────────── */}
        <section className="border-b border-ink-200">
          <div className="mx-auto max-w-[1400px] px-4 py-12 sm:px-6 sm:py-16">
            <p className="editorial-label">Travel Copilot — Plan with evidence</p>
            <h1 className="mt-4 max-w-4xl font-serif text-[32px] leading-[1.25] tracking-tight text-ink-900 sm:text-[44px] sm:leading-[1.2]">
              旅行攻略负责提供灵感，
              <br className="hidden sm:block" />
              真实体验负责判断，
              <span className="text-moss-700">地图负责验证。</span>
            </h1>
            <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-ink-600">
              根据你的时间、预算与兴趣，在真实检索到的地点范围内生成一份
              <strong className="font-semibold text-ink-900">可编辑、可执行</strong>
              的行程 —— 以时间轴、地图与地点卡片呈现，而不是一大段攻略文本。
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Link
                href="/trips/new"
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-moss-800 px-6 text-sm font-medium text-white transition-colors hover:bg-moss-900"
              >
                开始规划一次旅行
                <ArrowRight className="size-4" aria-hidden />
              </Link>
              <Link
                href="/trips"
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-ink-300 bg-white px-6 text-sm font-medium text-ink-800 transition-colors hover:bg-ink-100"
              >
                查看我的行程
              </Link>
            </div>
          </div>
        </section>

        {backendDown ? (
          <div className="mx-auto max-w-[1400px] px-4 pt-8 sm:px-6">
            <BackendStatus />
          </div>
        ) : null}

        {/* ── 能力主张 ─────────────────────────────────────── */}
        <Section
          className="mx-auto max-w-[1400px] px-4 py-12 sm:px-6"
          title="它和普通 AI 攻略有什么不同"
          description="下面四条都能在实现里找到对应位置，也是这类工具最容易含糊过去的地方。"
        >
          <ul className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
            {PILLARS.map((pillar, index) => (
              <li key={pillar.title} className="flex gap-4">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-ink-200 bg-white text-moss-700">
                  <pillar.icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <h3 className="flex items-baseline gap-2 text-sm font-semibold text-ink-900">
                    <span className="tabular text-[11px] font-normal text-ink-400">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    {pillar.title}
                  </h3>
                  <p className="mt-1 text-[13px] leading-relaxed text-ink-600">{pillar.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </Section>

        {/* ── 主题灵感（真实枚举，点击带入创建流程）──────────── */}
        <Section
          className="mx-auto max-w-[1400px] border-t border-ink-200 px-4 py-12 sm:px-6"
          title="按主题找灵感"
          description="选择主题会直接带入规划流程的偏好设置，不会替你决定具体地点。"
        >
          {interests.length === 0 ? (
            <Card className="text-[13px] text-ink-600">
              暂时读不到主题选项。请确认后端已启动，然后刷新页面。
            </Card>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {interests.map((interest) => (
                <li key={interest.value}>
                  <Link
                    href={`/trips/new?interest=${encodeURIComponent(interest.value)}`}
                    className="inline-flex min-h-9 items-center rounded-pill border border-ink-300 bg-white px-4 text-[13px] text-ink-800 transition-colors hover:border-moss-700 hover:bg-moss-50 hover:text-moss-800"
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
          className="mx-auto max-w-[1400px] border-t border-ink-200 px-4 py-12 sm:px-6"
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
                    <Card className="flex h-full flex-col gap-3 transition-colors group-hover:border-moss-300">
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="font-serif text-xl leading-snug text-ink-900">
                          {trip.destination}
                        </h3>
                        <Badge tone="neutral">方案 v{trip.current_version}</Badge>
                      </div>
                      <p className="tabular text-[13px] text-ink-600">
                        {formatDateRange(trip.start_date, trip.end_date)}
                      </p>
                      <dl className="mt-auto flex flex-wrap gap-x-5 gap-y-1 border-t border-ink-200 pt-3 text-[12px] text-ink-500">
                        <div className="flex gap-1.5">
                          <dt>天数</dt>
                          <dd className="tabular text-ink-800">{trip.duration_days}</dd>
                        </div>
                        <div className="flex gap-1.5">
                          <dt>人数</dt>
                          <dd className="tabular text-ink-800">{trip.traveler_count}</dd>
                        </div>
                        <div className="flex gap-1.5">
                          <dt>状态</dt>
                          <dd className="text-ink-800">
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

        {/* ── 游客经验：如实说明尚未接入 ─────────────────────── */}
        <Section
          className="mx-auto max-w-[1400px] border-t border-ink-200 px-4 py-12 sm:px-6"
          title="真实游客经验"
          description="这一区域在本版本中还没有可用数据源，因此不会展示任何“示例经验”来充数。"
        >
          <Card padding="lg" className="border-dashed">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="max-w-2xl space-y-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
                  <BookMarked className="size-4 text-ink-400" aria-hidden />
                  经验数据源尚未接入
                </h3>
                <p className="text-[13px] leading-relaxed text-ink-600">
                  后端目前没有游客经验的检索能力（没有可用的官方接口，也不会用绕过登录的抓取）。
                  因此经验透镜只能展示真实存在于行程数据中的证据，而当前行程里一条都没有。
                </p>
                <p className="text-[13px] leading-relaxed text-ink-600">
                  我们不会用编造的“游客评价”或“小红书笔记”填充这一区域 ——
                  那会让整份行程的可信度失去意义。
                </p>
              </div>
              <Link
                href="/experiences"
                className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-md border border-ink-300 bg-white px-4 text-[13px] font-medium text-ink-800 transition-colors hover:bg-ink-100"
              >
                查看经验库
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          </Card>
        </Section>
      </main>

      <footer className="border-t border-ink-200 bg-white">
        <div className="mx-auto max-w-[1400px] px-4 py-8 text-[12px] leading-relaxed text-ink-500 sm:px-6">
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
      <h3 className="text-sm font-semibold text-ink-900">
        {backendDown ? '读不到行程数据' : '还没有生成过行程'}
      </h3>
      <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-ink-600">
        {backendDown
          ? '后端服务似乎没有响应。请确认 FastAPI 已启动（默认 http://127.0.0.1:8000），再刷新本页。'
          : '填写一次旅行需求，就会在这里看到生成好的行程。没有 API Key 也能先体验界面：运行 backend/seed_demo.py 可以创建一份明确标注的演示行程。'}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Link
          href="/trips/new"
          className="inline-flex min-h-10 items-center gap-2 rounded-md bg-moss-800 px-4 text-[13px] font-medium text-white transition-colors hover:bg-moss-900"
        >
          开始规划
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
        <Link
          href="/trips"
          className="inline-flex min-h-10 items-center rounded-md border border-ink-300 bg-white px-4 text-[13px] font-medium text-ink-800 transition-colors hover:bg-ink-100"
        >
          查看行程库
        </Link>
      </div>
    </Card>
  );
}
