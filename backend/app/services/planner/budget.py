"""确定性的分类费用覆盖、同币种小计和超支报告。"""
import hashlib
import json
from decimal import Decimal
from sqlalchemy.orm import Session
from app.core.errors import AppError, ErrorCode
from app.db.models import Trip
from app.repositories import budgets, trips
from app.schemas.budget import BudgetAmounts, BudgetCategory, BudgetReport, PlanningBudgetContext, SaveBudgetRequest
from app.schemas.travel import TravelRequest
from app.services.planner.budget_allocation import allocate_budget
from app.services.planner.budget_evidence import update_evidence, applicability, planning_blockers

LABELS={'activities':'游玩与购物','meals':'餐饮','transport':'交通','lodging':'住宿','other':'其他支出'}


def planning_context(
    session: Session, trip: Trip, request: TravelRequest, token: str,
) -> PlanningBudgetContext:
    current = report(session, trip)
    if token != current.state_token:
        raise AppError(ErrorCode.VALIDATION_FAILED, '费用、需求或方案已变化，请刷新分类费用后重试。', status_code=409)
    if current.saved_currency is None or current.saved_currency.upper() != request.currency.upper():
        raise AppError(ErrorCode.VALIDATION_FAILED, '需要具体总预算及同币种费用填报，才能按分类费用规划。', status_code=422)
    blockers = planning_blockers(budgets.evidence(session, trip.id), request)
    if blockers:
        raise AppError(ErrorCode.VALIDATION_FAILED, '费用适用日期与旅行不符，请先核对后再按费用规划。',
            status_code=422, details={'planning_blockers': blockers})
    context = allocate_budget(request, current.saved_amounts, currency=current.saved_currency, revision=current.revision,
        evidence=budgets.evidence(session,trip.id))
    if context is None:
        raise AppError(ErrorCode.VALIDATION_FAILED, '需要具体总预算及同币种费用填报，才能按分类费用规划。', status_code=422)
    if context.fixed_excess > 0:
        raise AppError(ErrorCode.VALIDATION_FAILED, '已填报的固定费用已超过总预算，请先核对金额或修改需求。',
            status_code=422, details={'budget_allocation': context.model_dump(mode='json')})
    return context


def report(session: Session,trip: Trip) -> BudgetReport:
    request=trips.build_request(trip)
    row=budgets.get(session,trip.id)
    stored=BudgetAmounts.model_validate(row.amounts) if row else BudgetAmounts()
    currency=request.currency.upper()
    mismatch=row is not None and row.currency.upper()!=currency
    amounts=BudgetAmounts() if mismatch else stored
    evidence=budgets.evidence(session,trip.id)
    categories=[BudgetCategory(category=key,label=label,
        included=key not in {'transport','lodging'} or bool(getattr(request,f'budget_includes_{key}')),
        amount=getattr(amounts,key),source='unknown' if getattr(amounts,key) is None else 'user_estimate',
        evidence=evidence.get(key) if not mismatch else None,
        applicability=applicability(evidence.get(key),request) if not mismatch else 'unknown',
        line_items_known_total=float(evidence[key].line_items_subtotal()) if not mismatch and key in evidence and evidence[key].line_items_subtotal() is not None else None,
        line_items_complete=all(item.pricing is not None for item in evidence[key].line_items) if not mismatch and key in evidence and evidence[key].line_items else None)
        for key,label in LABELS.items()]
    included=[item for item in categories if item.included]
    missing=[item.label for item in included if item.amount is None]
    known=[Decimal(str(amount)) for item in included
        if (amount := item.amount if item.amount is not None else item.line_items_known_total) is not None]
    total=sum(known,Decimal('0')) if known else None
    budget=Decimal(str(request.total_budget)) if request.total_budget is not None else None
    excess=float(max(Decimal('0'),total-budget)) if total is not None and budget is not None else None
    difference=float(budget-total) if not missing and total is not None and budget is not None else None
    state={'trip_id':trip.id,'version':trip.current_version,'request':request.model_dump(mode='json'),
        'revision':row.revision if row else 0,'currency':row.currency if row else None,'amounts':stored.model_dump(),
        'evidence':{key:value.model_dump(mode='json') for key,value in evidence.items()}}
    token=hashlib.sha256(json.dumps(state,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    notices=['填写整趟所有人的分类总金额。空白表示未填报，明确无需支出才填 0；所有金额均为用户填报、未经独立核实。',
        '分类填报独立保存。恢复方案不会回退这些记录；日期、人数或安排改变后请重新核对金额。',
        '本报告只汇总分类填报，不叠加地图活动金额，避免把整类总价与单项费用重复计算。']
    notices.append('可为每类金额记录出处、核对日期和备注；来源均为用户填写，链接不自动抓取，也不代表已独立核实。')
    notices.append('单价换算使用手填数量，不自动推断儿童优惠、房间或住宿晚数；适用日期按整趟旅行检查，核对日期不代表价格有效期。')
    notices.append('多笔明细先逐笔舍入到分再汇总；任一笔价格未知时分类总额仍未知，不将已知小计当作全部费用。明细使用日期可单独填写。')
    notices.append('总额未知类别的已知明细计入已知费用小计；预算选点会预留固定类别的已知部分，未报价部分仍未扣除，不推算实际余额。')
    if mismatch:
        notices.append(f'已保存记录使用 {row.currency}，当前预算使用 {currency}；没有执行汇率换算，原金额仅作对照，请核实后重新填报。')
    if missing:notices.append('仍有费用类别未填报，已填报小计不能当作完整预算，也不能据此推算实际余额。')
    else:notices.append('所有纳入预算的类别均已填报；这是填报完整，不代表价格已核实或实际支出保证。')
    return BudgetReport(currency=currency,state_token=token,revision=row.revision if row else 0,
        categories=categories,known_total=float(total) if total is not None else None,budget=request.total_budget,
        excess=excess,difference=difference,complete=not missing,missing_categories=missing,
        saved_currency=row.currency if row else None,saved_amounts=stored,notices=notices,
        planning_blockers=planning_blockers(evidence,request) if not mismatch else [],
        planning_budget=allocate_budget(request, stored, currency=row.currency if row else None,
            revision=row.revision if row else 0, evidence=evidence))


def save_report(session: Session,trip: Trip,payload: SaveBudgetRequest) -> BudgetReport:
    if not trips.lock_current_version(session,trip.id,trip.current_version):
        raise AppError(ErrorCode.VALIDATION_FAILED,'方案已变化，请刷新费用填报后重试。',status_code=409)
    session.expire_all()
    trip=trips.get_trip(session,trip.id)
    current=report(session,trip)
    if payload.state_token!=current.state_token:
        raise AppError(ErrorCode.VALIDATION_FAILED,'预算、需求或费用记录已变化，请刷新后重试；未覆盖现有填报。',status_code=409)
    if payload.currency.upper()!=current.currency:
        raise AppError(ErrorCode.VALIDATION_FAILED,'填报币种与当前预算不一致，暂不支持汇率换算。',status_code=422)
    previous=budgets.evidence(session,trip.id)
    same_currency=(current.saved_currency or '').upper()==current.currency
    records=update_evidence(previous,current.saved_amounts,payload,same_currency=same_currency)
    if same_currency and payload.amounts==current.saved_amounts and records==previous:
        return current
    budgets.save(session,trip.id,current.currency,payload.amounts)
    budgets.save_evidence(session,trip.id,records)
    return report(session,trip)
