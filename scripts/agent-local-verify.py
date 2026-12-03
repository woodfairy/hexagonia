#!/usr/bin/env python3
"""Portable resource-aware verification runner (Python stdlib, macOS/Linux)."""
import argparse
from contextlib import ExitStack
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shlex
import signal
import subprocess
import sys
import tempfile
import time
import uuid


class Cancelled(Exception):
    def __init__(self, signum):
        self.signum = signum


def cancel(signum, frame):
    raise Cancelled(signum)


def snapshot(root):
    """Hash nonignored Git files, or conventional source files for non-Git projects."""
    head = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=root, capture_output=True)
    files = subprocess.run(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
                           cwd=root, capture_output=True)
    # A root that an enclosing repository ignores lists as empty, so walk it instead.
    ignored = subprocess.run(['git', 'check-ignore', '-q', '.'], cwd=root, capture_output=True).returncode == 0
    if files.returncode == 0 and not ignored:
        paths = sorted(set(os.fsdecode(p) for p in files.stdout.split(b'\0') if p))
    else:
        excluded = {'.git', 'node_modules', 'build', 'dist', 'target', '.build',
                    '.agent-local', '__pycache__', '.venv', 'venv', '.svelte-kit',
                    'test-results', 'playwright-report', 'coverage'}
        paths = []
        for folder, dirs, names in os.walk(root):
            dirs[:] = [d for d in dirs if d not in excluded]
            for name in names:
                if name.startswith('.env') or name == '.DS_Store':
                    continue
                paths.append(str((Path(folder) / name).relative_to(root)))
        paths.sort()
    digest = hashlib.sha256()
    for name in paths:
        if name.startswith('.agent-local/'):
            continue
        path = root / name
        digest.update(os.fsencode(name) + b'\0')
        try:
            if path.is_symlink():
                digest.update(os.fsencode(os.readlink(path)))
            elif path.is_file():
                with path.open('rb') as file:
                    for chunk in iter(lambda: file.read(1024 * 1024), b''):
                        digest.update(chunk)
            else:
                digest.update(b'<missing-or-directory>')
        except FileNotFoundError:
            digest.update(b'<changed-during-snapshot>')
    return {'head': head.stdout.decode().strip() if head.returncode == 0 else None,
            'sha256': digest.hexdigest(),
            'scope': 'Git tracked and nonignored files' if files.returncode == 0 else 'files excluding dependency/build/local-state directories and .env*'}


def acquire(stack, path, deadline):
    lock = stack.enter_context(path.open('a+'))
    waiting = False
    while True:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return
        except BlockingIOError:
            if not waiting:
                print(f'Waiting for verification capacity: {path.name}', flush=True)
                waiting = True
            if time.monotonic() >= deadline:
                raise TimeoutError(f'Resource wait expired: {path.name}')
            time.sleep(min(0.2, max(0, deadline - time.monotonic())))


def stop_group(process):
    # Keep the lock until descendants have been signalled, even if the parent exited.
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        process.wait(timeout=3)
    except subprocess.TimeoutExpired:
        pass
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    process.wait()


