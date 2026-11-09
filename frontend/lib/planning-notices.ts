/** 规划说明使用产品文案；规则修复不等于整份行程已核实。 */
export function planningNotice(feature: string): { title: string; tone: 'info' | 'warning' } {
  const descriptions: Record<string, { title: string; tone: 'info' | 'warning' }> = {
    rule_repair_applied: { title: '已按已知条件调整安排', tone: 'info' },
    rule_repair_not_applied: { title: '部分安排仍需调整', tone: 'warning' },
    dates_unconfirmed: { title: '出行日期尚未确定', tone: 'warning' },
    dates_need_verification: { title: '新日期的相关信息仍需核实', tone: 'warning' },
    travel_notes: { title: '游客经验信息暂不完整', tone: 'warning' },
    schedule_time_limited: { title: '部分地点未能排入行程', tone: 'warning' },
    local_edit_unknown_routes: { title: '修改后的部分路线仍需核实', tone: 'warning' },
    scoped_schedule: { title: '已调整指定日期与计划时段，相关事实仍需核实', tone: 'info' },
    backup_imported: { title: '备份导入的资料仍需重新核实', tone: 'warning' },
    place_data_reused: { title: '复用了已有地点记录', tone: 'info' },
    llm_output_filtered: { title: '已过滤无效地点', tone: 'warning' },
    locked_place_dropped: { title: '部分锁定地点未能保留', tone: 'warning' },
    budget_allocation_applied: { title: '选点已参考分类费用分配', tone: 'info' },
    user_imported_notes: { title: '已参考用户导入资料', tone: 'info' },
    version_restored: { title: '已恢复历史安排，相关信息仍需核实', tone: 'info' },
    legacy_version_requirements: { title: '历史需求缺失，已保留当前需求', tone: 'warning' },
  };
  return Object.hasOwn(descriptions, feature) ? descriptions[feature] : { title: '规划提示', tone: 'warning' };
}
