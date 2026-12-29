"""Start a local Travel Copilot installation using its own dependency and data state."""
from __future__ import annotations

import argparse
from collections.abc import Callable, Iterator, Sequence
from contextlib import closing, contextmanager
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from urllib import error, request
import venv
import webbrowser

ROOT = Path(__file__).resolve().parent
FRONTEND = ROOT / "frontend"
BACKEND = ROOT / "backend"
DATA = ROOT / "desktop-data"
STATE_FILE = DATA / "install.json"
BUILD_ID = FRONTEND / ".next-desktop" / "BUILD_ID"
LOOPBACK = "127.0.0.1"


@contextmanager
def installation_lock() -> Iterator[None]:
    """Keep upgrades and server restarts from overlapping in this installation."""
    with (DATA / "instance.lock").open("a+b") as handle:
        try:
            if os.name == "nt":
                import msvcrt

                handle.seek(0, os.SEEK_END)
                if handle.tell() == 0:
                    handle.write(b"\0")
                    handle.flush()
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise RuntimeError("此目录的 Travel Copilot 正在运行。请先关闭原来的启动窗口。") from exc
        yield


def fingerprint(paths: Sequence[Path], *values: object) -> str:
    digest = hashlib.sha256()
    for value in values:
        digest.update(str(value).encode("utf-8") + b"\0")
    for path in sorted(paths):
        digest.update(path.relative_to(ROOT).as_posix().encode("utf-8") + b"\0")
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def read_state() -> dict:
    try:
        value = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def write_state(state: dict) -> None:
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=DATA, delete=False) as handle:
        pending = Path(handle.name)
        json.dump(state, handle)
    try:
        pending.replace(STATE_FILE)
    finally:
        pending.unlink(missing_ok=True)


def require_free_port(port: int) -> None:
    with socket.socket() as listener:
        if os.name == "nt":
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind((LOOPBACK, port))
        except OSError as exc:
            raise RuntimeError(f"端口 {port} 正在使用。请关闭原服务或用 --port 指定其他端口。") from exc


def venv_python(directory: Path) -> Path:
    return directory / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def pip_ready(python: Path) -> bool:
    if not python.is_file():
        return False
    try:
        actual = subprocess.check_output(
            [str(python), "-c", "import pip,sys;print(sys.version.split()[0])"],
            text=True, stderr=subprocess.DEVNULL,
        ).strip()
    except (OSError, subprocess.CalledProcessError):
        return False
    return actual == sys.version.split()[0]


def prepare_python(state: dict, repair: bool) -> tuple[Path, str]:
    # Reuse the previous downloadable package's environment when compatible.
    python = venv_python(DATA / "venv")
    if not pip_ready(python):
        directory = DATA / f"venv-{sys.version.split()[0]}-{sys.platform}"
        python = venv_python(directory)
        if not pip_ready(python):
            print("正在创建 Python 虚拟环境…", flush=True)
            state.pop("python", None)
            write_state(state)
            try:
                venv.EnvBuilder(with_pip=True).create(directory)
            except subprocess.CalledProcessError as exc:
                raise RuntimeError("创建虚拟环境失败，请使用包含 venv 和 ensurepip 的 Python。") from exc
    key = fingerprint([BACKEND / "requirements.txt"], sys.version, python.relative_to(DATA))
    if repair or state.get("python") != key:
        print("正在安装或更新 Python 依赖…", flush=True)
        state.pop("python", None)
        write_state(state)
        subprocess.run([str(python), "-m", "pip", "install", "-r", "requirements.txt"], cwd=BACKEND, check=True)
        state["python"] = key
        write_state(state)
    return python, key


def frontend_inputs() -> list[Path]:
    inputs = [
        path for folder in ("app", "components", "lib", "public")
        for path in (FRONTEND / folder).rglob("*") if path.is_file()
    ]
    inputs.extend(path for path in FRONTEND.iterdir() if path.is_file() and (
        path.name in {"package.json", "package-lock.json", "tsconfig.json", ".npmrc"}
        or ".config." in path.name or path.name.startswith(".env")
    ))
    return inputs


