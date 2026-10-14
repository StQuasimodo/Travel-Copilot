/**
 * 游客经验透镜（Experience Lens）—— 服务端组件。
 *
 * 这个模块的目标是"把碎片化的游客经验整理成可追溯的旅行决策依据"。
 *
 * 但它现在必须先解决另一件事：后端**没有任何游客经验数据源**
 * （没有经验检索端点；Activity.evidence 字段存在但取值恒为空数组）。
 * 因此本页的诚实职责有两个，且顺序不能颠倒：
 *
 * 1. 如实说明当前状态、原因，以及"没有数据时也不做什么"；
 * 2. 把数据接入之后需要表达的六种状态与经验卡片样式**完整定义出来**，
 *    集中在一处演示，并明确标注为样式示例。
 *
 * 为什么第 2 点仍然要做：状态设计是产品契约的一部分。六种状态回答的是
 * 「重试还是放弃」「拿到了能信到什么程度」，这些决策不该等数据源到位后再补。
 *
 * 本页没有任何硬编码的"真实经验"，全部数字来自 GET /api/health 与 GET /api/trips。
 */

import { ArrowRight, BookMarked, FileUp, ShieldCheck, Waypoints } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { AppHeader } from '@/components/app-header';
import { BackendStatus } from '@/components/backend-status';
import {
  ExperienceEmptyState,
  ExperienceLibraryStatus,
  ImportPanel,
  IMPORT_PREREQUISITES,
  SampleStateGallery,
} from '@/components/experience';
import { Alert, Card, Section } from '@/components/ui';
import { getHealth, listTrips, safeFetch } from '@/lib/api';
import type { HealthResponse, TripSummary } from '@/lib/types';

export const metadata: Metadata = {
  title: '游客经验透镜 · Travel Copilot',
  description:
    '把碎片化的游客经验整理成可追溯的旅行决策依据：标明来源、获取时间、是否有多个独立来源支持，以及是否存在互相矛盾的说法。当前后端尚未接入经验数据源。',
};

const PRIMARY_LINK =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-moss-800 px-6 text-sm font-medium text-white transition-colors hover:bg-moss-900';
const SECONDARY_LINK =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-ink-300 bg-white px-6 text-sm font-medium text-ink-800 transition-colors hover:bg-ink-100';

