import { LocateFixed, Minus, Plus } from 'lucide-react';

export function MapTools({ onZoom, onFit }: { onZoom: (direction: -1 | 1) => void; onFit: () => void }) {
  return <div aria-label="地图工具" className="glass-panel-solid absolute z-10 flex flex-col rounded-xl p-1"
    style={{ top: 'var(--map-inset-top)', right: 'var(--map-inset-right)' }}>
    <button type="button" aria-label="放大地图" title="放大地图" onClick={() => onZoom(1)} className="map-tool"><Plus className="size-4" aria-hidden /></button>
    <button type="button" aria-label="缩小地图" title="缩小地图" onClick={() => onZoom(-1)} className="map-tool"><Minus className="size-4" aria-hidden /></button>
    <button type="button" aria-label="查看当日全部地点" title="查看当日全部地点" onClick={onFit} className="map-tool border-t border-line"><LocateFixed className="size-4" aria-hidden /></button>
  </div>;
}