def prepare_frontend(node: str, npm: str, env: dict, state: dict, repair: bool) -> None:
    version = subprocess.check_output([node, "--version"], text=True).strip()
    npm_version = subprocess.check_output([npm, "--version"], text=True).strip()
    dependencies = fingerprint(
        [FRONTEND / "package.json", FRONTEND / "package-lock.json"],
        version, npm_version, sys.platform,
    )
    next_entry = FRONTEND / "node_modules/next/dist/bin/next"
    if repair or state.get("npm") != dependencies or not next_entry.is_file():
        state.pop("build", None)
        state.pop("npm", None)
        write_state(state)
        print("正在安装或更新前端依赖…", flush=True)
        # Retain the lockfile's package versions and integrity hashes.
        subprocess.run(
            [npm, "ci", "--no-audit", "--no-fund", "--registry=https://registry.npmjs.org/",
             "--replace-registry-host=registry.npmmirror.com"],
            cwd=FRONTEND, check=True,
        )
        state["npm"] = dependencies
        write_state(state)
    build = fingerprint(frontend_inputs(), dependencies, env["BACKEND_PROXY_TARGET"])
    if repair or state.get("build") != build or not BUILD_ID.is_file():
        state.pop("build", None)
        write_state(state)
        print("正在重新构建前端…", flush=True)
        subprocess.run([npm, "run", "build"], cwd=FRONTEND, env=env, check=True)
        state["build"] = fingerprint(frontend_inputs(), dependencies, env["BACKEND_PROXY_TARGET"])
        write_state(state)


def select_database(python: Path, override: Path | None) -> Path:
    if override is not None:
        database = override.expanduser().resolve()
        if not database.is_file():
            raise RuntimeError("--database 必须指向已有 SQLite 文件。")
        return database
    standard = DATA / "travel.db"
    # Use the backend's .env precedence and relative-path rules.
    command = (
        "from app.core.config import get_settings; "
        "from sqlalchemy.engine import make_url; "
        "url=make_url(get_settings().sqlalchemy_url); "
        "print(url.database if url.drivername=='sqlite' and url.database not in (None,'',':memory:') else '')"
    )
    configured = subprocess.check_output([str(python), "-c", command], cwd=BACKEND, text=True).strip()
    if not configured:
        raise RuntimeError("本地启动器需要 SQLite 文件。请检查 DATABASE_URL 或指定 --database。")
    configured_path = (BACKEND / configured).resolve()
    legacy = (BACKEND / "travel.db").resolve()
    if standard.is_file() and configured_path.is_file() and standard.resolve() != configured_path:
        raise RuntimeError("检测到两份行程数据库，请用 --database 指定要继续使用的文件。")
    if configured_path != legacy or legacy.is_file():
        return configured_path
    return standard.resolve()


def backup_database(database: Path) -> Path:
    directory = DATA / "backups"
    directory.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(
        prefix=f"travel-{datetime.now():%Y%m%d-%H%M%S}-", suffix=".db", dir=directory, delete=False,
    ) as handle:
        snapshot = Path(handle.name)
    try:
        # 持有安装锁时用普通模式打开源库，确保 WAL 模式下非干净关机残留的 -wal 能被安全恢复并完整备份。
        with closing(sqlite3.connect(database, timeout=5)) as source:
            with closing(sqlite3.connect(snapshot)) as destination:
                source.backup(destination)
                if destination.execute("PRAGMA quick_check").fetchone() != ("ok",):
                    raise RuntimeError("升级前的数据库备份未通过完整性检查。")
    except BaseException:
        snapshot.unlink(missing_ok=True)
        raise
    backups = sorted(
        (p for p in directory.iterdir() if p.is_file() and p.name.startswith("travel-") and p.suffix in {".db", ".sqlite3"}),
        key=lambda item: item.stat().st_mtime,
        reverse=True,
    )
    for stale in backups[20:]:
        stale.unlink(missing_ok=True)
    return snapshot


def wait_for_health(url: str, processes: list[subprocess.Popen]) -> None:
    # Local health probes must reach the two local processes even with a system proxy.
    client = request.build_opener(request.ProxyHandler({}))
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if any(process.poll() is not None for process in processes):
            raise RuntimeError("服务启动失败，请查看终端上方的日志。")
        try:
            with client.open(f"{url}/api/health", timeout=2) as response:
                if not json.load(response)["database"]["ok"]:
                    raise RuntimeError("数据库健康检查失败，请查看后端日志或保留的备份。")
                return
        except (error.URLError, TimeoutError):
            time.sleep(0.25)
    raise RuntimeError("等待服务健康检查超时。")


