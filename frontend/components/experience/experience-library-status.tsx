/**
 * 当前真实状态看板。
 *
 * 服务端组件，数据全部来自后端真实响应（`GET /api/health` 与 `GET /api/trips`），
 * 没有任何硬编码的"已完成／进行中"进度话术。
 *
 * 关键诚实点：后端的 `travel_notes` 依赖在默认配置下会显示为"已配置"，
 * 因为存在一个 fixture Provider。但 fixture 是写死的示例数据，不是数据源。
 * 如果把这个 green 状态直接透传给用户，就变成了"数据源已接入"的假象 ——
 * 所以这里按 provider 取值分别解释，并统一把结论落在"没有真实数据源"上。
 */

import { DatabaseZap, FileWarning, PlugZap, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

import { Alert, Badge, Card } from '@/components/ui';
import { cn } from '@/lib/utils';

import { ExperienceSourceStatus } from './experience-source-status';
import type { ExperienceSourceKind } from './status-types';

/** 与后端 `travel_notes_provider` 配置项一一对应。 */
export type SourceMode = 'disabled' | 'fixture' | 'commercial_api' | 'other';

interface ExperienceLibraryStatusProps {
  /** health 请求是否接通。false 时后端状态未知，不猜测其取值。 */
  backendReachable: boolean;
  /** 后端返回的 travel_notes_provider 原始值 */
  providerRaw: string | null;
  /** 已生成行程数（status === 'planned'） */
  plannedTripCount: number;
  /** 这些行程里实际带有的经验证据条数，当前恒为 0 */
  evidenceCount: number;
  className?: string;
}

/**
 * 依赖逐项的状态。
 *
 * 刻意只有 label + detail，没有 `ready: boolean`：当前三种 provider 配置
 * （disabled / fixture / commercial_api）没有一种算"已接入"，这个字段会永远为 false，
 * 留着只会让人以为某天它会变成 true。真正会变化的是 detail 文案。
 */
interface StatusRow {
  label: string;
  /** 为什么这一项不是"可用"—— 每项原因不同，必须各自解释 */
  detail: string;
}

/** 把后端配置值翻译成三种有区分度的情形，未知取值不猜，落到 other。 */
export function resolveSourceMode(providerRaw: string | null): SourceMode {
  if (providerRaw === null) return 'other';
  if (providerRaw === 'disabled' || providerRaw === 'fixture' || providerRaw === 'commercial_api') {
    return providerRaw;
  }
  return 'other';
}

/**
 * 三种取值各自解释一遍。
 *
 * 注意三者都不会被当作"已接入"：fixture 是写死的示例，commercial_api 在后端
 * 会退回 fixture，disabled 则直接关闭。所以上面的状态圆点一律是红色，
 * 这不是"还没做完"，而是当前的事实。
 */
const PROVIDER_DETAIL: Record<Exclude<SourceMode, 'other'>, string> = {
  disabled:
    '后端明确关闭了经验层（travel_notes_provider=disabled），接口不会执行任何检索。',
  fixture:
    '后端挂载的是 fixture 示例 Provider：返回值恒带 is_sample_data，不是任何真实来源的检索结果。',
  commercial_api:
    '配置为第三方商业 API，但后端尚未实现对应 Provider，工厂会退回 fixture —— 当前仍然没有真实数据。',
};

export function ExperienceLibraryStatus({
  backendReachable,
  providerRaw,
  plannedTripCount,
  evidenceCount,
  className,
}: ExperienceLibraryStatusProps) {
  const mode = resolveSourceMode(providerRaw);

  const rows: StatusRow[] = [
    {
      label: '游客经验检索接口',
      detail: '后端没有笔记／经验的搜索端点，前端也没有对应的调用函数可以接。',
    },
    {
      label: '后端经验 Provider',
      detail: !backendReachable
        ? '无法读取后端配置，状态未知 —— 这不等于"已接入"。'
        : mode === 'other'
          ? `收到未识别的 provider 取值「${providerRaw}」，无法判断其能力，按"未接入"处理。`
          : PROVIDER_DETAIL[mode],
    },
    {
      label: '已规划行程中的经验证据',
      detail: '这个数字是实测值，不是占位符。',
    },
  ];

  const kind = resolveKind(mode);

  return (
    <Card padding="lg" className={cn('space-y-4', className)}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="editorial-label">Data source status</p>
          <h2 className="mt-1.5 font-serif text-xl text-ink-900">当前真实状态</h2>
        </div>
        <Badge tone="danger" size="md">
          没有可用的游客经验数据源
        </Badge>
      </header>

      {/* 依赖逐项列出。圆点一律为红：当前没有任何一种配置算"已接入经验数据源"，
          所以不给出可能被误读成"即将可用"的黄色或灰色状态 */}
      <ul className="divide-y divide-ink-200 border-y border-ink-200">
        {rows.map((row) => (
          <li key={row.label} className="flex flex-col gap-1 py-3 sm:flex-row sm:gap-5">
            <div className="flex items-center gap-2 sm:w-56 sm:shrink-0">
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-danger-500" />
              <span className="text-[13px] font-medium text-ink-800">{row.label}</span>
            </div>
            <p className="min-w-0 text-[12px] leading-relaxed text-ink-600">{row.detail}</p>
          </li>
        ))}
      </ul>

      <div className="grid gap-2 sm:grid-cols-2">
        <Fact>
          <span className="tabular text-base font-semibold text-ink-900">{plannedTripCount}</span>
          <span className="ml-1.5 text-[12px] text-ink-500">份已生成行程</span>
        </Fact>
        <Fact>
          <span className="tabular text-base font-semibold text-ink-900">{evidenceCount}</span>
          <span className="ml-1.5 text-[12px] text-ink-500">
            条经验证据（该字段存在，但取值恒为空数组）
          </span>
        </Fact>
      </div>

      {!backendReachable ? (
        <Alert tone="warning" title="读不到后端状态">
          <p>
            无法连接后端（默认 http://127.0.0.1:8000），因此上面几项均为"未知"。
            未知不等于已接入 —— 请先启动后端再刷新本页。
          </p>
        </Alert>
      ) : null}

      {/* 结论区：把"为什么没有数据"和"因此不做什么"分开写，避免变成一大段免责声明 */}
      <div className="space-y-3">
        <h3 className="flex items-center gap-2 text-[13px] font-semibold text-ink-900">
          <PlugZap className="size-4 text-ink-400" aria-hidden />
          为什么没有数据源
        </h3>
        <ol className="space-y-2.5">
          <Reason index="01">
            没有可用的官方接口。小红书的开放平台面向商家经营场景，没有面向第三方的笔记搜索能力；
            其它内容平台同样没有公开接口。
          </Reason>
          <Reason index="02">
            不采用绕过登录的抓取。开源方案依赖真实账号 Cookie、浏览器自动化与风控对抗，
            这会违反平台服务条款，也不适合放进一个标榜"可追溯"的产品里。
          </Reason>
          <Reason index="03">
            不采购付费数据接口。第三方商业数据服务需要商业合作与实名资质，本项目未购买、
            未试用任何付费数据服务，价格与配额都还没有核实过。
          </Reason>
        </ol>
      </div>

      <div className="space-y-3">
        <h3 className="flex items-center gap-2 text-[13px] font-semibold text-ink-900">
          <ShieldCheck className="size-4 text-ink-400" aria-hidden />
          因此本页不会做什么
        </h3>
        <ul className="space-y-2">
          <NonGoal>
            不会展示任何"示例经验"来把界面填满。fixture 数据在 API 与 UI 上都带
            <code className="mx-1 rounded bg-ink-100 px-1 text-[11px]">is_sample_data</code>
            标记，且默认值为 true。
          </NonGoal>
          <NonGoal>
            不会把可信度写成百分比。没有真实统计样本，任何"准确率 87%"都是编造；
            这里只输出可复核的状态词。
          </NonGoal>
          <NonGoal>
            不会让"导入"看起来已经生效。导入区可以填写内容，但后端没有导入接口，
            提交不会保存，页面会明确这么说。
          </NonGoal>
        </ul>
      </div>

      <ExperienceSourceStatus
        kind={kind}
        headline={currentHeadline(kind, plannedTripCount)}
        facts={currentFacts(evidenceCount)}
        conclusion={
          <p>
            想让这里出现真实内容，只有两条路径：后端实现
            <code className="mx-1 rounded bg-ink-100 px-1 text-[11px]">TravelNoteProvider</code>
            并接入一个合法来源，或者你把自己手上的攻略导入进来。
            <Link href="#import" className="ml-1 font-medium text-moss-700 underline">
              去导入区
            </Link>
          </p>
        }
      />
    </Card>
  );
}

/**
 * 当前页面永远落在 `awaiting_import`，除非后端报告了明确的 provider 状态。
 * 这里不引入 `fetch_failed` 之类的分支：没有真实请求，就没有真实的失败。
 */
function resolveKind(mode: SourceMode): ExperienceSourceKind {
  return mode === 'disabled' ? 'source_unavailable' : 'awaiting_import';
}

function currentHeadline(kind: ExperienceSourceKind, plannedTripCount: number): string {
  if (kind === 'source_unavailable') {
    return '经验层在后端被显式关闭。本页不会展示任何经验内容，导入区也只是一段界面预览。';
  }
  if (plannedTripCount > 0) {
    return '经验检索链路尚未接通。上面的行程是真实的，但它们携带的经验证据全部为空 —— 这不是渲染问题，而是确实没有数据。';
  }
  return '还没有任何可检索的经验来源。创建行程不会凭空产生经验，导入是当前唯一不依赖第三方的路径。';
}

function currentFacts(evidenceCount: number): string[] {
  return [`实际经验条目：${evidenceCount} 条`, '经验检索端点：后端没有', '经验链接：无可跳转目标'];
}

function Fact({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-ink-200 bg-parchment px-3 py-2">
      <DatabaseZap className="size-3.5 shrink-0 text-ink-400" aria-hidden />
      <p className="min-w-0">{children}</p>
    </div>
  );
}

function Reason({ index, children }: { index: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="tabular mt-0.5 text-[11px] text-ink-400">{index}</span>
      <span className="min-w-0 text-[13px] leading-relaxed text-ink-600">{children}</span>
    </li>
  );
}

/**
 * "本页不会做什么"的条目。
 *
 * 刻意不叫 Promise：同名会遮蔽全局 Promise，在需要 await 的模块里引发难以定位的类型错误。
 */
function NonGoal({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <FileWarning className="mt-0.5 size-3.5 shrink-0 text-ink-400" aria-hidden />
      <span className="min-w-0 text-[13px] leading-relaxed text-ink-600">{children}</span>
    </li>
  );
}
