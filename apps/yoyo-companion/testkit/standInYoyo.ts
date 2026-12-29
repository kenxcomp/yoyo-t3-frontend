// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixture paths are shared with OS-level assertions.
import * as NodePath from "node:path";
import { YOYO_PLUGINS } from "../src/setup/payload.ts";

/** Uses helper programs only where the shell can't do it, because the kill tests run it often. */
const installer = String.raw`#!/bin/bash
set -eu
cd -P "${"$"}{0%/*}/../skills"
source="$PWD"
target="$HOME/.agents/skills"
mode=install
while [ "$#" -gt 0 ]; do
  case "$1" in
    --target) target="$2"; [ -n "$target" ]; shift ;;
    --check|--uninstall) [ "$mode" = install ]; mode="$1" ;;
    *) exit 2 ;;
  esac
  shift
done
owned() {
  [ -L "$1" ] && [ "$1" -ef "$2" ]
}
if [ "$mode" = install ]; then
  for src in "$source"/*; do
    [ -f "$src/SKILL.md" ]
    dst="$target/${"$"}{src##*/}"
    if [ -e "$dst" ] || [ -L "$dst" ]; then
      owned "$dst" "$src"
    fi
  done
  [ -d "$target" ] || mkdir -p "$target"
fi
for src in "$source"/*; do
  [ -f "$src/SKILL.md" ]
  dst="$target/${"$"}{src##*/}"
  case "$mode" in
    --check) owned "$dst" "$src" ;;
    --uninstall) if owned "$dst" "$src"; then rm "$dst"; fi ;;
    install)
      if [ -e "$dst" ] || [ -L "$dst" ]; then
        owned "$dst" "$src"
      else
        ln -s "$src" "$dst"
      fi
      ;;
  esac
done
`;

const bridge = String.raw`import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from nativebridge import CONTRACT

home = Path(os.environ["HOME"])
t3_home = Path(os.environ.get("T3CODE_HOME", str(home / ".t3"))).resolve()
key = hashlib.sha256(os.fsencode(t3_home)).hexdigest()[:16]
parent = home / ".config/t3-workflow/native-bridge"
folder = parent / key
record_file = folder / "discovery.json"
source = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
sock_path = folder / "c.sock"
if len(os.fsencode(sock_path)) > 100:
    sock_path = home / ("yoyo-nb-" + str(os.getuid())) / (key + ".sock")

def status_record():
    return json.loads(record_file.read_text())

def request(op, **extra):
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(2)
        sock.connect(status_record()["controlSocket"])
        with sock.makefile("rwb") as stream:
            stream.write(json.dumps(dict(op=op, version=1, **extra)).encode() + b"\n")
            stream.flush()
            return json.loads(stream.readline())

def serve():
    os.umask(0o077)
    parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    folder.mkdir(mode=0o700, exist_ok=True)
    sock_path.parent.mkdir(mode=0o700, exist_ok=True)
    sock_path.unlink(missing_ok=True)
    with socket.socket(socket.AF_UNIX) as sock, socket.socket() as port:
        sock.bind(str(sock_path))
        sock.listen()
        sock.settimeout(2)
        port.bind(("127.0.0.1", 0))
        service = dict(instanceId=uuid.uuid4().hex, contractVersion=CONTRACT,
                       source=source, pid=os.getpid(), address="127.0.0.1",
                       port=port.getsockname()[1], startedAt=0)
        record_file.write_text(json.dumps(dict(schema=1, controlSocket=str(sock_path),
                                             bearer="fixture", **service)))
        print(json.dumps(dict(outcome="started", service=service)), flush=True)
        sys.stdout.close()
        os.close(1)
        draining = False
        hold = (t3_home / "hold-drain").exists()
        deadline = time.monotonic() + 120
        try:
            while home.exists() and time.monotonic() < deadline:
                try:
                    connection, _ = sock.accept()
                except socket.timeout:
                    continue
                with connection, connection.makefile("rwb") as stream:
                    connection.settimeout(2)
                    call = json.loads(stream.readline())
                    if call.get("op") == "status":
                        reply = dict(ok=True, service=service, draining=draining)
                    elif call.get("instanceId") != service["instanceId"] or call.get("version") != 1:
                        reply = dict(ok=False, error="wrong_instance")
                    elif call["op"] == "stop":
                        draining = True
                        reply = dict(ok=True, service=service, draining=True)
                    else:
                        reply = dict(ok=False)
                    stream.write(json.dumps(reply).encode() + b"\n")
                    stream.flush()
                if draining and (not hold or not (t3_home / "hold-drain").exists()):
                    break
        finally:
            if record_file.exists() and status_record()["instanceId"] == service["instanceId"]:
                record_file.unlink()
                sock_path.unlink(missing_ok=True)

command = sys.argv[1]
if command == "serve":
    serve()
elif command in ("start", "replace"):
    current = None
    try:
        if command == "start":
            current = request("status")
    except (OSError, ValueError):
        pass
    if current and current["service"]["source"] == source:
        print(json.dumps(dict(outcome="already_running", service=current["service"])))
    else:
        if current:
            request("stop", instanceId=current["service"]["instanceId"])
        with subprocess.Popen([sys.executable, "-B", __file__, "serve"],
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              start_new_session=True) as child:
            print(child.stdout.readline().decode().strip())
            child.stdout.close()
            child.returncode = 0
elif command == "status":
    print(json.dumps(request("status")))
elif command == "stop":
    print(json.dumps(request("stop", instanceId=status_record()["instanceId"])))
`;

export const STALE_SKILL = "fixture-retired-skill";
const skills = [
  ["t3-branch-coordinator", "fixture-workflow", STALE_SKILL],
  ["t3-tri-plan", "fixture-planning"],
  ["t3-cr-loop", "fixture-review"],
] as const;

export function standInYoyo(root: string, revision: number) {
  return [
    ...YOYO_PLUGINS.flatMap((plugin, index) => {
      const folder = NodePath.join(root, "plugins", plugin);
      return [
        { file: NodePath.join(folder, "scripts/install-skills.sh"), text: installer, mode: 0o755 },
        ...skills[index]!.filter((skill) => revision === 1 || skill !== STALE_SKILL).map(
          (skill) => ({
            file: NodePath.join(folder, "skills", skill, "SKILL.md"),
            text: `---\nname: ${skill}\n---\n`,
            mode: 0o644,
          }),
        ),
      ];
    }),
    { file: NodePath.join(root, "LICENSE"), text: "Fixture license\n", mode: 0o644 },
    {
      file: NodePath.join(root, "plugins/t3-workflow/nativebridge/__init__.py"),
      text: "CONTRACT = 1\n",
      mode: 0o644,
    },
    {
      file: NodePath.join(root, "plugins/t3-workflow/scripts/t3-native-bridge.py"),
      text: `${bridge}\n# Revision ${revision}\n`,
      mode: 0o755,
    },
  ];
}
