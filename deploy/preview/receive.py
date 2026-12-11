#!/usr/bin/env python3
"""Принимает релиз Preview по SSH и переключает каталог после локальной проверки."""
import fcntl
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
from pathlib import Path, PurePosixPath

BASE = Path("/opt/abax-preview")
RELEASES = BASE / "releases"
MAX_ARCHIVE_BYTES = 192 * 1024 * 1024
MAX_RELEASE_BYTES = 512 * 1024 * 1024
MAX_RELEASE_FILES = 12000
SHA = re.compile(r"[a-f0-9]{40}\Z")
RELEASE_NAME = re.compile(r"[a-f0-9]{40}-[a-f0-9]{16}\Z")
ALLOWED_TOP = {"dist", "dist-server", "node_modules"}
REQUIRED = (
    "dist/preview-version.json",
    "dist/labs/calls/index.html",
    "dist/labs/audio/index.html",
    "dist/preview-models/rnnoise.wasm",
    "dist-server/index.mjs",
    "node_modules/better-sqlite3/build/Release/better_sqlite3.node",
)


def pointer(name):
    link = BASE / name
    if not link.is_symlink():
        return None
    target = link.resolve(strict=True)
    if target.parent != RELEASES or not RELEASE_NAME.fullmatch(target.name):
        raise ValueError(f"Недопустимый указатель релиза {name}")
    return target


def switch(name, target):
    link = BASE / name
    if target is None:
        link.unlink(missing_ok=True)
        return
    temp = BASE / f".{name}.new"
    temp.unlink(missing_ok=True)
    temp.symlink_to(target)
    os.replace(temp, link)


def version(root):
    data = json.loads((root / REQUIRED[0]).read_text(encoding="utf-8"))
    if not isinstance(data.get("ref"), str) or not re.fullmatch(r"\d+\.\d+\.\d+(?:[-+][\w.-]+)?", data.get("version", "")):
        raise ValueError("Некорректное описание релиза")
    return data


def receive(commit):
    with tempfile.TemporaryDirectory(prefix=".receive-", dir=RELEASES) as tmp:
        stage = Path(tmp)
        upload = stage / "release.tgz"
        remaining = MAX_ARCHIVE_BYTES
        with upload.open("wb") as file:
            while chunk := sys.stdin.buffer.read(1024 * 1024):
                remaining -= len(chunk)
                if remaining < 0:
                    raise ValueError("Архив слишком большой")
                file.write(chunk)
        with tarfile.open(upload, mode="r|gz") as archive:
            count = 0
            remaining = MAX_RELEASE_BYTES
            entries = set()
            for entry in archive:
                path = PurePosixPath(entry.name)
                if (
                    not path.parts or path.parts[0] not in ALLOWED_TOP or ".." in path.parts
                    or "\\" in entry.name or path in entries or not (entry.isfile() or entry.isdir())
                ):
                    raise ValueError("Запрещённый элемент архива")
                entries.add(path)
                count += 1
                remaining -= entry.size
                if count > MAX_RELEASE_FILES or remaining < 0:
                    raise ValueError("Распакованный релиз слишком большой")
                dest = stage.joinpath(*path.parts)
                if entry.isdir():
                    dest.mkdir(parents=True, exist_ok=True)
                else:
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    with archive.extractfile(entry) as source, dest.open("xb") as file:
                        shutil.copyfileobj(source, file)
        if not all((stage / path).is_file() for path in REQUIRED):
            raise ValueError("Архив неполон")
        metadata = version(stage)
        if metadata["commit"] != commit:
            raise ValueError("SHA релиза не совпадает")
        ref_hash = hashlib.sha256(metadata["ref"].encode("utf-8")).hexdigest()[:16]
        target = RELEASES / f"{commit}-{ref_hash}"
        upload.unlink()
        stage.chmod(0o755)
        if not target.exists():
            stage.rename(target)
    return target


def restart_and_check(target):
    subprocess.run(["sudo", "-n", "/usr/bin/systemctl", "restart", "abax-preview.service"], check=True, timeout=30)
    for _ in range(20):
        try:
            base = "http://127.0.0.1:8790"
            with urllib.request.urlopen(base + "/preview-version.json", timeout=2) as response:
                if json.load(response)["commit"] != target.name.split("-", 1)[0]:
                    raise ValueError("Сервер раздаёт другой коммит")
            with urllib.request.urlopen(base + "/api/calls/config", timeout=2) as response:
                data = json.load(response)
                if not data["enabled"] or data["canCreate"] or data["devMode"]:
                    raise ValueError("Стенд не в закрытом режиме")
            for path in ("/labs/calls/", "/labs/audio/"):
                with urllib.request.urlopen(base + path, timeout=2) as response:
                    if response.status != 200 or "text/html" not in response.headers["Content-Type"]:
                        raise ValueError("Стенд не раздаётся")
            return
        except (OSError, ValueError, KeyError):
            time.sleep(1)
    raise RuntimeError("Preview не прошёл локальную проверку")


def deploy(target):
    old = pointer("current")
    if target == old:
        restart_and_check(target)
        return
    switch("current", target)
    try:
        restart_and_check(target)
    except Exception:
        switch("current", old)
        if old is not None:
            restart_and_check(old)
        else:
            subprocess.run(["sudo", "-n", "/usr/bin/systemctl", "stop", "abax-preview.service"], check=True, timeout=30)
        raise
    switch("previous", old)


def main():
    os.umask(0o022)
    command = os.environ.get("SSH_ORIGINAL_COMMAND", "")
    with (BASE / ".deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if command == "rollback":
            target = pointer("previous")
            if target is None:
                raise ValueError("Предыдущий релиз ещё отсутствует")
        elif command.startswith("deploy ") and SHA.fullmatch(command[7:]):
            target = receive(command[7:])
        else:
            raise ValueError("Допустимы только deploy SHA и rollback")
        deploy(target)
        for release in RELEASES.iterdir():
            if RELEASE_NAME.fullmatch(release.name) and release not in (pointer("current"), pointer("previous")):
                shutil.rmtree(release)
        print(json.dumps(version(target), ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        sys.exit(f"Выкладка Preview остановлена. {error}")
