import { Alert, EmptyState } from '@/components/ui';
import { formatMoney } from '@/lib/format';
import type { RecapReport } from '@/lib/types';

export function RecapSummary({ report }: { report: RecapReport }) {
  return <section aria-label="复盘摘要" className="space-y-4">
    <div className="space-y-2"><h2 className="font-semibold">自报进度与当前方案</h2>
      <p className="text-[13px]">当前非交通活动 {report.activity_count} 项 · 有效自报完成 {report.recorded_completed} 项 · 待重新确认 {report.pending_recheck} 项。</p>
      <p className="text-[12px] text-fg-muted">记录不代表实际到访或行程已经结束。原方案仍有 {report.detail.issues.length} 条规则提示，完成和记账不会清除问题。</p>
    </div>
    <div className="space-y-3"><h2 className="font-semibold">按币种汇总已记录金额</h2>
      <p className="text-[12px] text-fg-muted">仅汇总本账本的整笔支出减已收退款；不叠加地图报价、分类估算或自动分摊人数。没有记录不能解释为零支出，不同币种不换算或合并。</p>
      {report.totals.length ? <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">{report.totals.map(total => <li key={total.currency} className="space-y-1 rounded-xl border border-line bg-surface p-4 text-[13px]">
        <h3 className="font-semibold">{total.currency} · {total.record_count} 笔</h3>
        <p>已记录支出：{formatMoney(total.expense_total, total.currency)}</p><p>已收退款：{formatMoney(total.refund_total, total.currency)}</p>
        <p>已记录净额：{formatMoney(total.net_total, total.currency)}</p>
        {total.net_total < 0 ? <p className="text-[12px] text-warning-fg">退款超过本页记录支出，请检查是否漏记原支付。</p> : null}
      </li>)}</ul> : <EmptyState title="尚未记录实际开销" description="添加实付或退款后才有已记录小计，未记录不是免费。" />}
    </div>
    <details className="space-y-3 rounded-xl border border-line bg-surface p-4"><summary className="cursor-pointer font-semibold">与当前分类估算对照（{report.currency}）</summary>
      <p className="text-[12px] text-fg-muted">参考当前已保存的分类估算，不是最初预订价。仅对同币种做比较，其他币种仍在上方保留；差额是已记录部分减整类估算，不是最终超支、完整旅费或可用余额。</p>
      <ul className="space-y-3">{report.comparisons.map(item => <li key={item.category} className="space-y-1 border-b border-line py-3 text-[13px] last:border-0">
        <h3 className="font-medium">{item.label}{!item.included ? ' · 不纳入预算汇总' : ''}</h3>
        <p>当前分类估算：{item.estimate === null ? '未填报或币种不符' : formatMoney(item.estimate, report.currency)}</p>
        <p>同币种已记录净额：{item.recorded_net === null ? '未记录' : formatMoney(item.recorded_net, report.currency)}</p>
        <p>已记录净额减分类估算：{item.recorded_minus_estimate === null ? '无法比较' : formatMoney(item.recorded_minus_estimate, report.currency)}</p>
      </li>)}</ul>
      <p className="text-[13px]">纳入预算类别的已记录净额：{report.included_recorded_net === null ? '未记录' : formatMoney(report.included_recorded_net, report.currency)}</p>
      {report.budget_excess !== null && report.budget_excess > 0 ? <Alert tone="warning" title="已记录部分已超过当前总预算"><p>超出 {formatMoney(report.budget_excess, report.currency)}；仍可能有未记录开销，请检查。</p></Alert> : <p className="text-[12px] text-fg-muted">未显示超支不代表预算充足，仍可能存在遗漏、其他币种或未知预算。</p>}
    </details>
  </section>;
}