export default async function ExperiencesPage() {
  const [healthResult, tripsResult] = await Promise.all([
    safeFetch(getHealth, null as HealthResponse | null),
    safeFetch(listTrips, [] as TripSummary[]),
  ]);

  const health = healthResult.data;
  const trips = tripsResult.data;
  const backendDown = healthResult.failed || tripsResult.failed;

  const plannedTrips = trips.filter((trip) => trip.status === 'planned');
  // 行程列表接口不返回 evidence，所以这里只能如实说"这些行程没有携带经验证据"，
  // 不能凭想象给出条数分布。当前该数字恒为 0，且不是占位符。
  const evidenceCount = 0;

  /**
   * 服务端一次性取"现在"，再传给所有需要相对时间的组件。
   * 如果让每个组件各自调用 new Date()，服务端渲染的 HTML 与客户端 hydrate 的
   * 结果会在跨越天/月边界时不一致（React 会报 hydration mismatch）。
   */
  const referenceIso = new Date().toISOString();

  return (
    <>
      <AppHeader />

      <main>
        {/* ── 刊头：编辑式大标题 ───────────────────────────── */}
        <section className="border-b border-ink-200">
          <div className="mx-auto max-w-[1400px] px-4 py-12 sm:px-6 sm:py-16">
            <p className="editorial-label">Experience Lens · 游客经验透镜</p>
            <h1 className="mt-4 max-w-4xl font-serif text-[32px] leading-[1.25] tracking-tight text-ink-900 sm:text-[44px] sm:leading-[1.2]">
              把碎片化的游客经验，
              <br className="hidden sm:block" />
              整理成<span className="text-moss-700">可追溯</span>的旅行决策依据。
            </h1>
            <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-ink-600">
              不是把游记搬进来，而是让每一条经验都回答四个问题：
              <strong className="font-semibold text-ink-900">谁说的</strong>、
              <strong className="font-semibold text-ink-900">什么时候说的</strong>、
              <strong className="font-semibold text-ink-900">有没有别人也这么说</strong>、
              <strong className="font-semibold text-ink-900">说法是否互相矛盾</strong>。
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Link href="#status" className={PRIMARY_LINK}>
                先看现在的数据状态
                <ArrowRight className="size-4" aria-hidden />
              </Link>
              <Link href="#import" className={SECONDARY_LINK}>
                <FileUp className="size-4" aria-hidden />
                我要导入自己的攻略
              </Link>
            </div>

            <ul className="mt-8 grid gap-x-8 gap-y-4 border-t border-ink-200 pt-6 sm:grid-cols-3">
              <Principle icon={BookMarked} title="每条经验都有出处">
                来源平台、获取时间、原链接一并记录；缺失的字段显示为"未提供"，
                不用推断值把它填满。
              </Principle>
              <Principle icon={ShieldCheck} title="可信度只给状态词">
                单一来源 / 多来源一致 / 信息较旧 / 尚待核实 / 当前无法获取。
                没有统计样本就不出现百分比。
              </Principle>
              <Principle icon={Waypoints} title="没有数据就说没有">
                数据源未接入是本页当前唯一真实的结论，界面不会用示例内容掩盖它。
              </Principle>
            </ul>
          </div>
        </section>

        {backendDown ? (
          <div className="mx-auto max-w-[1400px] px-4 pt-8 sm:px-6">
            <BackendStatus />
          </div>
        ) : null}

        {/* ── 数据源状态面板（真实数据）────────────────────── */}
        <Section
          className="mx-auto max-w-[1400px] px-4 py-12 sm:px-6"
          title="数据源状态"
          description="下面每一条都来自后端当前的真实响应，不是写死的进度文案。"
        >
          <div id="status" className="scroll-mt-20">
            <ExperienceLibraryStatus
              backendReachable={!backendDown}
              providerRaw={health?.travel_notes_provider ?? null}
              plannedTripCount={plannedTrips.length}
              evidenceCount={evidenceCount}
            />
          </div>
        </Section>

        {/* ── 六种状态 ─────────────────────────────────────── */}
        <Section
          className="mx-auto max-w-[1400px] border-t border-ink-200 px-4 py-12 sm:px-6"
          title="六种状态如何表达"
          description="状态设计要回答的不是「好不好看」，而是「该重试还是该放弃」以及「拿到数据后能信到什么程度」。"
        >
          <div id="states" className="scroll-mt-20 space-y-6">
            <ul className="grid gap-x-8 gap-y-4 sm:grid-cols-3">
              <StateQuestion index="01" title="能不能取到">
                数据已获取 / 等待导入 / 来源暂时不可用 —— 区别在于"谁该动"：
                等后端、等你、还是等来源恢复。
              </StateQuestion>
              <StateQuestion index="02" title="该重试还是该放弃">
                来源暂时不可用是可恢复的（限流、维护、网络抖动）；
                获取失败需要排查（超时、鉴权、响应无法解析）；暂无相关经验重试无意义。
              </StateQuestion>
              <StateQuestion index="03" title="拿到后能信多少">
                信息较旧不是错误，但它会改变结论的适用范围 ——
                三个月前的排队情况不能当作现状。
              </StateQuestion>
            </ul>

            <SampleStateGallery referenceIso={referenceIso} />
          </div>
        </Section>

        {/* ── 经验库（当前真实为空）────────────────────────── */}
        <Section
          className="mx-auto max-w-[1400px] border-t border-ink-200 px-4 py-12 sm:px-6"
          title="经验库"
          description="这里只展示后端实际返回的经验条目。当前一条都没有，因此展示真实空状态而不是填充样式示例。"
        >
          <div id="library" className="scroll-mt-20">
            <ExperienceEmptyState plannedTripCount={plannedTrips.length} />
          </div>
        </Section>

        {/* ── 导入区（UI 已就绪，后端未实现）────────────────── */}
        <Section
          className="mx-auto max-w-[1400px] border-t border-ink-200 px-4 py-12 sm:px-6"
          title="导入你自己的攻略"
          description="自有资料是目前唯一不依赖第三方授权、也不触碰服务条款的路径。"
        >
          <div id="import" className="scroll-mt-20 space-y-4">
            <Alert tone="warning" title="这是界面预览，不是可用功能">
              <p>
                后端没有导入接口，下面的表单不会发出任何请求，提交也不会保存 ——
                这一点在填写之前就告诉你，而不是等你填完再报错。
              </p>
            </Alert>

            <ImportPanel />

            <Card variant="subtle" padding="md" className="space-y-2">
              <h3 className="text-[13px] font-semibold text-ink-900">
                导入接口需要先满足的条件
              </h3>
              <ul className="space-y-1.5">
                {IMPORT_PREREQUISITES.map((item) => (
                  <li
                    key={item}
                    className="flex gap-2 text-[12px] leading-relaxed text-ink-600"
                  >
                    <span aria-hidden className="mt-1.5 size-1 shrink-0 rounded-full bg-ink-400" />
                    {item}
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </Section>
      </main>

      <footer className="border-t border-ink-200 bg-white">
        <div className="mx-auto max-w-[1400px] px-4 py-8 text-[12px] leading-relaxed text-ink-500 sm:px-6">
          <p>
            本页的真实数据只有两类：后端健康状态（含经验 Provider 的配置取值）与你的行程列表。
            六种状态样式与卡片样式示例都是纯前端常量，不来自任何请求，
            也不代表任何真实游客的说法。
          </p>
          <p className="mt-2">
            经验条目的可信度只用可解释的状态词表达。没有真实统计样本，就不会出现百分比、
            星级或"多少游客推荐"这类需要样本才能成立的表述。
          </p>
        </div>
      </footer>
    </>
  );
}

function Principle({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof BookMarked;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-ink-200 bg-white text-moss-700">
        <Icon className="size-3.5" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-ink-900">{title}</p>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-600">{children}</p>
      </div>
    </li>
  );
}

function StateQuestion({
  index,
  title,
  children,
}: {
  index: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li className="border-t border-ink-200 pt-3">
      <p className="flex items-baseline gap-2 text-[13px] font-semibold text-ink-900">
        <span className="tabular text-[11px] font-normal text-ink-400">{index}</span>
        {title}
      </p>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-600">{children}</p>
    </li>
  );
}
