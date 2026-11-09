'use client';

import { useId, useState, type FormEvent } from 'react';
import { Alert, Button, Field, Input } from '@/components/ui';
import { BUDGET_APPLICABILITY, budgetEvidenceDrafts, budgetEstimateDirty, budgetEstimatePayload, budgetPlanningPayload } from '@/lib/budget-estimates';
import { BudgetEvidenceSummary } from './budget-evidence-summary';
import { BudgetEvidenceFields } from './budget-evidence-fields';
import { formatMoney } from '@/lib/format';
import type { BudgetCategoryKey, BudgetReport, PlanningBudgetContext, PlanRequestPayload, SaveBudgetPayload } from '@/lib/types';

interface Props {report: BudgetReport|null;loading: boolean;busy: boolean;error: string|null;message: string|null;
  onLoad: ()=>Promise<void>;onSave: (payload: SaveBudgetPayload)=>Promise<boolean>;onPlan: (payload: PlanRequestPayload)=>Promise<boolean>;planBudget?: PlanningBudgetContext | null;}

export function BudgetEditor({report,loading,busy,error,message,onLoad,onSave,onPlan,planBudget}: Props) {
  const id=useId();const [validation,setValidation]=useState<string|null>(null);
  const [values,setValues]=useState<Record<BudgetCategoryKey,string>>(()=>Object.fromEntries(
    (report?.categories??[]).map(item=>[item.category,item.amount===null?'':String(item.amount)])) as Record<BudgetCategoryKey,string>);
  const [evidence, setEvidence] = useState(() => budgetEvidenceDrafts(report));
  const submit=async(event: FormEvent<HTMLFormElement>): Promise<void>=>{
    event.preventDefault();setValidation(null);
    if(!report)return;
    try{await onSave(budgetEstimatePayload(report,values,evidence));}
    catch(caught){setValidation(caught instanceof Error?caught.message:'请检查分类金额。');}
  };
  const amountDirty = report ? budgetEstimateDirty(report, values) : false;
  const dirty = report ? budgetEstimateDirty(report, values, evidence) : false;
  const plan = async (): Promise<void> => {
    if (!report) return;
    setValidation(null);
    try { await onPlan(budgetPlanningPayload(report, values, evidence)); }
    catch (caught) { setValidation(caught instanceof Error ? caught.message : '无法按费用规划。'); }
  };
  return <section aria-label="分类费用填报" className="space-y-3 rounded-xl border border-line bg-surface p-4">
    <h3 className="text-sm font-medium text-fg">分类费用与预算补全</h3>
    <p className="text-[12px] text-fg-muted">填写整趟所有人的分类总金额，空白保留未知。保存分类金额独立于行程方案。</p>
    <Button variant="secondary" size="sm" disabled={busy||loading} onClick={()=>{void onLoad();}}>{loading?'正在读取…':report?'刷新分类费用':'读取分类费用'}</Button>
    {error||validation?<p role="alert" className="break-words text-[12px] text-danger-fg">{validation||error}</p>:null}
    {message?<p role="status" className="text-[12px] text-brand">{message}</p>:null}
    <BudgetEvidenceSummary context={planBudget} title="本方案选点时的费用出处" />
    {report?<form onSubmit={event=>{void submit(event);}} className="space-y-3">
      {report.planning_blockers?.length ? <Alert tone="warning" title="费用适用日期需核对">{report.planning_blockers.map(message => <p key={message}>{message}</p>)}</Alert> : null}
      {report.notices.map((notice,index)=><p key={index} className="text-[11px] leading-relaxed text-fg-muted">{notice}</p>)}
      <div className="space-y-1 text-[12px] text-fg">
        <div>读取时整趟总预算：{formatMoney(report.budget,report.currency)}</div>
        <div>已填报费用小计：{formatMoney(report.known_total,report.currency)}</div>
        <div>{report.complete?'已填报所有纳入类别':'尚未填报：'+report.missing_categories.join('、')}</div>
        {report.difference!==null?<div>预算与填报金额差额：{formatMoney(report.difference,report.currency)}（非实际余额）</div>:null}
      </div>
      {report.excess!==null&&report.excess>0?<Alert tone="warning" title="已填报部分超出预算"><p>超出 {formatMoney(report.excess,report.currency)}，请核对金额或调整支出安排；未填报部分仍未计入。</p></Alert>:null}
      {report.saved_currency&&report.saved_currency!==report.currency?<details className="rounded-lg border border-line p-3"><summary className="cursor-pointer text-[12px] text-fg">查看此前 {report.saved_currency} 填报金额</summary>
        {report.categories.map(item=><p key={item.category} className="text-[12px] text-fg-muted">{item.label}：{formatMoney(report.saved_amounts[item.category],report.saved_currency!)}</p>)}
      </details>:null}
      {report.categories.map(item=><div key={item.category} className="space-y-2"><Field label={`${item.label}（${report.currency}）`} htmlFor={`${id}-${item.category}`}
        hint={item.included?'纳入本次预算；金额均为用户填报、未经独立核实。':'原需求不包含此项，可记录但不加入预算比较。'}>
        <Input id={`${id}-${item.category}`} type="number" min="0" max="1000000" step="0.01" value={values[item.category]??''} disabled={busy||loading}
          onChange={event=>{setValues(current=>({...current,[item.category]:event.target.value}));setValidation(null);}}/>
      </Field>
        <p className={`text-[11px] ${item.applicability === 'outside_range' ? 'text-danger-fg' : 'text-fg-muted'}`}>
          {item.evidence?.line_items?.length && item.applicability === 'within_range' ? '填报日期覆盖各笔使用时段，价格仍未独立核实' : BUDGET_APPLICABILITY[item.applicability ?? 'unknown']}{!item.included ? ' · 此类不纳入预算选点' : ''}
        </p>
        {item.line_items_complete !== undefined && item.line_items_complete !== null ? <p className="text-[11px] text-fg-muted">已保存明细已知小计：{formatMoney(item.line_items_known_total, report.currency)} · {item.line_items_complete ? '各笔均已填价，仍未经核实' : '仍有未知价格，分类总额保持未知'}</p> : null}
        <BudgetEvidenceFields id={`${id}-${item.category}-evidence`} label={item.label} value={evidence[item.category]}
          currency={report.currency} onApply={amount => { setValues(current => ({ ...current, [item.category]: amount })); setValidation(null); }}
          saved={item.evidence ?? null} busy={busy || loading} onChange={value => { setEvidence(current => ({ ...current, [item.category]: value })); setValidation(null); }} />
      </div>)}
      {report.planning_budget ? <div className="space-y-2 rounded-lg border border-line p-3 text-[12px] text-fg">
        <p>选点时预留固定费用：{formatMoney(report.planning_budget.fixed_known_total, report.currency)}</p>
        <p>游玩购物参考上限：{formatMoney(report.planning_budget.activity_limit, report.currency)}</p>
        {report.planning_budget.fixed_unknown_categories.length ? <p className="text-fg-muted">{report.planning_budget.fixed_partial_categories?.length ? '尚未填齐的固定类别' : '尚未填报的固定类别'}：{report.planning_budget.fixed_unknown_categories.join('、')}；上限尚未扣除这些未知费用。</p> : null}
        {report.planning_budget.fixed_partial_categories?.length ? <p className="text-fg-muted">已预留这些类别的已知明细小计：{report.planning_budget.fixed_partial_categories.join('、')}；未报价部分仍需补充。</p> : null}
        <p className="text-fg-muted">按费用规划将重新检索与排程，优先参考同币种低报价候选，保留必去与锁定。报价口径与实际支出仍需核实。</p>
        {report.planning_budget.fixed_excess > 0 ? <p className="text-danger-fg">固定费用已超过预算，请先核对金额或调整需求。</p> : null}
      </div> : <p className="text-[11px] text-fg-muted">有具体总预算并保存同币种分类金额后，可以按费用重新规划。</p>}
      {dirty ? <p className="text-[11px] text-fg-muted">{amountDirty ? '当前金额尚未保存，请先保存后再按费用规划。' : '当前出处尚未保存，请先保存后再按费用规划。'}</p> : null}
      <Button type="button" variant="secondary" size="sm" disabled={busy || loading || dirty || !!report.planning_blockers?.length || !report.planning_budget || report.planning_budget.fixed_excess > 0}
        onClick={() => { void plan(); }}>按已保存费用重新规划</Button>
      <Button type="submit" size="sm" disabled={busy||loading}>保存分类费用</Button>
    </form>:null}
  </section>;
}
