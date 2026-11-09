"""读取期间固定 SQLite 快照，避免费用与行程来自不同提交。"""
from sqlalchemy.orm import Session


def begin_read_snapshot(session: Session) -> None:
    connection = session.connection()
    # sqlite3 的 legacy 模式不会为 SELECT 自动 BEGIN；必须在第一次读之前开始。
    if connection.dialect.name == 'sqlite' and not connection.connection.driver_connection.in_transaction:
        connection.exec_driver_sql('BEGIN')
