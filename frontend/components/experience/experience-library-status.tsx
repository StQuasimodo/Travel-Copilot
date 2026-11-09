import Link from 'next/link';
import { Alert, Card } from '@/components/ui';
import { cn } from '@/lib/utils';
import { XiaohongshuConnection } from './xiaohongshu-connection';

export type SourceMode='disabled'|'fixture'|'commercial_api'|'xiaohongshu_mcp'|'other';
export function resolveSourceMode(value: string|null): SourceMode {
  return value==='disabled'||value==='fixture'||value==='commercial_api'||value==='xiaohongshu_mcp'?value:'other';
}
interface Props {backendReachable: boolean;providerRaw: string|null;plannedTripCount: number;evidenceCount: number|null;className?: string;}
export function ExperienceLibraryStatus({backendReachable,providerRaw,plannedTripCount,evidenceCount,className}: Props) {
  const mode=resolveSourceMode(providerRaw);
  const labels: Record<SourceMode,string>={disabled:'外部经验来源已关闭；用户导入资料仍可单独使用。',
    fixture:'当前外部来源为 fixture 示例，不是真实小红书内容。',commercial_api:'商业 API 尚未实现，配置会回退到显式标记的 fixture。',
    xiaohongshu_mcp:'已接入独立小红书服务，实际登录与连接状态如下。',other:'无法识别外部经验来源，不能据此判断其可用。'};
  return <Card padding="lg" className={cn('space-y-4',className)}>
    {!backendReachable?<Alert tone="warning" title="暂时读不到后端状态"><p>连接恢复后刷新，未知状态不代表已有可用来源。</p></Alert>:<p className="text-sm text-fg-muted">{labels[mode]}</p>}
    {mode==='xiaohongshu_mcp'?<XiaohongshuConnection/>:null}
    <p className="text-sm text-fg-muted">用户文本与文件导入独立于外部来源。保存不会改变已有行程，重新规划后才引用匹配资料；导入内容未经独立核实。</p>
    <p className="text-[12px] text-fg-muted">已生成行程：{backendReachable?plannedTripCount:'未知'} · 行程内经验记录总数：{evidenceCount??'未统计'}</p>
    <Link href="/trips" className="text-sm text-brand underline">前往行程库重新规划</Link>
  </Card>;
}