def execute(command, root, timeout, environment):
    process = subprocess.Popen(command, cwd=root, env=environment, start_new_session=True)
    try:
        code = process.wait(timeout=timeout)
        # Verification must not leave background children holding the resource.
        stop_group(process)
        return code
    except subprocess.TimeoutExpired:
        stop_group(process)
        return 124
    except BaseException:
        stop_group(process)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('profile', nargs='?')
    parser.add_argument('--list', action='store_true')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--wait', type=float, default=600, help='resource wait budget in seconds (0 = fail immediately)')
    parser.add_argument('--timeout', type=float, default=1800, help='timeout per command in seconds')
    parser.add_argument('--filter', action='append', default=[], help='test filter; only for explicitly filterable profiles')
    parser.add_argument('--final', action='store_true', help='the one full run at the end of a batch; required for unfiltered slow profiles')
    args = parser.parse_args()
    if args.wait < 0 or args.timeout <= 0:
        parser.error('wait must be nonnegative and timeout positive')
    root = Path(__file__).resolve().parents[1]
    config = json.loads((root / '.agent/verify.json').read_text())
    profiles = config['profiles']
    if args.list:
        for name, spec in profiles.items():
            print(f"{name}: {spec.get('description', '')}")
        return 0
    if args.profile not in profiles:
        parser.error('Select an existing profile; use --list.')
    spec = profiles[args.profile]
    commands = spec['commands']
    if not commands or any(not isinstance(c, list) or not c or
                           any(not isinstance(s, str) or not s for s in c) for c in commands):
        parser.error('Profile must contain nonempty argv arrays.')
    if spec.get('cost') == 'slow' and not args.filter and not args.final and not args.dry_run:
        parser.error(f'{args.profile} is marked cost: slow. While a batch of work is open run it only with --filter; '
                     'run it in full once, when the whole batch is done, with --final.')
    if args.filter:
        if not spec.get('allow_filters') or len(commands) != 1:
            parser.error('This profile does not support --filter.')
        commands = [commands[0] + args.filter]
    resources = sorted(set(spec.get('resources', [])))
    print('Resources: ' + (', '.join(resources) or 'checkout only'), flush=True)
    for command in commands:
        print('+ ' + shlex.join(command), flush=True)
    if args.dry_run:
        return 0
    if config.get('needs_review', True):
        parser.error('Review commands against project docs/CI and set needs_review=false first.')
    if 'macos-desktop' in resources:
        # Desktop tests take over the user's mouse and keyboard; only the scheduler's VM may run them.
        parser.error('macos-desktop profiles run only in the agent UI VM: python3 scripts/agent-verify.py submit ' + args.profile)
    state = root / '.agent-local'
    state.mkdir(exist_ok=True)
    reports = state / 'verification'
    reports.mkdir(exist_ok=True)
    report = reports / (time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:8] + '.json')
    result = {'profile': args.profile, 'root': str(root), 'started': time.time(),
              'checks': [], 'resources': resources, 'status': 'waiting'}
    print(f'Job report: {report}', flush=True)
    def save():
        temporary = report.with_suffix('.tmp')
        temporary.write_text(json.dumps(result, indent=2) + '\n')
        temporary.replace(report)
    save()
    signal.signal(signal.SIGTERM, cancel)
    signal.signal(signal.SIGINT, cancel)
    code = 0
    try:
        with ExitStack() as stack:
            deadline = time.monotonic() + args.wait
            acquire(stack, state / 'verify.lock', deadline)
            # Stable user-wide path: common across Codex/Claude, projects and worktrees.
            locks = Path('/tmp') / f'agent-toolkit-{os.getuid()}' / 'locks'
            locks.mkdir(parents=True, exist_ok=True)
            for resource in resources:
                key = hashlib.sha256(resource.encode()).hexdigest()
                acquire(stack, locks / (key + '.lock'), deadline)
            result['source_before'] = snapshot(root)
            result['status'] = 'running'
            save()
            environment = os.environ.copy()
            environment.update(spec.get('env', {}))
            for command in commands:
                started = time.monotonic()
                print('\nRunning: ' + shlex.join(command), flush=True)
                try:
                    code = execute(command, root, args.timeout, environment)
                except Cancelled as exc:
                    result['checks'].append({'command': command, 'exit_code': 128 + exc.signum,
                                             'seconds': round(time.monotonic() - started, 3), 'interrupted': True})
                    raise
                except FileNotFoundError:
                    code = 127
                    print(f'Missing executable: {command[0]}', file=sys.stderr)
                result['checks'].append({'command': command, 'exit_code': code,
                                         'seconds': round(time.monotonic() - started, 3)})
                save()
                if code:
                    break
            result['source_after'] = snapshot(root)
            result['source_changed'] = result['source_before'] != result['source_after']
            result['status'] = 'passed' if code == 0 else 'failed'
            if result['source_changed'] and code == 0:
                result['status'] = 'stale'
                code = 3
    except TimeoutError as exc:
        print(str(exc), file=sys.stderr)
        code = 75
        result['status'] = 'resource-timeout'
    except Cancelled as exc:
        code = 128 + exc.signum
        result['status'] = 'interrupted'
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        code = 1
        result['status'] = 'runner-error'
    finally:
        result['finished'] = time.time()
        result['not_run'] = commands[len(result['checks']):]
        save()
        print(f"\n{result['status']}: {report}", flush=True)
    return code if code >= 0 else 128 - code


if __name__ == '__main__':
    sys.exit(main())
