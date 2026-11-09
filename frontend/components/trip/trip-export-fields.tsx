'use client';

import { Button } from '@/components/ui';
import { COMPACT_EXPORT_OPTIONS, DEFAULT_EXPORT_OPTIONS } from '@/lib/trip-export/options';
import type { TripExportOptions } from '@/lib/types';

const FIELDS = [
  ['includeCosts', '附带费用（整趟总预算、当日小计与活动报价）'],
  ['includeBudget', '附带分类费用与出处（含当时选点参考）'],
  ['includeRequirements', '附带旅行需求（人数、节奏、兴趣、必去与排除地点）'],
  ['includeContacts', '附带地点电话与坐标'],
  ['includeNarratives', '附带规划说明（每日主题、理由、贴士和规则问题原文）'],
  ['includeExperiences', '附带游客经验与来源'],
  ['includeNotes', '附带旅行补充说明'],
  ['includePreflight', '附带行前核对快照（人工记录，只读）'],
  ['includeExecution', '附带出行进度快照（自报完成，只读）'],
  ['includeExpenses', '附带实付账本（金额与记账备注，只读）'],
  ['includeReflection', '附带旅行复盘备注（整趟个人原文）'],
  ['includeReservations', '附带交通、住宿与预约（含地点与自报状态，只读）'],
  ['includeReservationNotes', '附带预约备注原文（可能含个人信息）'],
] as const;

export function TripExportFields({ value, busy, onChange }: {
  value: TripExportOptions; busy: boolean; onChange: (patch: Partial<TripExportOptions>) => void;
}) {
  return <fieldset className="space-y-3" disabled={busy}>
    <legend className="text-[12px] font-medium text-fg">选择文件内容</legend>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" onClick={() => onChange(COMPACT_EXPORT_OPTIONS)}>使用精简分享选项</Button>
      <Button size="sm" variant="ghost" onClick={() => onChange(DEFAULT_EXPORT_OPTIONS)}>恢复默认选项</Button>
    </div>
    {FIELDS.map(([key, label]) => <label key={key} className="flex items-start gap-2 text-[12px] text-fg">
      <input type="checkbox" checked={value[key] !== false} disabled={busy || (['includeBudget', 'includeExpenses'].includes(key) && value.includeCosts === false) || (key === 'includeReservationNotes' && !value.includeReservations)}
        onChange={event => onChange(key === 'includeCosts' && !event.target.checked ? { includeCosts: false, includeBudget: false, includeExpenses: false } : key === 'includeReservations' && !event.target.checked ? { includeReservations: false, includeReservationNotes: false } : { [key]: event.target.checked })}
        className="mt-1 accent-brand" />{label}
    </label>)}
    <p className="text-[11px] text-fg-muted">精简选项保留日期、活动、地址、营业与交通核实状态；关闭的字段不会写入文件。其他正文可能重复相关信息，不会自动识别或匿名化个人信息，分享前请检查预览。费用附件包含完整出处与备注。</p>
    <p className="text-[11px] text-fg-muted">核对快照只附标题、状态、级别、日期与人工记录时间，不附规则原文。手工预约核对项为整趟项，部分日期也可能附其他日期的预约标题，不需要时取消核对快照。费用核对项跟随分类费用开关；修改人工记录请回到工作台，离线文件不会同步。</p>
    <p className="text-[11px] text-fg-muted">出行进度只附所选日期的活动名称、计划时间与自报完成记录，不代表实际到访或已核实。修改请回出行视图，离线文件不能勾选或同步；附带的记录时间也会进入分享文件。</p>
    <p className="text-[11px] text-fg-muted">实付与复盘默认不分享。账本跟随费用总开关；部分日期仅附明确发生日在范围内的记录，日期未填或范围外记录不附带，小计按附带记录重算。所选日期未定时无法导出部分账本。复盘原文只支持整趟导出，可能含其他已关闭字段，需主动检查，不能自动匿名化。</p>
    <p className="text-[11px] text-fg-muted">预约与备注分别默认关闭，预约含原始名称、地点和自报状态，为独立分享选择。部分日期需在预约页设置行程时区，并填写实际行程日期；仅附时间相交的记录，未知时间/范围外不附，跨日记录保留完整原始起止时间和地点。备注是独立主动原文，可能包含其他已关闭字段，不自动脱敏；不附跨记录冲突原文。</p>
  </fieldset>;
}
