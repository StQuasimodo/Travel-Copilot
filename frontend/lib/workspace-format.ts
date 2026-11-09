const labels:Record<string,string>={
  amap:'高德',baidu:'百度',huawei:'华为',unknown:'未知',true:'是',false:'否',
  activities:'游玩与购物',meals:'餐饮',transport:'交通',lodging:'住宿',other:'其他',
  person:'人',room_night:'间夜',ride:'次乘车',item:'单项',whole_category:'覆盖该类别全部费用',
  viewer:'只读成员',editor:'编辑成员',owner:'所有者',remove:'移除成员',
  relaxed:'轻松',moderate:'适中',intensive:'紧凑',low:'较低',medium:'中等',high:'较高',
  walking:'步行',public_transit:'公共交通',taxi:'打车',self_driving:'自驾',cycling:'骑行',unsure:'尚未确定',
  history_culture:'历史文化',food:'美食',nature:'自然风景',shopping:'购物',art:'艺术',family:'亲子',
  classic_sights:'经典景点',local_life:'本地生活',offbeat:'小众地点',photogenic:'适合拍照',deep_culture:'深度文化',avoid_crowds:'优先避开人潮',
  queued:'待执行',running:'执行中',completed:'已完成',failed:'失败',interrupted:'已中断',cancelled:'已取消',
};

export function workspaceLabel(value:string):string { return labels[value]||value; }

export function weatherLabel(code:number|null):string {
  if(code===null)return '天气现象未知';
  const descriptions:Record<number,string>={0:'晴',1:'大部晴朗',2:'局部多云',3:'阴',45:'雾',48:'雾凇',
    51:'小毛毛雨',53:'中等毛毛雨',55:'强毛毛雨',56:'轻微冻毛毛雨',57:'强冻毛毛雨',
    61:'小雨',63:'中雨',65:'大雨',66:'小冻雨',67:'强冻雨',71:'小雪',73:'中雪',75:'大雪',77:'雪粒',
    80:'小阵雨',81:'中等阵雨',82:'强阵雨',85:'小阵雪',86:'强阵雪',95:'雷暴',96:'雷暴伴轻微冰雹',99:'雷暴伴强冰雹'};
  return descriptions[code]||`未识别天气代码 ${code}`;
}
