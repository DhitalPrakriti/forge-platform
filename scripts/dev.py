"""Start the existing native local setup without duplicate workers or secret logging."""

import argparse
import os
import shutil
import signal
import socket
import subprocess
import time
from pathlib import Path

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]
CHILDREN = []


def listening(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.3):
            return True
    except OSError:
        return False


def environment():
    env = os.environ.copy()
    env.update({k: v for k, v in dotenv_values(ROOT / ".env").items() if v is not None})
    env.setdefault("FORGE_MODEL_BACKEND", "routed")
    env["PATH"] = "/opt/homebrew/opt/node@22/bin:" + env.get("PATH", "")
    return env


def worker_running():
    processes = subprocess.check_output(["ps", "-axo", "command="], text=True)
    prefix = str(ROOT / ".venv/bin/python")
    return any(
        line.startswith(prefix) and " -m forge.durability.worker" in line
        for line in processes.splitlines()
    )


def start(name, command, env, cwd=ROOT, port=None):
    if port and listening(port):
        print(f"{name}: already running on {port}; reusing it.", flush=True)
        return
    log = ROOT / ".tools" / f"dev-{name}.log"
    with log.open("ab") as output:
        process = subprocess.Popen(
            command,
            cwd=cwd,
            env=env,
            stdout=output,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
    CHILDREN.append(process)
    for _ in range(120):
        if process.poll() is not None:
            raise RuntimeError(f"{name} stopped. Check {log.relative_to(ROOT)} locally.")
        if port is None or listening(port):
            print(f"{name}: started (log: {log.relative_to(ROOT)}).", flush=True)
            return
        time.sleep(0.25)
    raise RuntimeError(f"{name} did not start within 30 seconds. Check {log.relative_to(ROOT)}.")


def stop():
    for process in reversed(CHILDREN):
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGTERM)
    for process in CHILDREN:
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check", action="store_true", help="Show status without starting services"
    )
    args = parser.parse_args()
    if args.check:
        for name, port in (
            ("PostgreSQL", 55432),
            ("Redis", 56379),
            ("API", 8000),
            ("Web", 3000),
            ("Code MCP", 8040),
            ("Restaurant MCP", 8041),
            ("Google Places MCP", 8042),
        ):
            print(f"{name}: {'listening' if listening(port) else 'stopped'} ({port})")
        print(f"Worker: {'running' if worker_running() else 'stopped'}")
        return

    env = environment()
    python = str(ROOT / ".venv/bin/python")
    npm = shutil.which("npm", path=env["PATH"])
    if not npm or not (ROOT / "web/node_modules").is_dir():
        raise RuntimeError("Install Node.js 22+ and run npm ci inside web first.")
    if not (ROOT / ".tools/pgdata/PG_VERSION").exists():
        raise RuntimeError(
            "This shortcut needs the existing native .tools/pgdata setup. See README."
        )
    if not listening(55432):
        subprocess.run(
            [
                "/opt/homebrew/opt/postgresql@16/bin/pg_ctl",
                "-D",
                str(ROOT / ".tools/pgdata"),
                "-l",
                str(ROOT / ".tools/postgres.log"),
                "-o",
                "-h 127.0.0.1 -p 55432",
                "-w",
                "start",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
    # PostgreSQL stays running; Redis started by this launcher stops with its children.
    start(
        "redis",
        [
            "/opt/homebrew/bin/redis-server",
            "--bind",
            "127.0.0.1",
            "--port",
            "56379",
            "--dir",
            str(ROOT / ".tools"),
        ],
        env,
        port=56379,
    )
    start("code-mcp", [python, "examples/mcp_code_server.py"], env, port=8040)
    start("restaurant-mcp", [python, "examples/mcp_restaurant_server.py"], env, port=8041)
    start("google-places-mcp", [python, "examples/mcp_google_places_server.py"], env, port=8042)
    start(
        "api",
        [
            python,
            "-m",
            "uvicorn",
            "forge.main:create_app",
            "--factory",
            "--host",
            "127.0.0.1",
            "--port",
            "8000",
        ],
        env,
        port=8000,
    )
    if worker_running():
        print("worker: already running; reusing it.", flush=True)
    else:
        start("worker", [python, "-m", "forge.durability.worker"], env)
    start("web", [npm, "run", "dev"], env, cwd=ROOT / "web", port=3000)
    print(
        "\nFORGE: http://127.0.0.1:3000\nCtrl+C stops services started here. "
        "Existing services and PostgreSQL are left running.\n"
        "Reused services keep their existing configuration.",
        flush=True,
    )
    while True:
        if any(process.poll() is not None for process in CHILDREN):
            raise RuntimeError("A service stopped; check .tools/dev-*.log locally.")
        time.sleep(1)


def interrupt(*_):
    raise KeyboardInterrupt


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, interrupt)
    try:
        main()
    except KeyboardInterrupt:
        print("\nStopping launcher services.")
    except (RuntimeError, OSError, subprocess.CalledProcessError) as exc:
        print(f"Startup failed: {exc}")
        raise SystemExit(1) from None
    finally:
        stop()