def stop(process: subprocess.Popen) -> None:
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            if os.name == "nt":
                subprocess.run(
                    ["taskkill", "/T", "/F", "/PID", str(process.pid)],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    check=False,
                )
            else:
                process.kill()
            process.wait()


def serve(python: Path, node: str, port: int, env: dict, browser: bool, ready: Callable[[], None]) -> None:
    require_free_port(port)
    require_free_port(port - 1)
    url = f"http://{LOOPBACK}:{port}"
    processes = []
    try:
        processes.append(subprocess.Popen(
            [str(python), "-m", "uvicorn", "app.main:app", "--host", LOOPBACK, "--port", str(port - 1)],
            cwd=BACKEND, env=env,
        ))
        wait_for_health(env["BACKEND_PROXY_TARGET"], processes)
        processes.append(subprocess.Popen(
            [node, "node_modules/next/dist/bin/next", "start", "-H", LOOPBACK, "-p", str(port)],
            cwd=FRONTEND, env=env,
        ))
        wait_for_health(url, processes)
        ready()
        print(f"Travel Copilot 已启动。访问 {url}，按 Ctrl+C 停止。", flush=True)
        if browser:
            webbrowser.open(url)
        while all(process.poll() is None for process in processes):
            time.sleep(0.5)
        raise RuntimeError("有服务结束运行，请查看终端上方的日志。")
    finally:
        for process in reversed(processes):
            stop(process)


def run_local(options: argparse.Namespace, node: str, npm: str) -> None:
    for port in (options.port - 1, options.port):
        require_free_port(port)
    state = read_state()
    python, requirements = prepare_python(state, options.repair)
    database = select_database(python, options.database)
    if options.demo and database.exists():
        raise RuntimeError("已有行程数据库。请直接启动，或在全新的安装目录运行 --demo。")
    env = {
        **os.environ,
        "DATABASE_URL": f"sqlite:///{database.as_posix()}",
        "NEXT_PUBLIC_API_BASE": "",
        "BACKEND_PROXY_TARGET": f"http://{LOOPBACK}:{options.port - 1}",
        "TRAVEL_DESKTOP_BUILD": "1",
    }
    prepare_frontend(node, npm, env, state, options.repair)
    backend = fingerprint(list((BACKEND / "app").rglob("*.py")), requirements)
    database_key = hashlib.sha256(os.fsencode(database)).hexdigest()
    updated = state.get("databases")
    if not isinstance(updated, dict):
        updated = {}
    if database.is_file() and updated.get(database_key) != backend:
        print(f"升级前数据库备份：{backup_database(database)}", flush=True)
    if options.demo:
        subprocess.run([str(python), "seed_demo.py", "--days", "3"], cwd=BACKEND, env=env, check=True)

    def mark_ready() -> None:
        updated[database_key] = backend
        state["databases"] = updated
        write_state(state)

    serve(python, node, options.port, env, not options.no_browser, mark_ready)


def main() -> None:
    parser = argparse.ArgumentParser(description="启动 Travel Copilot 本地版")
    parser.add_argument("--port", type=int, default=os.environ.get("TRAVEL_DESKTOP_PORT", "18643"))
    parser.add_argument("--database", type=Path, help="继续使用指定的已有 SQLite 文件")
    parser.add_argument("--repair", action="store_true", help="重新安装依赖并构建")
    parser.add_argument("--no-browser", action="store_true", help="启动后不自动打开浏览器")
    parser.add_argument("--demo", action="store_true", help="仅在全新数据库中添加演示行程")
    options = parser.parse_args()
    if not (3, 11) <= sys.version_info[:2] <= (3, 13):
        parser.error("请使用 Python 3.11、3.12 或 3.13。")
    if not 1025 <= options.port <= 65535:
        parser.error("--port 必须在 1025 至 65535 之间。")
    node = shutil.which("node")
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not node or not npm:
        raise RuntimeError("请先安装 Node.js 22 或 24 LTS，再重新打开终端。")
    DATA.mkdir(exist_ok=True)
    with installation_lock():
        run_local(options, node, npm)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nTravel Copilot 已停止。")
    except (RuntimeError, OSError, sqlite3.Error, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
