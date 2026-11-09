"""有界的规则澄清：未知保持未知，用户选中的回答进入统一需求。"""
from app.schemas.enums import BudgetMode, TransportMode, WalkingTolerance
from app.schemas.plan import PreferenceOverrides, RequirementOption, RequirementQuestion, RequirementReview, TripDetail
from app.services.planner.versions import state_token


def review_requirements(detail: TripDetail) -> RequirementReview:
    request = detail.request
    questions: list[RequirementQuestion] = []
    modes = request.transport_modes
    if not modes or modes == [TransportMode.UNSURE]:
        questions.append(RequirementQuestion(key='transport', title='市内主要怎么出行？',
            reason='这个选择直接决定查询哪类路线；未确定时仍按步行与公共交通组合处理。', options=[
                RequirementOption(key='keep', label='暂不确定，沿用当前规则'),
                RequirementOption(key='public', label='公共交通与步行', overrides=PreferenceOverrides(
                    transport_modes=[TransportMode.PUBLIC_TRANSIT, TransportMode.WALKING])),
                RequirementOption(key='taxi', label='主要打车', overrides=PreferenceOverrides(transport_modes=[TransportMode.TAXI])),
            ]))
    elif modes == [TransportMode.WALKING] and request.walking_tolerance == WalkingTolerance.LOW:
        questions.append(RequirementQuestion(key='walking', title='只选了步行，但希望少走路，要调整吗？',
            reason='保留只步行可能限制可安排地点；修改交通方式会重新查询对应路线，无法保证没有步行。', options=[
                RequirementOption(key='keep', label='保留只步行'),
                RequirementOption(key='public', label='允许公共交通', overrides=PreferenceOverrides(
                    transport_modes=[TransportMode.PUBLIC_TRANSIT, TransportMode.WALKING])),
                RequirementOption(key='taxi', label='主要打车', overrides=PreferenceOverrides(transport_modes=[TransportMode.TAXI])),
            ]))
    if request.budget_mode == BudgetMode.UNKNOWN:
        questions.append(RequirementQuestion(key='budget', title='需要设置整趟总预算吗？',
            reason=f'金额覆盖 {request.traveler_count} 人、{request.resolved_days} 天；只核对已知费用，缺价不能保证总支出。', options=[
                RequirementOption(key='keep', label='仍未确定，暂不设金额'),
                RequirementOption(key='amount', label='填写所有人的整趟总金额', accepts_budget=True),
            ]))
    minutes = (request.daily_end_time.hour - request.wake_up_time.hour) * 60 + request.daily_end_time.minute - request.wake_up_time.minute
    if minutes < 240 and request.pace.value != 'relaxed':
        questions.append(RequirementQuestion(key='pace', title='每天可用时间不足 4 小时，需要放慢节奏吗？',
            reason='时间窗保持不变。放慢节奏会减少选点密度；这是规则提示，不是已验证的可行性结论。', options=[
                RequirementOption(key='keep', label='保留当前节奏'),
                RequirementOption(key='relaxed', label='改为轻松节奏', overrides=PreferenceOverrides(pace='relaxed')),
            ]))
    notices = ['澄清不调用模型或外部服务，不会直接修改旅行；只有规划成功才保存所选回答。']
    if request.start_date is None:
        notices.append('日期尚未确定，仍按第几天规划；可在日期编辑中补填，营业与预约日期限制仍需核实。')
    if (request.lodging_name or request.lodging_area) and request.lodging_lng is None:
        notices.append('住宿尚无可用坐标，无法核实住宿到首站的通勤；不会猜测住宿位置。')
    return RequirementReview(current_version=detail.plan_version, state_token=state_token(detail),
        questions=questions[:3], notices=notices)
