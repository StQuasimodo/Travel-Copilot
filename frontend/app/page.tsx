/**
 * 落地页（服务端组件）。
 *
 * 只陈述这套实现真实做到的事与真实不做的边界：
 * 没有伪造的统计数字、没有虚构的用户评价、没有点了没反应的按钮。
 */

import { ArrowRight } from 'lucide-react';
import Link from 'next/link';

import { AppHeader } from '@/components/app-header';
import { BackendStatus } from '@/components/backend-status';
import { Card, DescriptionList, Section } from '@/components/ui';

const PRIMARY_LINK_CLASSES =
  'inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-ocean-600 px-5 text-sm font-medium text-white transition-colors hover:bg-ocean-700';
const SECONDARY_LINK_CLASSES =
  'inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-sand-300 bg-white px-5 text-sm font-medium text-sand-800 transition-colors hover:bg-sand-100';

/** 「和普通 AI 攻略的不同」：每条都对应代码里的一段实现，不写宣传语。 */
const DIFFERENCES: { title: string; body: string }[] = [
  {
    title: '地点全部来自高德 POI 检索',
    body: '模型只在真实候选地点里挑选并给出理由，不允许编造景点；名称、坐标、地址、POI ID 都以高德返回为准。模型给出候选集之外的地点会被直接拒绝。',
  },
  {
    title: '交通耗时来自高德路径规划接口',
    body: '每段行程的步行、驾车、公交耗时由路径规划接口返回，不用直线距离冒充实际距离；接口取不到时明确标为未知，而不是估算一个数字当成事实。',
  },
  {
    title: '行程合理性由确定性规则校验',
    body: '时间冲突、营业时间、预算超限、步行超量、跨区折返、单日过长等 12 类检查由代码逐条执行并给出建议，不交给模型判断。',
  },
  {
    title: '每个字段都标注来源与可信度',
    body: '地点、路线、费用分别标注已核实／估算／未知；费用还会额外标出来源（高德 POI、规则估算或模型估算），缺失就写未知。',
  },
];

/** 能力边界：措辞与 docs/PRD.md §8、docs/DATA_SOURCES.md §3 保持一致。 */
const LIMITATIONS: { label: string; value: string }[] = [
  { label: '城市范围', value: '单城市行程，不做跨国或多城市联程。' },
  { label: '行程长度', value: '1–14 天。' },
  { label: '预订支付', value: '不提供机票、火车票、酒店预订与支付，只产出可执行的安排。' },
  { label: '实时数据', value: '不接入实时客流、排队时长与天气；相关字段标为未知，不用估算值冒充。' },
  {
    label: '经验数据',
    value: '游客经验数据当前是明确标注的示例数据（is_sample_data），不会伪装成真实用户笔记。',
  },
  { label: '账号体系', value: '当前为单用户匿名使用，没有登录与多人协作。' },
];

export default function HomePage() {
  return (
    <>
      <AppHeader />

      <main className="mx-auto max-w-5xl space-y-14 px-4 py-10 sm:px-6 sm:py-14">
        <section className="space-y-5">
          <h1 className="text-3xl font-semibold tracking-tight text-sand-900 sm:text-4xl">
            Travel Copilot
          </h1>
          <p className="max-w-2xl text-[15px] leading-relaxed text-sand-700">
            根据你的旅行需求，结合
            <strong className="font-semibold text-sand-900">真实地图数据</strong>与
            <strong className="font-semibold text-sand-900">实际交通时间</strong>
            ，生成可执行、可修改的旅行计划 —— 以地图、时间轴和地点卡片呈现，而不是一大段攻略文本。
          </p>
          <p className="max-w-2xl text-[13px] leading-relaxed text-sand-500">
            它不是会写攻略的聊天机器人，而是能算得出交通时间、看得出行程冲突的行程编辑器。
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Link href="/trips/new" className={PRIMARY_LINK_CLASSES}>
              开始规划一次旅行
              <ArrowRight className="size-4" />
            </Link>
            <Link href="/trips" className={SECONDARY_LINK_CLASSES}>
              查看我的行程
            </Link>
          </div>
        </section>

        <BackendStatus />

        <Section
          title="它和普通 AI 攻略有什么不同"
          description="下面四条都能在实现里找到对应位置，也是这类工具最容易含糊过去的地方。"
        >
          <ul className="grid gap-3 sm:grid-cols-2">
            {DIFFERENCES.map((item, index) => (
              <li key={item.title}>
                <Card className="h-full space-y-2">
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-ocean-50 text-[11px] font-semibold text-ocean-700">
                      {index + 1}
                    </span>
                    <h3 className="text-sm font-semibold text-sand-900">{item.title}</h3>
                  </div>
                  <p className="text-[13px] leading-relaxed text-sand-600">{item.body}</p>
                </Card>
              </li>
            ))}
          </ul>
        </Section>

        <Section
          title="当前版本能力边界"
          description="这些是这一版明确不做的事，先说清楚比事后解释便宜。"
        >
          <Card padding="lg">
            <DescriptionList items={LIMITATIONS} />
          </Card>
        </Section>
      </main>

      <footer className="border-t border-sand-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-6 text-[12px] leading-relaxed text-sand-500 sm:px-6">
          <p>地点、坐标与路线耗时来自高德开放平台；行程文本由 DeepSeek 模型在候选地点范围内做选择与解释；排程、加总与冲突判断由后端确定性代码完成。</p>
          <p className="mt-1">
            缺失的配置会在上方「服务状态」中明确指出，不会静默返回伪造结果。
          </p>
        </div>
      </footer>
    </>
  );
}
