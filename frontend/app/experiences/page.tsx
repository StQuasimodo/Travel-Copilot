import type { Metadata } from 'next';
import { AppHeader } from '@/components/app-header';
import { ExperienceLibraryStatus, SampleStateGallery } from '@/components/experience';
import { getHealth, listTrips, safeFetch } from '@/lib/api';
import type { HealthResponse, TripSummary } from '@/lib/types';
import { ExperienceWorkspace } from './experience-workspace';

export const metadata: Metadata={title:'旅行经验资料 · Travel Copilot',description:'保存用户原文与出处，按真实地图地点关联；区分用户导入、示例与外部检索。'};

export default async function ExperiencesPage() {
  const [health,trips]=await Promise.all([safeFetch(getHealth,null as HealthResponse|null),safeFetch(listTrips,[] as TripSummary[])]);
  return <><AppHeader/><main className="mx-auto max-w-screen-xl space-y-10 px-4 py-10 sm:px-6">
    <header className="space-y-3"><p className="editorial-label">Experience Lens · 游客经验透镜</p>
      <h1 className="text-3xl font-semibold text-fg">把原文保存成可追溯的旅行参考</h1>
      <p className="text-sm leading-relaxed text-fg-muted">提供地点、城市和原文，查看保存结果与出处。用户资料只作未核实参考；示例和外部来源另作标记。</p>
    </header>
    <section aria-label="外部经验来源" className="space-y-4"><h2 className="text-xl font-semibold text-fg">外部来源状态</h2>
      <ExperienceLibraryStatus backendReachable={!health.failed&&!trips.failed} providerRaw={health.data?.travel_notes_provider??null}
        plannedTripCount={trips.data.filter(trip=>trip.status==='planned').length} evidenceCount={null}/>
    </section>
    <ExperienceWorkspace/>
    <details className="rounded-xl border border-line bg-surface p-4"><summary className="cursor-pointer text-sm font-medium text-fg">查看状态样式示例（不属于已导入资料）</summary>
      <div className="mt-4"><SampleStateGallery referenceIso={new Date().toISOString()}/></div>
    </details>
  </main></>;
}
