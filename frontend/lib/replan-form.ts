/** 修改地点列表的解析与提交前检查；提交后仍由后端完整校验。 */
export function placeNames(text: string): string[] {
  return [...new Set(text.split(/[\n,，、]+/).map(value => value.trim()).filter(Boolean))];
}

/** 日期是理解背景，不伪装成后端尚未支持的按日重规划约束。 */
export function contextualInstruction(instruction: string, dayIndex: number): string {
  return `当前查看第${dayIndex + 1}天（作为理解上下文，修改范围以要求为准）。\n${instruction.trim()}`;
}

export function validateReplan(wake: string, end: string, must: string[], excluded: string[]): string | null {
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!clock.test(wake) || !clock.test(end)) return '请填写有效的每日开始和结束时间。';
  if (end <= wake) return '每日结束时间必须晚于开始时间。';
  if (must.length > 10 || excluded.length > 10) return '必去与排除地点各最多 10 个。';
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s/g, '');
  const exclusions = new Set(excluded.map(normalize));
  if (must.some(name => exclusions.has(normalize(name)))) return '同一个地点不能同时设为必去和排除。';
  return null;
}
