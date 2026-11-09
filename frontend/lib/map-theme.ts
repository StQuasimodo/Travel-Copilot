import type { StyleSpecification } from 'maplibre-gl';

export interface MapPalette { land: string; water: string; park: string; building: string; road: string; roadEdge: string; label: string; labelHalo: string }

/** 只调整底图样式颜色，保留数据源、缩放规则、字体和覆盖物的独立对比。 */
export function themedBasemap(style: StyleSpecification, theme: 'light' | 'dark', palette: MapPalette): StyleSpecification {
  // 双主题均使用各自的地图令牌；地图名称、道路形状与缩放规则保持原样。
  return { ...style, layers: style.layers.map(layer => {
    const identity = `${layer.id} ${'source-layer' in layer ? layer['source-layer'] : ''}`.toLowerCase();
    if (layer.type === 'background') return { ...layer, paint: { ...layer.paint, 'background-color': palette.land } };
    if (layer.type === 'fill') {
      const color = /water|ocean/.test(identity) ? palette.water : /park|grass|wood|forest/.test(identity) ? palette.park : /building/.test(identity) ? palette.building : palette.land;
      return { ...layer, paint: { ...layer.paint, 'fill-color': color, 'fill-outline-color': palette.roadEdge } };
    }
    if (layer.type === 'line') {
      const color = /water/.test(identity) ? palette.water : /casing|boundary|border/.test(identity) ? palette.roadEdge : palette.road;
      return { ...layer, paint: { ...layer.paint, 'line-color': color } };
    }
    if (layer.type === 'fill-extrusion') return { ...layer, paint: { ...layer.paint, 'fill-extrusion-color': palette.building, 'fill-extrusion-opacity': theme === 'dark' ? 0.8 : 0.65 } };
    if (layer.type === 'symbol') return { ...layer, paint: { ...layer.paint, 'text-color': palette.label, 'text-halo-color': palette.labelHalo } };
    return layer;
  }) };
}
