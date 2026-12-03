#!/usr/bin/env python3
"""Durable local test jobs with frozen source snapshots and resource scheduling."""
import argparse
from contextlib import contextmanager
import ctypes
import fnmatch
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import stat
import statistics
import tempfile
import signal
import subprocess
import sys
import time
import uuid

DEFAULT_HOME = os.path.expanduser('~/code/agent-toolkit/.agent-local/scheduler')
CHILDREN = []
TERMINAL = {'passed', 'failed', 'cancelled', 'timed-out', 'blocked', 'interrupted'}
LANES = ('interactive', 'batch')
KEEP_WORKSPACES = 1  # the most recently used finished workspace per project, besides queued/running ones
# Two per project held 18 GB of built snapshots across three projects (2026-11-02, papeteria); one keeps the
# rerun of the last snapshot fast and halves that.
# Throwaway checkouts (git worktree add into /tmp or a session scratchpad) bypassed treehouse and left 7 GB
# workspaces behind for checkouts that no longer existed; tests run from the project or a treehouse worktree.
THROWAWAY_ROOTS = (Path('/tmp'), Path('/private/tmp'))
KEEP_JOB_DAYS = 2
# Failed and cancelled jobs kept every artifact for a week (20 GB for 1000 jobs): after a day only logs, traces
# and small results stay; builds and UI attachments (hash-named, no extension) go whatever the outcome.
KEEP_BULK_HOURS = 24
MAX_JOBS_BYTES = 5 * 1024**3  # oldest finished jobs go first when jobs/ grows beyond this
EXCLUDED_DIRS = {'.git', '.agent-local', 'node_modules', '.build', 'build', 'dist', 'target',
                 '__pycache__', '.venv', 'venv', 'test-results', 'playwright-report', 'coverage', '.svelte-kit'}
# Test cadence (agents ignored it as text): profiles with "cost": "slow" (VM, simulator, mutation, fuzz suites)
# run unfiltered only with --final, once at the end of a batch; targeted selection never picks them unfiltered.
COSTS = {'fast': 0, 'normal': 1, 'slow': 2}
UI_RESOURCES = {'macos-desktop', 'apple-simulator'}
# Result bundles and videos of passed slow or UI runs filled the disk (1-2 GB per run); screenshots and summaries stay.
PRUNE_PASSED = ['*.xcresult', '*.mp4', '*.mov', '*.m4v', '*.webm', '*.mkv', '*.avi', '*.trace']
BULK_ARTIFACTS = PRUNE_PASSED + ['build', 'app-ui-attachments']
PRIVATE = ['.env', '.env.*', '*.env', '*credentials*.json', '*credentials*.env', '*.p12', '*.pfx', '*.key', '*.pem', '*.sqlite*', '*.db', '*.db-*', '*.db.*', '.npmrc', '.pypirc', '.netrc']


def home():
    path = Path(os.environ.get('AGENT_JOB_HOME', DEFAULT_HOME)).resolve()
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    return path


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.' + uuid.uuid4().hex + '.tmp')
    temporary.write_text(json.dumps(data, indent=2) + '\n')
    temporary.replace(path)


def read_json(path):
    return json.loads(path.read_text())


@contextmanager
def mutex(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('a+') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def job_dir(job_id):
    if not re.fullmatch(r'[a-f0-9]{24}', job_id):
        raise ValueError('Invalid job ID')
    return home() / 'jobs' / job_id


def metadata(job_id):
    return read_json(job_dir(job_id) / 'job.json')


def update(job_id, **changes):
    directory = job_dir(job_id)
    with mutex(directory / 'metadata.lock'):
        data = metadata(job_id)
        data.update(changes)
        write_json(directory / 'job.json', data)
    return data


def allowed(name, extra=()):
    path = Path(name)
    if any(part in EXCLUDED_DIRS for part in path.parts):
        return False
    if any(fnmatch.fnmatch(name, pattern) for pattern in extra):
        return False
    if path.name.endswith('.example'):
        return True
    return not any(fnmatch.fnmatch(path.name.lower(), pattern) for pattern in PRIVATE)


def source_files(root, config):
    result = subprocess.run(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
                            cwd=root, capture_output=True)
    # A root that an enclosing repository ignores lists as empty, so walk it instead.
    ignored = subprocess.run(['git', 'check-ignore', '-q', '.'], cwd=root, capture_output=True).returncode == 0
    if result.returncode == 0 and not ignored:
        names = sorted(set(os.fsdecode(p) for p in result.stdout.split(b'\0') if p))
    else:
        names = []
        for folder, dirs, files in os.walk(root):
            dirs[:] = [d for d in dirs if d not in EXCLUDED_DIRS and not (Path(folder)/d/'.git').exists()]
            names.extend(str((Path(folder)/n).relative_to(root)) for n in files)
            # Directory symlinks need explicit handling, never traversal into external data.
            names.extend(str((Path(folder)/n).relative_to(root)) for n in dirs if (Path(folder)/n).is_symlink())
            dirs[:] = [d for d in dirs if not (Path(folder)/d).is_symlink()]
    return [name for name in sorted(set(names)) if allowed(name, config.get('snapshot_exclude', []))]


def _bind_clonefile():
    if sys.platform != 'darwin':
        return None
    try:
        lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
        fn = lib.clonefile
        fn.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint32]
        fn.restype = ctypes.c_int
        return fn
    except (OSError, AttributeError):
        return None


_CLONEFILE = _bind_clonefile()


def cow_copy_file(src, dst, mode=None):
    src, dst = Path(src), Path(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    if os.path.lexists(dst):
        dst.unlink()
    if _CLONEFILE is not None:
        try:
            if src.stat().st_dev == dst.parent.stat().st_dev:
                if _CLONEFILE(os.fsencode(src), os.fsencode(dst), 0) == 0:
                    if mode is not None:
                        os.chmod(dst, mode)
                    return
                if os.path.lexists(dst):
                    dst.unlink()
        except OSError:
            if os.path.lexists(dst):
                dst.unlink()
    shutil.copy2(src, dst)
    if mode is not None:
        os.chmod(dst, mode)


def cow_copy_tree(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    if sys.platform == 'darwin' and not os.path.lexists(dst):
        res = subprocess.run(['/bin/cp', '-cR', str(src), str(dst)], capture_output=True)
        if res.returncode == 0:
            return
        if os.path.lexists(dst):
            shutil.rmtree(dst, ignore_errors=True)
    shutil.copytree(src, dst, symlinks=True, dirs_exist_ok=True)


def source_stat_map(root, names):
    stats = {}
    for name in names:
        path = root / name
        try:
            st = path.lstat()
        except FileNotFoundError:
            stats[name] = ('MISSING',)
            continue
        if stat.S_ISLNK(st.st_mode):
            stats[name] = ('L', os.readlink(path))
        elif stat.S_ISREG(st.st_mode):
            stats[name] = ('F', st.st_mtime_ns, st.st_size, st.st_mode & 0o777)
        else:
            stats[name] = ('O', st.st_mode)
    return stats


def _sha256_file(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def capture(root, config, destination=None, names=None):
    entries = {}
    for name in (source_files(root, config) if names is None else names):
        path = root / name
        if path.is_symlink():
            target = os.readlink(path)
            resolved = path.resolve()
            if resolved != root and root not in resolved.parents:
                raise ValueError(f'External symlink cannot enter snapshot: {name}')
            if os.path.isabs(target):
                target = os.path.relpath(resolved, path.parent)
            entries[name] = {'link': target}
            if destination:
                out = destination / name
                out.parent.mkdir(parents=True, exist_ok=True)
                out.symlink_to(target, target_is_directory=resolved.is_dir())
        elif path.is_file():
            mode = path.stat().st_mode & 0o777
            entries[name] = {'sha256': _sha256_file(path), 'mode': mode}
            if destination:
                cow_copy_file(path, destination / name, mode)
        elif path.exists():
            raise ValueError(f'Nested repository/submodule needs an explicit snapshot adapter: {name}')
    digest = hashlib.sha256(json.dumps(entries, sort_keys=True).encode()).hexdigest()
    return {'sha256': digest, 'files': entries}


def validate_spec(spec):
    for phase in ('host_setup', 'setup', 'commands', 'cleanup'):
        commands = spec.get(phase, [])
        if not isinstance(commands, list) or any(not isinstance(c, list) or not c or
           any(not isinstance(x, str) or not x for x in c) for c in commands):
            raise ValueError(f'{phase} must be argv arrays')
    if not spec.get('commands'):
        raise ValueError('Empty verification profile')
    if spec.get('cost', 'normal') not in COSTS:
        raise ValueError(f"cost must be one of {', '.join(COSTS)}")
    for resource in spec.get('resources', []):
        if not re.fullmatch(r'[a-z0-9-]+', resource):
            raise ValueError('Invalid resource name')
    if (spec.get('host_setup') or spec.get('vm_inputs')) and DESKTOP not in spec.get('resources', []):
        raise ValueError('host_setup and vm_inputs only apply to macos-desktop profiles')
    timeout = spec.get('timeout', 1)
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or timeout <= 0:
        raise ValueError('timeout must be a positive number of seconds')
    inputs = spec.get('vm_inputs', [])
    if not isinstance(inputs, list) or any(not isinstance(p, str) or p.startswith('/') or not Path(p).parts or
                                           '..' in Path(p).parts for p in inputs):
        raise ValueError('vm_inputs must be relative workspace paths')
    parts = [Path(p).parts for p in inputs]
    if any(a[:len(b)] == b for i, a in enumerate(parts) for j, b in enumerate(parts) if i != j):
        raise ValueError('vm_inputs must not repeat or contain each other')


def slow(spec):
    return spec.get('cost') == 'slow'


def cadence_problem(config, profiles, filters, final):
    """Why a submission breaks the test cadence (an unfiltered slow profile without --final), else None."""
    known = config.get('profiles', {})
    blocked = [n for n in profiles if n in known and slow(known[n]) and not filters.get(n)]
    if final or not blocked:
        return None
    cheap = [n for n, s in known.items() if not slow(s)]
    hints = []
    for name in blocked:
        spec = known[name]
        if spec.get('allow_filters') and len(spec.get('commands', [])) == 1:
            hints.append(f'python3 scripts/agent-verify.py submit {name} --filter <test> (each --filter value is '
                         f"appended to: {shlex.join(spec['commands'][0])})")
        else:
            hints.append(f"{name} takes no --filter; check the change with a profile that is not slow "
                         f"({', '.join(cheap) or 'none configured'})")
    return (f"Blocked: {', '.join(blocked)} {'is' if len(blocked) == 1 else 'are'} marked cost: slow. Test cadence: while "
            'a batch of work is open, run only small targeted checks:\n  ' + '\n  '.join(hints) +
            '\n  or python3 scripts/agent-verify.py auto --tier targeted (it never picks unfiltered slow profiles).\n'
            'Run the full slow profiles exactly once, when the whole batch is done, by adding --final to that one '
            'submit or auto command.')


def submit(root, profiles, filters=(), timeout=1800, budget=7200, launch=True, final=False, profile_filters=None, lane=None):
    """filters apply to a single profile; profile_filters maps several profiles to their own filters."""
    root = Path(root).resolve()
    refuse_throwaway_root(root)
    lane = lane or os.environ.get('AGENT_JOB_LANE') or 'interactive'
    if lane not in LANES:
        raise ValueError(f"lane must be one of {', '.join(LANES)}")
    config = read_json(root / '.agent/verify.json')
    if config.get('needs_review', True):
        raise ValueError('Project verification configuration needs review')
    selected = {name: list(values) for name, values in (profile_filters or {}).items() if values}
    if filters:
        if len(profiles) != 1:
            raise ValueError('Filters require one explicitly filterable profile')
        selected = {profiles[0]: list(filters)}
    problem = cadence_problem(config, profiles, selected, final)
    if problem:
        raise ValueError(problem)
    specs = []
    for name in profiles:
        spec = dict(config['profiles'][name])
        validate_spec(spec)
        if spec.get('in_place_only'):
            raise ValueError(f'{name}: this profile is not snapshot-safe; configure an isolated adapter first')
        if selected.get(name):
            if not spec.get('allow_filters') or len(spec['commands']) != 1:
                raise ValueError(f'Filters require one explicitly filterable profile ({name} has no allow_filters '
                                 'or more than one command)')
            spec['commands'] = [spec['commands'][0] + selected[name]]
            spec['filters'] = selected[name]
        specs.append(dict(spec, name=name))
    specs.sort(key=lambda s: COSTS.get(s.get('cost', 'normal'), 1))
    retention = config.get('artifact_retention', {})
    patterns = retention.get('patterns', PRUNE_PASSED)
    if not isinstance(patterns, list) or any(not isinstance(p, str) or not p or p.startswith('/') or '..' in Path(p).parts
                                             for p in patterns):
        raise ValueError('artifact_retention.patterns must be a list of relative glob patterns')
    prune = retention.get('prune_passed', True) and any(slow(s) or UI_RESOURCES & set(s.get('resources', [])) for s in specs)
    if timeout <= 0 or budget <= 0:
        raise ValueError('Timeout and budget must be positive')
    job_id = uuid.uuid4().hex[:24]
    directory = job_dir(job_id)
    directory.mkdir(parents=True, mode=0o700)
    frozen = directory / 'source'
    frozen.mkdir()
    try:
        names = source_files(root, config)
        before_stats = source_stat_map(root, names)
        manifest = capture(root, config, frozen, names=names)
        after_stats = source_stat_map(root, source_files(root, config))
        if before_stats != after_stats:
            raise ValueError('Sources changed while freezing; retry submission once edits settle')
        git = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=root, capture_output=True, text=True)
        branch = subprocess.run(['git', 'branch', '--show-current'], cwd=root, capture_output=True, text=True)
        write_json(directory / 'source.json', manifest)
        # Store the worker itself with the job, so later toolkit edits cannot change a queued job.
        shutil.copy2(Path(__file__), directory / 'worker.py')
        job = {'id': job_id, 'status': 'queued', 'lane': lane, 'submitted': time.time(), 'root': str(root), 'project': project_key(root),
               'head': git.stdout.strip() if git.returncode == 0 else None,
               'branch': branch.stdout.strip() if branch.returncode == 0 else None,
               'source_sha256': manifest['sha256'], 'profiles': specs,
               'resources': sorted(set(r for s in specs for r in s.get('resources', [])) | {'workspace-' + hashlib.sha256((str(root)+manifest['sha256']).encode()).hexdigest()[:20]}),
               'cache_paths': config.get('cache_paths', ['build','target','.build','node_modules','backend/target','macos/.build','web/server/target']),
               'timeout': timeout, 'budget': budget, 'final': bool(final),
               'artifact_prune': list(patterns) if prune else [],
               'checks': [], 'worker_pid': None,
               'artifact_dir': str(directory / 'artifacts'), 'log': str(directory / 'output.log')}
        write_json(directory / 'job.json', job)
        record_active_job(job)
        if launch:
            with (directory / 'output.log').open('ab') as log:
                child = subprocess.Popen([sys.executable, str(directory/'worker.py'), '_worker', job_id],
                                 stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                 start_new_session=True, close_fds=True)
                CHILDREN.append(child)
        return job
    except BaseException:
        shutil.rmtree(directory)
        raise


def jobs():
    result = []
    for path in (home()/'jobs').glob('*/job.json'):
        try:
            result.append(read_json(path))
        except (OSError, ValueError):
            continue
    return sorted(result, key=lambda j: (j['submitted'], j['id']))


def capacities():
    path = home()/'resources.json'
    values = {'cpu': 2, 'apple-simulator': 1, 'macos-desktop': 1, 'integration': 1}
    if path.exists():
        values.update(read_json(path))
    if any(not isinstance(v, int) or v < 1 or v > 8 for v in values.values()):
        raise ValueError('Resource capacities must be integers in 1..8')
    if values['macos-desktop'] != 1:
        raise ValueError('A physical macOS desktop has exactly one UI slot')
    return values


def lock_file(resource, slot=0):
    lock_root = home()/'locks' if os.environ.get('AGENT_JOB_HOME') else Path('/tmp') / f'agent-toolkit-{os.getuid()}' / 'locks'
    lock_root.mkdir(parents=True, exist_ok=True)
    # Slot zero interoperates with the original wrapper's resource lock.
    return lock_root/(hashlib.sha256((resource if slot == 0 else f'{resource}-{slot}').encode()).hexdigest()+'.lock')


def project_key(root):
    """All checkouts of one project share retention slots: the repository's common git dir plus the subfolder."""
    git = subprocess.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir', '--show-prefix'],
                         cwd=root, capture_output=True, text=True)
    lines = git.stdout.splitlines()
    if git.returncode != 0 or not lines:
        return str(root)
    return str(Path(lines[0]).resolve()) + '//' + (lines[1].rstrip('/') if len(lines) > 1 else '')


def refuse_throwaway_root(root):
    if 'scratchpad' in root.parts or any(base == root or base in root.parents for base in THROWAWAY_ROOTS):
        raise ValueError(f'{root} is a throwaway checkout. Test from the project checkout, or for parallel work from a '
                         'treehouse worktree: wt=$(treehouse get --lease -b <branch>), then treehouse return "$wt" '
                         'once committed. Do not create checkouts with git worktree add.')


def workspace_key(job):
    return hashlib.sha256((job['root']+job['source_sha256']).encode()).hexdigest()


def records():
    """Current status of every job; a record deleted meanwhile is skipped, never an error."""
    result = []
    for job in jobs():
        try:
            result.append(status(job['id']))
        except FileNotFoundError:
            continue
    return result


def worker_busy(directory):
    with (directory/'worker.lock').open('a+') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return True
    return False


def remove_tree(path, removed, failed):
    errors = []
    record = lambda function, name, info: errors.append(name)
    shutil.rmtree(path, **({'onexc': record} if sys.version_info >= (3, 12) else {'onerror': record}))
    (failed if path.exists() or errors else removed).append(str(path))


def tree_size(path):
    return sum(f.lstat().st_size for f in path.rglob('*') if f.is_file() and not f.is_symlink())


def job_dirs_on_disk():
    base = home()/'jobs'
    return [d for d in base.iterdir() if d.is_dir()] if base.is_dir() else []


def collect(now=None):
    """Retention, run after every job: a workspace only speeds up a rerun of the same snapshot."""
    now = time.time() if now is None else now
    removed, failed = [], []
    with (home()/'gc.lock').open('a+') as guard:
        try:
            fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return {'removed': removed, 'failed': failed, 'skipped': 'another collector runs'}
        base = home()/'workspaces'
        existing = {p.name for p in base.iterdir() if p.is_dir()} if base.is_dir() else set()
        keep, last_use, by_project = set(), {}, {}
        for job in records():
            key = workspace_key(job)
            if job['status'] not in TERMINAL:
                keep.add(key)
            # Jobs cancelled before they ran own no workspace, and a deleted checkout can never rerun: no slot.
            elif key in existing and Path(job['root']).is_dir():
                last_use[key] = max(last_use.get(key, 0), job.get('finished') or job['submitted'])
                by_project.setdefault(job.get('project', job['root']), set()).add(key)
        for keys in by_project.values():
            keep.update(sorted(keys, key=lambda k: last_use[k], reverse=True)[:KEEP_WORKSPACES])
        for name in sorted(existing - keep):
            # The worker reserves this lock for the whole job; a held lock means the workspace is in use.
            with lock_file('workspace-' + name[:20]).open('a+') as lock:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    continue
                # A job submitted after the scan may want this snapshot again.
                if any(j['status'] not in TERMINAL and workspace_key(j) == name for j in jobs()):
                    continue
                remove_tree(base/name, removed, failed)
        expired = []
        for job in records():
            directory = job_dir(job['id'])
            if job['status'] not in TERMINAL or worker_busy(directory):
                continue
            if now - (job.get('finished') or job['submitted']) > KEEP_JOB_DAYS * 86400:
                expired.append(directory)
                continue
            # Finished jobs keep job.json, source.json, log and trace; match needs only job.json.
            for name in ('source', 'tmp'):
                if (directory/name).is_dir():
                    remove_tree(directory/name, removed, failed)
            if (directory/'artifacts').is_dir() and now - (job.get('finished') or job['submitted']) > KEEP_BULK_HOURS * 3600:
                prune_artifacts(directory/'artifacts', BULK_ARTIFACTS)
        # Size cap: oldest finished jobs first, never a job whose worker still runs.
        sizes = {d: tree_size(d) for d in job_dirs_on_disk()}
        total = sum(size for d, size in sizes.items() if d not in expired)  # expired ones are gone below
        if total > MAX_JOBS_BYTES:
            candidates = sorted((j for j in records() if j['status'] in TERMINAL and job_dir(j['id']) not in expired),
                                key=lambda j: j.get('finished') or j['submitted'])
            for job in candidates:
                if total <= MAX_JOBS_BYTES:
                    break
                directory = job_dir(job['id'])
                if worker_busy(directory):
                    continue
                expired.append(directory)
                total -= sizes.get(directory, 0)
        if expired:
            # Move records out of jobs/ under the admission lock, so reserve() never sees half a record.
            trash = home()/'trash'
            trash.mkdir(exist_ok=True)
            with mutex(home()/'admission.lock'):
                moved = []
                for directory in expired:
                    target = trash/(directory.name + '-' + uuid.uuid4().hex[:8])
                    try:
                        directory.rename(target)
                        moved.append(target)
                    except OSError:
                        failed.append(str(directory))
            for target in moved:
                remove_tree(target, removed, failed)
        notif_dir = home() / 'notifications'
        if notif_dir.is_dir():
            for ledger in notif_dir.glob('*.json'):
                try:
                    if now - ledger.stat().st_mtime > KEEP_JOB_DAYS * 86400:
                        ledger.unlink()
                        removed.append(str(ledger))
                except OSError:
                    pass
        with mutex(home() / 'recent.lock'):
            for index_name in ('recent-terminal.json', 'active-jobs.json'):
                idx_path = home() / index_name
                if not idx_path.is_file():
                    continue
                try:
                    entries = read_json(idx_path)
                    if isinstance(entries, list):
                        kept = [e for e in entries if isinstance(e, dict) and (home() / 'jobs' / str(e.get('id', '')) / 'job.json').is_file()]
                        if len(kept) != len(entries):
                            write_json(idx_path, kept)
                except (OSError, ValueError):
                    pass
    return {'removed': removed, 'failed': failed}


def _slot_is_free(resource, slot):
    lock = lock_file(resource, slot).open('a+')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except BlockingIOError:
        return False
    finally:
        lock.close()


def _non_cpu_resources_free(job_record, limits):
    for res in set(job_record.get('resources', [])):
        limit = limits.get(res, 1)
        if not any(_slot_is_free(res, s) for s in range(limit)):
            return False
    return True


def reserve(job):
    """Priority-lane + FIFO admission for conflicting jobs; interactive gets dedicated CPU headroom."""
    resources = sorted(set(['cpu'] + job['resources']))
    job_lane = job.get('lane', 'interactive')
    limits = capacities()
    cpu_limit = limits.get('cpu', 1)
    with mutex(home()/'admission.lock'):
        other_records = []
        for candidate in jobs():
            try:
                other_records.append(status(candidate['id']))
            except FileNotFoundError:  # removed by retention or by hand
                continue
        runnable_interactive = 0
        for other in other_records:
            if other['id'] == job['id'] or other['status'] != 'queued':
                continue
            other_lane = other.get('lane', 'interactive')
            if job_lane == 'batch':
                if other_lane == 'interactive':
                    if (set(other.get('resources', [])) & set(job['resources'])) or cpu_limit < 2:
                        return None
                    if _non_cpu_resources_free(other, limits):
                        runnable_interactive += 1
                elif (set(other.get('resources', [])) & set(job['resources'])) and (other['submitted'], other['id']) < (job['submitted'], job['id']):
                    return None
            else:
                if other_lane == 'interactive' and (set(other.get('resources', [])) & set(job['resources'])) and (other['submitted'], other['id']) < (job['submitted'], job['id']):
                    return None
        if job_lane == 'batch' and runnable_interactive > 0:
            free_cpu = [s for s in range(cpu_limit) if _slot_is_free('cpu', s)]
            batch_limit = max(1, cpu_limit - 1) if cpu_limit >= 2 else cpu_limit
            if not any(s < batch_limit for s in free_cpu) or (len(free_cpu) - 1) < min(runnable_interactive, cpu_limit):
                return None
        held, slots = [], {}
        for resource in resources:
            limit = limits.get(resource, 1)
            if resource == 'cpu':
                slot_order = range(max(1, limit - 1)) if (job_lane == 'batch' and limit >= 2) else range(limit - 1, -1, -1)
            else:
                slot_order = range(limit)
            for slot in slot_order:
                lock = lock_file(resource, slot).open('a+')
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    held.append(lock)
                    slots[resource] = slot
                    break
                except BlockingIOError:
                    lock.close()
            else:
                for lock in held:
                    lock.close()
                return None
        update(job['id'], status='running', started=time.time(), slots=slots)
        return held, slots


class Interrupted(Exception):
    pass


def interrupt(signum, frame):
    raise Interrupted()


def stop(process):
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(process.pid, sig)
        except (ProcessLookupError, PermissionError):  # macOS answers EPERM for a group of zombies only
            pass
        if sig == signal.SIGTERM:
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                pass
    process.wait()


def execute(command, work, environment, timeout, cancel_file, abort=None, reap=None, shown=None):
    """Run one command; abort ends its remote side (a VM process group) before the local process,
    reap ends what the remote side left behind after a normal exit."""
    print('+ ' + json.dumps(shown or command), flush=True)
    process = subprocess.Popen(command, cwd=work, env=environment, start_new_session=True)
    start = time.monotonic()
    try:
        while process.poll() is None:
            if cancel_file.exists():
                raise Interrupted()
            if time.monotonic()-start >= timeout:
                if abort: abort()
                stop(process)
                return 124
            time.sleep(0.1)
        code = process.returncode
        stop(process)
        if reap: reap()
        return code
    except BaseException:
        if abort: abort()
        stop(process)
        raise


def prune_workspace(work, manifest, caches):
    """Only explicitly named build/dependency caches survive a same-source rerun."""
    for cache in caches:
        p=Path(cache)
        if p.is_absolute() or '..' in p.parts or str(p)=='.':
            raise ValueError('Cache paths must stay inside the workspace')
    names=set(manifest)
    def cached(name):
        return any(name==c or name.startswith(c+'/') for c in caches)
    for folder, dirs, files in os.walk(work, topdown=False, followlinks=False):
        for name in files+dirs:
            path=Path(folder)/name;relative=str(path.relative_to(work))
            keep=relative in names or any(n.startswith(relative+'/') for n in names) or cached(relative) or any(c.startswith(relative+'/') for c in caches)
            if path.is_symlink() and relative not in names:
                resolved=path.resolve()
                keep=cached(relative) and (resolved==work or work in resolved.parents)
            if not keep:
                if path.is_dir() and not path.is_symlink():shutil.rmtree(path)
                else:path.unlink()


def seed_workspace_caches(work, job):
    """Copy-on-write seed cache_paths from the project's newest valid retained workspace."""
    project = job.get('project', job['root'])
    caches = job.get('cache_paths', [])
    if not caches:
        return False
    valid_caches = []
    for cache in caches:
        p = Path(cache)
        if not p.is_absolute() and '..' not in p.parts and str(p) != '.':
            valid_caches.append(p)
    # Deduplicate nested cache paths (e.g. build and build/sub) so parents clone once via APFS CoW.
    deduped = []
    for p in sorted(valid_caches, key=lambda x: (len(x.parts), str(x))):
        if not any(anc in p.parents or anc == p for anc in deduped):
            deduped.append(p)
    valid_caches = deduped
    if not valid_caches:
        return False
    candidates = []
    for path in (home() / 'jobs').glob('*/job.json'):
        try:
            j = read_json(path)
        except (OSError, ValueError):
            continue
        if j.get('id') == job.get('id') or j.get('project', j.get('root')) != project:
            continue
        if j.get('status') not in ('passed', 'failed') or not j.get('checks'):
            continue
        if any(c.get('phase') in ('setup', 'host_setup') and c.get('exit_code') != 0 for c in j.get('checks', [])):
            continue
        candidates.append(j)
    candidates.sort(key=lambda j: j.get('finished') or j.get('submitted', 0), reverse=True)
    work_resolved = work.resolve()
    for donor_job in candidates:
        donor = (home() / 'workspaces' / workspace_key(donor_job)).resolve()
        if not donor.is_dir() or donor == work_resolved:
            continue
        with lock_file('workspace-' + donor.name[:20]).open('a+') as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                continue
            seeded = False
            for rel in valid_caches:
                src = donor / rel
                if not os.path.lexists(src):
                    continue
                try:
                    resolved = src.resolve()
                except OSError:
                    continue
                if resolved != donor and donor not in resolved.parents:
                    continue
                dst = work / rel
                try:
                    dst_parent = dst.parent.resolve()
                except OSError:
                    continue
                if dst_parent != work_resolved and work_resolved not in dst_parent.parents:
                    continue
                try:
                    if src.is_dir() and not src.is_symlink():
                        cow_copy_tree(src, dst)
                        seeded = True
                    elif src.is_file() and not src.is_symlink():
                        cow_copy_file(src, dst, src.stat().st_mode & 0o777)
                        seeded = True
                except OSError:
                    continue
            if seeded:
                return True
    return False


def materialize(work, manifest, source, caches):
    """Make work hold exactly the snapshot (files from source) plus the named caches."""
    work.mkdir(parents=True, exist_ok=True)
    work = work.resolve()  # the escape check below compares resolved parents
    prune_workspace(work, manifest, caches)
    for name, entry in manifest.items():
        target, original = work/name, source/name
        if target.parent.resolve() != work and work not in target.parent.resolve().parents:
            raise ValueError(f'Workspace symlink escaped snapshot: {name}')
        target.parent.mkdir(parents=True, exist_ok=True)
        if 'link' in entry:
            if target.is_symlink() and os.readlink(target) == entry['link']: continue
            if target.is_symlink() or target.is_file(): target.unlink()
            target.symlink_to(entry['link'])
        else:
            if target.is_file() and not target.is_symlink() and _sha256_file(target) == entry['sha256']:
                target.chmod(entry['mode']); continue
            cow_copy_file(original, target, entry['mode'])


def modified_input(work, manifest):
    for name, entry in manifest.items():
        target = work/name
        intact = (target.is_symlink() and os.readlink(target) == entry['link']) if 'link' in entry else (target.is_file() and not target.is_symlink() and hashlib.sha256(target.read_bytes()).hexdigest() == entry['sha256'])
        if not intact:
            return name
    return None


def prune_artifacts(directory, patterns):
    """Remove large result data (bundles, videos) below an artifact directory; returns what was removed."""
    found = sorted({p for pattern in patterns for p in directory.rglob(pattern) if os.path.lexists(p)}, key=lambda p: len(p.parts))
    removed, size = [], 0
    for path in found:
        if any(Path(r) in path.parents for r in removed) or not os.path.lexists(path):
            continue
        if path.is_dir() and not path.is_symlink():
            size += sum(f.lstat().st_size for f in path.rglob('*') if f.is_file() and not f.is_symlink())
            shutil.rmtree(path)
        else:
            size += path.lstat().st_size
            path.unlink()
        removed.append(str(path))
    return {'paths': [str(Path(r).relative_to(directory)) for r in removed], 'bytes': size}


def copy_artifacts(work, patterns, destination):
    for pattern in patterns:
        for found in work.glob(pattern):
            if found.is_symlink() or (found.resolve() != work and work not in found.resolve().parents): continue
            target = destination/found.relative_to(work)
            target.parent.mkdir(parents=True, exist_ok=True)
            if found.is_dir(): shutil.copytree(found,target,dirs_exist_ok=True,symlinks=True)
            elif found.is_file(): shutil.copy2(found,target)


# XCUITest on macOS moves the real mouse and keyboard, so every profile that needs a desktop runs in a Tart VM
# and the user keeps working on the host. The VM sees the frozen workspace read-only and writes to vm-out.
DESKTOP = 'macos-desktop'
SHARED = '/Volumes/My Shared Files'
VM_DEFAULTS = {'name': 'agent-macos-ui', 'image': 'ghcr.io/cirruslabs/macos-golden-gate-xcode:27.1',
               # Tart's 1024x768 default hides toolbar items that UI tests click on a laptop-sized window.
               'cpu': 4, 'memory': 8192, 'display': '1920x1200', 'idle_stop_seconds': 900, 'boot_seconds': 300,
               'guest_root': '/Users/admin/agent-work',
               'path': '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
               # The Cirrus image already lets XCTest enable Automation Mode without authentication.
               # It also brings what macOS desktop tests never use: every simulator runtime (iOS,
               # tvOS, watchOS, visionOS: 29 GB), Flutter, an Android SDK and a GitHub Actions runner.
               # Removed at setup; the guest's APFS trims the freed space on its next boot and Tart
               # hands that back to the host (disk.img 96 -> 58 GB, 2026-11-09).
               'provision': [['/opt/homebrew/bin/brew', 'install', 'xcodegen'],
                             ['/usr/bin/xcrun', 'simctl', 'runtime', 'delete', 'all'],
                             ['/bin/rm', '-rf', '/Users/admin/flutter', '/Users/admin/android-sdk',
                              '/Users/admin/actions-runner', '/Users/admin/Library/Caches/Homebrew']]}
HOST_ONLY_ENV = {'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'DEVELOPER_DIR', 'SDKROOT'}


class VMUnavailable(Exception):
    pass


class MissingInput(Exception):
    pass


def check_inputs(work, names, manifest):
    """Inputs must exist after host_setup and must not replace or contain frozen source files."""
    for name in names:
        prefix = Path(name).parts
        if any(Path(f).parts[:len(prefix)] == prefix or prefix[:len(Path(f).parts)] == Path(f).parts for f in manifest):
            raise MissingInput(f'vm_inputs: {name} overlaps the frozen source; name a path that only host_setup creates')
        if not (work/name).exists():
            raise MissingInput(f'vm_inputs: {name} does not exist in the host workspace after host_setup')


def vm_config():
    path = home()/'vm.json'
    return dict(VM_DEFAULTS, **(read_json(path) if path.exists() else {}))


def tart():
    candidates = [os.environ.get('AGENT_TART'), shutil.which('tart'), str(Path.home()/'.local/bin/tart'), '/opt/homebrew/bin/tart']
    found = next((c for c in candidates if c and Path(c).is_file()), None)
    if not found:
        raise VMUnavailable('Tart is not installed; desktop tests run only in the agent UI VM. See docs/agent-workflow.md.')
    return found


def vm_state(config):
    listing = json.loads(subprocess.run([tart(), 'list', '--format', 'json'], capture_output=True, text=True, check=True).stdout or '[]')
    vm = next((v for v in listing if v.get('Name') == config['name']), None)
    if vm is None:
        return None
    return 'running' if vm.get('Running') or vm.get('State') == 'running' else 'stopped'


def guest(config, *argv, timeout=60):
    return subprocess.run([tart(), 'exec', config['name'], *argv], capture_output=True, text=True, timeout=timeout)


def vm_start(config, graphics=False):
    state = vm_state(config)
    if state is None:
        raise VMUnavailable(f"VM {config['name']} does not exist; create it once with: python3 scripts/agent-verify.py vm setup")
    (home()/'workspaces').mkdir(exist_ok=True)
    (home()/'vm-out').mkdir(exist_ok=True)
    if state != 'running':
        argv = [tart(), 'run', config['name'], f"--dir=agent-ws:{home()/'workspaces'}:ro", f"--dir=agent-out:{home()/'vm-out'}"]
        if not graphics:
            argv.insert(3, '--no-graphics')
        with (home()/'vm.log').open('ab') as log:
            process = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True, close_fds=True)
        CHILDREN.append(process)
    deadline = time.monotonic() + config['boot_seconds']
    while True:
        try:
            if guest(config, 'true', timeout=20).returncode == 0:
                break
        except subprocess.TimeoutExpired:
            pass
        if state != 'running' and process.poll() is not None:
            raise VMUnavailable(f"tart run exited with {process.returncode}; see {home()/'vm.log'}")
        if time.monotonic() > deadline:
            raise VMUnavailable(f"VM {config['name']} did not answer within {config['boot_seconds']} s; see {home()/'vm.log'}")
        time.sleep(2)
    if guest(config, 'test', '-d', SHARED + '/agent-out').returncode:
        raise VMUnavailable(f"VM {config['name']} runs without the toolkit shares; stop it (agent-verify.py vm stop) and retry")
    write_json(home()/'vm-last-use.json', {'time': time.time()})


def vm_stop(config):
    if vm_state(config) == 'running':
        subprocess.run([tart(), 'stop', config['name']], check=True)


# tart set --display only offers the size; macOS in the guest keeps its 1024x768 mode until one is chosen.
DISPLAY_MODE = """import CoreGraphics
let id = CGMainDisplayID(), want = CommandLine.arguments.dropFirst().compactMap { Int($0) }
let all = CGDisplayCopyAllDisplayModes(id, [kCGDisplayShowDuplicateLowResolutionModes: true] as CFDictionary) as! [CGDisplayMode]
guard want.count == 2, let mode = all.filter({ $0.width == want[0] && $0.height == want[1] }).max(by: { $0.pixelWidth < $1.pixelWidth }) else { print("no display mode", want); exit(1) }
var config: CGDisplayConfigRef?
CGBeginDisplayConfiguration(&config)
CGConfigureDisplayWithDisplayMode(config, id, mode, nil)
exit(CGCompleteDisplayConfiguration(config, .permanently) == .success ? 0 : 1)
"""


def vm_setup(config):
    if vm_state(config) is None:
        print(f"Pulling and cloning {config['image']} (large download, once)", flush=True)
        subprocess.run([tart(), 'clone', config['image'], config['name']], check=True)
        # The clone is a full copy; the pulled image stayed in ~/.tart/cache as a second ~90 GB that filled the disk.
        subprocess.run([tart(), 'delete', config['image']], check=False)
    if vm_state(config) != 'running':
        subprocess.run([tart(), 'set', config['name'], '--cpu', str(config['cpu']), '--memory', str(config['memory']),
                        '--display', config['display']], check=True)
    vm_start(config)
    width, height = config['display'].lower().rstrip('pt').split('x')
    for command in [['/usr/bin/xcrun', 'swift', '-e', DISPLAY_MODE, width, height]] + config['provision']:
        print('+ ' + json.dumps(command), flush=True)
        result = guest(config, '/usr/bin/env', 'PATH=' + config['path'], *command, timeout=1800)
        print(result.stdout + result.stderr, flush=True)
        if result.returncode:
            raise VMUnavailable(f'Provisioning step failed with {result.returncode}: {command}')


def vm_idle(seconds):
    """Detached after a desktop job: stop the VM once nothing used it for the idle period."""
    time.sleep(seconds)
    config = vm_config()
    if (home()/'vm-manual.json').exists():  # opened by hand with vm start/gui; vm stop ends that
        return 0
    last = home()/'vm-last-use.json'
    if last.exists() and time.time() - read_json(last)['time'] < seconds - 1:
        return 0
    with lock_file(DESKTOP).open('a+') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0
        if any(j['status'] not in TERMINAL and DESKTOP in j['resources'] for j in records()):
            return 0
        vm_stop(config)
    return 0


class GuestJob:
    """One job's view of the VM: guest paths, the command wrapper and remote process control."""

    def __init__(self, config, job, directory, work):
        self.config, self.job, self.work = config, job, work
        self.key = workspace_key(job)
        self.out = home()/'vm-out'/job['id']
        self.guest_out = f"{SHARED}/agent-out/{job['id']}"
        self.guest_work = f"{config['guest_root']}/{self.key}"
        self.runs = 0
        self.staged = 0
        self.out.mkdir(parents=True, exist_ok=True)
        (self.out/'artifacts').mkdir(exist_ok=True)
        (self.out/'pids').mkdir(exist_ok=True)
        self.directory = directory
        self.install()

    def install(self):
        # The guest runs the job's own frozen worker copy, never a newer toolkit. The share is writable by the
        # test, so finish gets fresh copies instead of trusting what a test could have rewritten.
        shutil.copy2(self.directory/'worker.py', self.out/'agent_jobs.py')
        shutil.copy2(self.directory/'source.json', self.out/'source.json')

    def op(self, **request):
        return ['/usr/bin/python3', self.guest_out + '/agent_jobs.py', '_guest', json.dumps(request)]

    def call(self, timeout=600, **request):
        result = guest(self.config, *self.op(**request), timeout=timeout)
        if result.returncode:
            raise VMUnavailable(f"Guest {request['op']} failed: {(result.stdout + result.stderr)[-2000:]}")
        return json.loads(result.stdout.strip().splitlines()[-1])

    def sync(self):
        self.call(op='sync', source=f"{SHARED}/agent-ws/{self.key}", work=self.guest_work,
                  manifest=self.guest_out + '/source.json', caches=self.job['cache_paths'],
                  tmp=f"{self.config['guest_root']}-tmp/{self.job['id']}")

    def inputs(self, work, paths, timeout):
        """Copy host-built paths (a link is copied as its target) into the guest workspace after the sync."""
        # A fresh directory per copy: the guest's virtiofs keeps a stale view of a share directory that the host
        # removed and created again, so a second desktop profile's inputs were 'No such file' in the guest.
        self.staged += 1
        staged = self.out/f'inputs-{self.staged}'
        staged.mkdir()
        for name in paths:
            found = work/name
            target = staged/name
            target.parent.mkdir(parents=True, exist_ok=True)
            if found.is_dir():
                shutil.copytree(found.resolve(), target, symlinks=True)
            else:
                shutil.copy2(found.resolve(), target)
        try:
            self.call(timeout=timeout, op='inputs', source=f'{self.guest_out}/{staged.name}', work=self.guest_work, paths=paths)
        except subprocess.TimeoutExpired:
            raise TimeoutError('Job wall-clock budget exhausted while copying vm_inputs')
        finally:
            shutil.rmtree(staged, ignore_errors=True)

    def environment(self, env):
        result = {k: v for k, v in env.items() if k not in HOST_ONLY_ENV}
        result.update({'PATH': self.config['path'], 'AGENT_JOB_ARTIFACTS': self.guest_out + '/artifacts',
                       'TMPDIR': f"{self.config['guest_root']}-tmp/{self.job['id']}",
                       'GIT_CEILING_DIRECTORIES': self.config['guest_root']})
        return result

    def wrap(self, command, env):
        self.runs += 1
        self.pidfile = f'{self.guest_out}/pids/{self.runs}'
        return [tart(), 'exec', self.config['name'], *self.op(op='run', work=self.guest_work, pidfile=self.pidfile,
                                                            env=self.environment(env), argv=command)]

    def kill(self, wait):
        try:
            guest(self.config, *self.op(op='kill', pidfile=self.pidfile, wait=wait), timeout=30 + wait)
        except (subprocess.TimeoutExpired, OSError):
            pass

    def abort(self):
        # The marker stops a run that has not written its pidfile yet; kill waits briefly for one that is starting.
        (self.out/'pids'/f'{self.runs}.cancel').touch()
        self.kill(wait=10)

    def reap(self):
        self.kill(wait=0)

    def finish(self, patterns, artifacts):
        self.install()
        result = self.call(op='finish', work=self.guest_work, manifest=self.guest_out + '/source.json',
                           patterns=patterns, artifacts=self.guest_out + '/artifacts',
                           tmp=f"{self.config['guest_root']}-tmp/{self.job['id']}")
        shutil.copytree(self.out/'artifacts', artifacts, dirs_exist_ok=True, symlinks=True)
        return result['modified']


def guest_main(request):
    """Runs inside the VM with the guest's python3; prints one JSON line, except for run, which execs."""
    op = request['op']
    if op == 'run':
        try:
            os.setpgid(0, 0)
        except PermissionError:  # already a session (and so a group) leader
            pass
        pidfile = Path(request['pidfile'])
        pidfile.with_suffix('.tmp').write_text(str(os.getpgrp()))
        pidfile.with_suffix('.tmp').replace(pidfile)
        if Path(request['pidfile'] + '.cancel').exists():
            return 130
        environment = {k: os.environ[k] for k in ('HOME', 'USER', 'LOGNAME', 'SHELL') if k in os.environ}
        environment.update(request['env'])
        Path(environment['TMPDIR']).mkdir(parents=True, exist_ok=True)
        os.chdir(request['work'])
        os.execvpe(request['argv'][0], request['argv'], environment)
    if op == 'kill':
        pidfile = Path(request['pidfile'])
        deadline = time.monotonic() + request.get('wait', 0)
        while not pidfile.exists() and time.monotonic() < deadline:
            time.sleep(.1)
        group = int(pidfile.read_text()) if pidfile.exists() else None
        for sig in ((signal.SIGTERM, signal.SIGKILL) if group else ()):
            try:
                os.killpg(group, sig)
            except (ProcessLookupError, PermissionError):  # gone, or zombies only
                break
            deadline = time.monotonic() + 3
            while time.monotonic() < deadline:
                try:
                    os.killpg(group, 0)
                except ProcessLookupError:
                    break
                time.sleep(.1)
        result = {}
    elif op == 'sync':
        work = Path(request['work'])
        materialize(work, read_json(Path(request['manifest']))['files'], Path(request['source']), request['caches'])
        os.utime(work)
        Path(request['tmp']).mkdir(parents=True, exist_ok=True)
        # Guest disk holds the current and the most recently used workspaces, like the host retention.
        others = sorted((p for p in work.parent.iterdir() if p.is_dir() and p != work), key=lambda p: p.stat().st_mtime, reverse=True)
        for stale in others[KEEP_WORKSPACES:]:
            shutil.rmtree(stale, ignore_errors=True)
        result = {}
    elif op == 'inputs':
        work = Path(request['work']).resolve()
        for name in request['paths']:
            target, found = work/name, Path(request['source'])/name
            if target.is_symlink() or target.is_file():
                target.unlink()
            elif target.is_dir():
                shutil.rmtree(target)
            target.parent.mkdir(parents=True, exist_ok=True)
            if found.is_dir():
                shutil.copytree(found, target, symlinks=True)
            else:
                shutil.copy2(found, target)
        result = {}
    elif op == 'finish':
        work = Path(request['work']).resolve()
        copy_artifacts(work, request['patterns'], Path(request['artifacts']))
        shutil.rmtree(request['tmp'], ignore_errors=True)
        result = {'modified': modified_input(work, read_json(Path(request['manifest']))['files'])}
    else:
        raise ValueError(f'Unknown guest operation: {op}')
    print(json.dumps(result), flush=True)
    return 0


def extract_failure_excerpt(log_path, max_lines=40, max_chars=3500):
    if not log_path.is_file():
        return None
    try:
        with log_path.open('rb') as stream:
            stream.seek(0, os.SEEK_END)
            size = stream.tell()
            stream.seek(max(0, size - 65536))
            raw = stream.read().decode('utf-8', 'replace')
    except OSError:
        return None
    lines = [line for line in raw.splitlines() if line.strip()]
    tail = '\n'.join(lines[-max_lines:])
    if len(tail) > max_chars:
        tail = tail[-max_chars:]
    return tail or None


def record_active_job(job):
    entry = {'id': job['id'], 'root': job['root']}
    path = home() / 'active-jobs.json'
    with mutex(home() / 'recent.lock'):
        try:
            entries = read_json(path) if path.exists() else []
            if not isinstance(entries, list):
                entries = []
        except (OSError, ValueError):
            entries = []
        entries = [e for e in entries if isinstance(e, dict) and e.get('id') != entry['id']]
        entries.append(entry)
        write_json(path, entries[-200:])


def record_recent_terminal(job):
    summary = {
        'id': job['id'],
        'root': job['root'],
        'status': job['status'],
        'source_sha256': job.get('source_sha256'),
        'log': job.get('log'),
        'finished': job.get('finished') or time.time(),
    }
    path = home() / 'recent-terminal.json'
    active_path = home() / 'active-jobs.json'
    with mutex(home() / 'recent.lock'):
        try:
            entries = read_json(path) if path.exists() else []
            if not isinstance(entries, list):
                entries = []
        except (OSError, ValueError):
            entries = []
        entries = [
            e for e in entries
            if isinstance(e, dict) and e.get('id') != summary['id']
            and (home() / 'jobs' / str(e.get('id', '')) / 'job.json').is_file()
        ]
        entries.append(summary)
        write_json(path, entries[-100:])
        if active_path.is_file():
            try:
                active = read_json(active_path)
                if isinstance(active, list):
                    kept = [e for e in active if isinstance(e, dict) and e.get('id') != summary['id']]
                    if len(kept) != len(active):
                        write_json(active_path, kept)
            except (OSError, ValueError):
                pass


def terminal_jobs_for(root):
    root_str = str(root)
    active_path = home() / 'active-jobs.json'
    if active_path.is_file():
        try:
            active = read_json(active_path)
        except (OSError, ValueError):
            active = []
        if isinstance(active, list):
            stale_ids = set()
            for entry in active:
                if not isinstance(entry, dict) or entry.get('root') != root_str:
                    continue
                jid = entry.get('id')
                if not jid:
                    continue
                try:
                    cur = status(jid)
                    if cur.get('status') in TERMINAL:
                        stale_ids.add(jid)
                except FileNotFoundError:
                    stale_ids.add(jid)
            if stale_ids:
                with mutex(home() / 'recent.lock'):
                    try:
                        cur_active = read_json(active_path) if active_path.is_file() else []
                        if isinstance(cur_active, list):
                            write_json(active_path, [e for e in cur_active if isinstance(e, dict) and e.get('id') not in stale_ids])
                    except (OSError, ValueError):
                        pass
    recent = home() / 'recent-terminal.json'
    if recent.is_file():
        try:
            entries = read_json(recent)
            if isinstance(entries, list):
                return [
                    e for e in entries
                    if isinstance(e, dict) and e.get('root') == root_str and e.get('status') in TERMINAL
                    and (home() / 'jobs' / str(e.get('id', '')) / 'job.json').is_file()
                ]
        except (OSError, ValueError):
            pass
    found = []
    for job in jobs():
        if job.get('root') != root_str:
            continue
        job = status(job['id'])
        if job.get('status') in TERMINAL:
            found.append(job)
    return found


def worker(job_id):
    directory = job_dir(job_id)
    # Duplicate launches cannot execute a job twice.
    with (directory/'worker.lock').open('a+') as owner:
        try:
            fcntl.flock(owner, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 75
        job = metadata(job_id)
        if job['status'] in TERMINAL:
            return 0
        update(job_id, worker_pid=os.getpid(), heartbeat=time.time())
        signal.signal(signal.SIGTERM, interrupt)
        signal.signal(signal.SIGINT, interrupt)
        held, checks, pruned = [], [], None
        status, error = 'failed', None
        started = time.monotonic()
        work = home()/'workspaces'/workspace_key(job)
        update(job_id, workspace=str(work))
        cleanup = []
        env = {}
        temporary = None
        desktop = DESKTOP in job['resources']
        vm, vm_used = None, False
        vm_patterns = [p for spec in job['profiles'] if DESKTOP in spec.get('resources', []) for p in spec.get('artifacts', [])]
        host_patterns = [p for spec in job['profiles'] if DESKTOP not in spec.get('resources', []) for p in spec.get('artifacts', [])]

        def launch(command, runner, timeout, cancel_file):
            if runner is None:
                return execute(command, work, env, timeout, cancel_file)
            # The local tart client needs the user's tart settings; the guest env travels inside the request.
            return execute(runner.wrap(command, env), work, dict(os.environ), timeout, cancel_file,
                           runner.abort, runner.reap, shown=command)
        try:
            while True:
                if (directory/'cancel').exists():
                    raise Interrupted()
                if time.time() - job['submitted'] > job['budget']:
                    raise TimeoutError('Job budget expired while queued')
                acquired = reserve(job)
                if acquired:
                    held, slots = acquired
                    break
                update(job_id, heartbeat=time.time())
                time.sleep(0.25)
            work.parent.mkdir(parents=True, exist_ok=True)
            if not work.exists():
                seed_workspace_caches(work, job)
            materialize(work, read_json(directory/'source.json')['files'], directory/'source', job['cache_paths'])
            artifacts = directory/'artifacts'
            artifacts.mkdir()
            # Outside the toolkit checkout and any dot directories (e.g. .t3, .agent-local): tools mis-handle dot paths.
            temp_base = Path(tempfile.gettempdir())
            if any(part.startswith('.') for part in temp_base.parts):
                temp_base = Path('/tmp')
            temporary = temp_base/f'agent-job-{job_id}'
            temporary.mkdir(parents=True, exist_ok=True)
            update(job_id, tmp=str(temporary))
            # No copied user credentials or arbitrary inherited API tokens.
            env = {k: v for k, v in os.environ.items() if k in
                   {'PATH','HOME','USER','LOGNAME','SHELL','LANG','LC_ALL','DEVELOPER_DIR','SDKROOT'}}
            env.update({'AGENT_JOB_ID': job_id, 'AGENT_JOB_SOURCE_SHA': job['source_sha256'],
                        'AGENT_JOB_ARTIFACTS': str(artifacts), 'TMPDIR': str(temporary),
                        'AGENT_SIMULATOR_SLOT': str(slots.get('apple-simulator', 0)),
                        'SONATE_UI_WORKERS': '1',
                        # Workspaces and TMPDIR live below the toolkit checkout; git must not find that repository.
                        'GIT_CEILING_DIRECTORIES': str(home())})
            status = 'passed'
            completed_setup = {'host': set(), 'vm': set()}
            for spec in job['profiles']:
                spec_env = spec.get('env', {})
                env.update(spec_env)
                # Per profile: an iOS or CPU profile submitted together with a desktop one stays on the host.
                in_vm = DESKTOP in spec.get('resources', [])
                setup_scope = 'vm' if in_vm else 'host'
                cleanup.extend((command, in_vm) for command in spec.get('cleanup', []))
                # host_setup runs on the host before the guest part; vm_inputs then carry its results into the VM.
                for phase in (('host_setup',) if in_vm else ()) + ('setup', 'commands'):
                    if in_vm and phase == 'setup':
                        # Checked on the host before the VM boots, so a broken profile fails fast.
                        check_inputs(work, spec.get('vm_inputs', []), read_json(directory/'source.json')['files'])
                        if vm is None:
                            config = vm_config()
                            vm_used = True
                            vm_start(config)
                            candidate = GuestJob(config, job, directory, work)
                            candidate.sync()
                            vm = candidate
                            update(job_id, runner='vm:' + config['name'])
                        if spec.get('vm_inputs'):
                            vm.inputs(work, spec['vm_inputs'], max(1, job['budget'] - (time.time()-job['submitted'])))
                    for command in spec.get(phase, []):
                        setup_key = (tuple(command), tuple(sorted(spec_env.items())))
                        if phase == 'setup' and setup_key in completed_setup[setup_scope]:
                            continue
                        if (directory/'cancel').exists():
                            raise Interrupted()
                        remaining = job['budget'] - (time.time()-job['submitted'])
                        if remaining <= 0:
                            raise TimeoutError('Job wall-clock budget exhausted')
                        tick = time.monotonic()
                        wall_start = time.time()
                        # A profile's own timeout raises the job's command timeout for that profile only.
                        code = launch(command, vm if in_vm and phase != 'host_setup' else None,
                                      min(max(job['timeout'], spec.get('timeout', 0)), remaining), directory/'cancel')
                        checks.append({'profile':spec['name'], 'phase':phase, 'argv':command,
                                       'exit_code':code, 'started':wall_start, 'finished':time.time(), 'seconds':round(time.monotonic()-tick,3)})
                        update(job_id, checks=checks, heartbeat=time.time())
                        if code:
                            status = 'timed-out' if code == 124 else 'failed'
                            break
                        if phase == 'setup':
                            completed_setup[setup_scope].add(setup_key)
                    if status != 'passed':
                        break
                if status != 'passed':
                    break
        except Interrupted:
            status = 'cancelled'
        except TimeoutError as exc:
            status, error = 'timed-out', str(exc)
        except MissingInput as exc:
            status, error = 'failed', str(exc)
        except Exception as exc:
            status, error = 'blocked', str(exc)
        finally:
            # Ignore repeated cancellation while restoring only this job's test resources.
            signal.signal(signal.SIGTERM, signal.SIG_IGN)
            signal.signal(signal.SIGINT, signal.SIG_IGN)
            for command, in_vm in reversed(cleanup):
                if in_vm and vm is None:  # the VM never became ready, so nothing ran there
                    continue
                try:
                    wall_start = time.time()
                    code = launch(command, vm if in_vm else None, 120, directory/'never-cancel-cleanup')
                    checks.append({'phase':'cleanup','argv':command,'exit_code':code,'started':wall_start,'finished':time.time()})
                    if code and status == 'passed':
                        status='failed'
                except Exception as exc:
                    error = f'Cleanup failed: {exc}'
                    status='failed'
            try:
                modified = None
                if vm:
                    modified = vm.finish(vm_patterns, directory/'artifacts')
                if work.exists():
                    copy_artifacts(work, host_patterns, directory/'artifacts')
                    modified = modified or modified_input(work, read_json(directory/'source.json')['files'])
                if status == 'passed' and modified:
                    status, error = 'failed', f'Test modified frozen source input: {modified}'
            except Exception as exc:
                # A cancelled or timed-out job keeps that status; the validation problem is added to its error.
                if status == 'passed':
                    status = 'failed'
                error = (error + '; ' if error else '') + f'Artifact or source validation failed: {exc}'
            if status == 'passed' and job.get('artifact_prune'):
                try:
                    pruned = prune_artifacts(directory/'artifacts', job['artifact_prune'])
                except Exception as exc:  # disk hygiene never changes a job's result
                    print(f'Artifact pruning skipped: {exc}', file=sys.stderr)
            if desktop:
                shutil.rmtree(home()/'vm-out'/job_id, ignore_errors=True)
            finished=time.time()
            trace_id=hashlib.sha256(job_id.encode()).hexdigest()[:32]
            spans=[]
            for index,check in enumerate(checks):
                spans.append({'traceId':trace_id,'spanId':hashlib.sha256((job_id+str(index)).encode()).hexdigest()[:16],
                              'name':'verification.'+check['phase'],'kind':1,
                              'startTimeUnixNano':str(int(check['started']*1e9)),'endTimeUnixNano':str(int(check['finished']*1e9)),
                              'attributes':[{'key':'process.exit_code','value':{'intValue':str(check['exit_code'])}}],
                              'status':{'code':1 if check['exit_code']==0 else 2}})
            try:
                write_json(directory/'trace.otlp.json',{'resourceSpans':[{'resource':{'attributes':[{'key':'service.name','value':{'stringValue':'agent-toolkit'}}]},'scopeSpans':[{'scope':{'name':'verification'},'spans':spans}]}]})
            except Exception as exc:
                status, error = 'failed', f'Trace export failed: {exc}'
            excerpt = extract_failure_excerpt(directory/'output.log') if status in {'failed', 'timed-out', 'blocked'} else None
            for lock in held:
                lock.close()
            held.clear()
            if temporary is not None:
                shutil.rmtree(temporary, ignore_errors=True)
                temporary = None
            final_job = update(job_id, status=status, error=error, checks=checks, finished=finished,
                               worker_seconds=round(time.monotonic()-started,3),
                               **({'pruned_artifacts': pruned} if pruned else {}),
                               **({'failure_excerpt': excerpt} if excerpt else {}))
            try:
                record_recent_terminal(final_job)
            except Exception as exc:
                print(f'Recent terminal index skipped: {exc}', file=sys.stderr)
            if vm_used and vm_config()['idle_stop_seconds'] > 0:  # 0 keeps the VM running
                try:
                    write_json(home()/'vm-last-use.json', {'time': time.time()})
                    subprocess.Popen([sys.executable, str(directory/'worker.py'), '_vm_idle', str(vm_config()['idle_stop_seconds'])],
                                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                     start_new_session=True, close_fds=True)
                except Exception as exc:  # an idle VM only costs memory until the next stop
                    print(f'VM idle stop not scheduled: {exc}', file=sys.stderr)
            try:
                collect()
            except Exception as exc:  # retention never changes a job's result
                print(f'Retention skipped: {exc}', file=sys.stderr)
        return 0 if status == 'passed' else 1


def status(job_id):
    for child in CHILDREN:
        child.poll()
    job = metadata(job_id)
    if job['status'] not in TERMINAL and not job.get('worker_pid') and time.time()-job['submitted'] > 30:
        job = update(job_id, status='interrupted', error='Worker did not start within 30 seconds', finished=time.time())
        record_recent_terminal(job)
        return job
    if job['status'] not in TERMINAL and job.get('worker_pid'):
        with (job_dir(job_id)/'worker.lock').open('a+') as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return job
            # No process owns the worker lock, so never report a dead worker as running.
            job = update(job_id, status='interrupted', error='Worker exited without final result', finished=time.time())
            record_recent_terminal(job)
    return job


def wait(job_id, seconds=60):
    deadline = time.monotonic()+seconds
    while True:
        job = status(job_id)
        if job['status'] in TERMINAL:
            d = job_dir(job_id)
            if not (d.is_dir() and worker_busy(d)) or time.monotonic() >= deadline:
                return job
            time.sleep(0.02)
            continue
        if time.monotonic() >= deadline:
            return job
        time.sleep(0.2)


def selection_entries(items):
    """Rule entries are profile names or {"profile": NAME, "filters": [TEST, ...]}; yields (name, filters or None)."""
    for item in items:
        if isinstance(item, str):
            yield item, None
        elif isinstance(item, dict) and isinstance(item.get('profile'), str) and isinstance(item.get('filters'), list) \
                and item['filters'] and all(isinstance(f, str) and f for f in item['filters']):
            yield item['profile'], list(item['filters'])
        else:
            raise ValueError('Selection entries are profile names or {"profile": NAME, "filters": [TEST, ...]}')


def plan(root, tier, paths, final=False):
    """Profiles, per-profile filters and deferred slow profiles for changed paths.

    Outside --final, fast and targeted tiers never pick an unfiltered slow profile: rules naming one defer it to the
    final run, and unmatched paths fall back to the cheapest configured fallback that is not slow (or to nothing).
    """
    config = read_json(Path(root)/'.agent/verify.json')
    profiles = config['profiles']
    mapping = config.get('selection', {})
    cheap_only = not final and tier != 'full'

    def fallback():
        entries = list(selection_entries(mapping.get('fallback', {}).get(tier, mapping.get('full', ['full']))))
        if any(n not in profiles for n, _ in entries):
            raise ValueError('Selection references missing profiles')
        if cheap_only:
            cheap = [(n, f) for n, f in entries if f or not slow(profiles[n])]
            if not cheap:  # only slow fallbacks: reported as deferred to the final run
                return entries
            cheapest = min(COSTS.get(profiles[n].get('cost', 'normal'), 1) for n, _ in cheap)
            entries = [(n, f) for n, f in cheap if COSTS.get(profiles[n].get('cost', 'normal'), 1) == cheapest]
        return entries

    chosen = []
    if tier == 'full':
        chosen = list(selection_entries(mapping.get('full', ['full'])))
    else:
        if not paths:
            result = subprocess.run(['git','diff','--name-only','HEAD'],cwd=root,capture_output=True,text=True)
            paths = result.stdout.splitlines()
            result = subprocess.run(['git','ls-files','--others','--exclude-standard'],cwd=root,capture_output=True,text=True)
            paths += result.stdout.splitlines()
        for path in paths:
            matched = False
            for rule in mapping.get('rules',[]):
                if any(fnmatch.fnmatch(path,p) for p in rule['paths']):
                    chosen += selection_entries(rule.get(tier, []))
                    matched = True
            if not matched:
                chosen += fallback()
        if not paths:
            chosen = fallback()
    filters, unfiltered = {}, set()
    for name, values in chosen:
        filters.setdefault(name, [])
        if values is None:
            unfiltered.add(name)
        else:
            filters[name] += [f for f in values if f not in filters[name]]
    if any(p not in profiles for p in filters):
        raise ValueError('Selection references missing profiles')
    # An unfiltered request covers every filter, except for a slow profile outside --final: its filtered tests still
    # run now, and the unfiltered run is deferred to the end of the batch.
    deferred = [n for n in filters if cheap_only and n in unfiltered and slow(profiles[n])]
    for name in unfiltered:
        if name not in deferred:
            filters[name] = []
    selected_profiles = [n for n in filters if n not in deferred or filters[n]]
    gate_names = config.get('fast_gate', [])
    if gate_names and tier == 'targeted' and (selected_profiles or deferred):
        if not isinstance(gate_names, list) or any(not isinstance(g, str) or g not in profiles for g in gate_names):
            raise ValueError('fast_gate references missing profiles')
        prefix = [g for g in gate_names if g not in selected_profiles and not slow(profiles[g])]
        selected_profiles = prefix + selected_profiles
    return {'profiles': selected_profiles,
            'filters': {n: f for n, f in filters.items() if f}, 'deferred': deferred}


def select(root, tier, paths, final=False):
    return plan(root, tier, paths, final)['profiles']


def stats_summary():
    all_jobs = records()
    by_status = {}
    by_profile = {}
    total_setup = 0.0
    total_commands = 0.0
    total_worker = 0.0
    queue_waits = []
    project_roots = {}
    for job in all_jobs:
        st = job.get('status', 'unknown')
        by_status[st] = by_status.get(st, 0) + 1
        if job.get('worker_seconds') is not None:
            total_worker += job['worker_seconds']
        if job.get('started') and job.get('submitted'):
            queue_waits.append(max(0.0, job['started'] - job['submitted']))
        proj = Path(job['root']).name
        project_roots[proj] = job['root']
        for check in job.get('checks', []):
            phase = check.get('phase')
            sec = check.get('seconds')
            if sec is None and check.get('finished') and check.get('started'):
                sec = max(0.0, check['finished'] - check['started'])
            sec = sec or 0.0
            if phase in ('setup', 'host_setup'):
                total_setup += sec
            elif phase == 'commands':
                total_commands += sec
            prof = check.get('profile')
            if not prof:
                continue
            key = f'{proj}:{prof}'
            entry = by_profile.setdefault(key, {
                'project': proj, 'profile': prof, 'runs': 0, 'failed': 0, 'durations': [], 'setup_s': 0.0, 'cmd_s': 0.0
            })
            if phase == 'commands':
                entry['runs'] += 1
                if check.get('exit_code', 0) != 0:
                    entry['failed'] += 1
                entry['durations'].append(sec)
                entry['cmd_s'] += sec
            elif phase in ('setup', 'host_setup'):
                entry['setup_s'] += sec
    profiles_out = []
    hints = []
    for entry in by_profile.values():
        durs = sorted(entry.pop('durations'))
        med = round(statistics.median(durs), 2) if durs else 0.0
        mx = round(max(durs), 2) if durs else 0.0
        entry['median_s'] = med
        entry['max_s'] = mx
        entry['setup_s'] = round(entry['setup_s'], 2)
        entry['cmd_s'] = round(entry['cmd_s'], 2)
        profiles_out.append(entry)
        if mx > 120:
            cfg_path = Path(project_roots[entry['project']]) / '.agent/verify.json'
            if cfg_path.is_file():
                try:
                    spec = read_json(cfg_path).get('profiles', {}).get(entry['profile'], {})
                    missing = []
                    if spec.get('cost') != 'slow':
                        missing.append('cost:slow')
                    if not spec.get('allow_filters') and len(spec.get('commands', [])) == 1:
                        missing.append('allow_filters')
                    if missing:
                        hints.append(f"{entry['project']}:{entry['profile']} max={mx}s missing {', '.join(missing)}")
                except (OSError, ValueError):
                    pass
    profiles_out.sort(key=lambda p: p['cmd_s'] + p['setup_s'], reverse=True)
    return {
        'jobs': len(all_jobs),
        'by_status': by_status,
        'total_worker_s': round(total_worker, 2),
        'total_setup_s': round(total_setup, 2),
        'total_commands_s': round(total_commands, 2),
        'median_queue_wait_s': round(statistics.median(queue_waits), 2) if queue_waits else 0.0,
        'profiles': profiles_out,
        'hints': hints,
    }


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest='action',required=True)
    for action in ('submit','run'):
        p=sub.add_parser(action)
        p.add_argument('profiles',nargs='+')
        p.add_argument('--root',type=Path,default=Path.cwd())
        p.add_argument('--filter',action='append',default=[])
        p.add_argument('--timeout',type=float,default=1800)
        p.add_argument('--budget',type=float,default=7200)
        p.add_argument('--final',action='store_true',help='the one full run at the end of a batch; required for unfiltered slow profiles')
        p.add_argument('--lane',choices=LANES,default=None,help='interactive (default) or batch (24/7 fleet, leaves CPU headroom)')
    p=sub.add_parser('vm',help='agent UI VM for macos-desktop profiles');p.add_argument('vm_action',choices=['setup','start','gui','stop','status'])
    p=sub.add_parser('_guest');p.add_argument('request')
    p=sub.add_parser('_vm_idle');p.add_argument('seconds',type=float)
    for action in ('status','wait','cancel','_worker'):
        p=sub.add_parser(action);p.add_argument('id')
        if action=='wait':
            p.add_argument('--seconds',type=float,default=60)
            p.add_argument('--until-done',action='store_true',help='wait up to job budget+60s so background tasks wake once on completion')
    sub.add_parser('jobs')
    sub.add_parser('gc')
    sub.add_parser('stats')
    p=sub.add_parser('resources');p.add_argument('--set',action='append',default=[])
    p=sub.add_parser('match');p.add_argument('id');p.add_argument('--root',type=Path,default=Path.cwd())
    for action in ('auto','select'):
        p=sub.add_parser(action);p.add_argument('--root',type=Path,default=Path.cwd());p.add_argument('--tier',choices=['fast','targeted','full'],default='targeted');p.add_argument('paths',nargs='*')
        p.add_argument('--final',action='store_true',help='the one full run at the end of a batch: include slow profiles')
        if action=='auto':
            p.add_argument('--lane',choices=LANES,default=None,help='interactive (default) or batch (24/7 fleet, leaves CPU headroom)')
    args=parser.parse_args()
    try:
        if args.action in ('submit','run'):
            job=submit(args.root,args.profiles,args.filter,args.timeout,args.budget,final=args.final,lane=args.lane)
            print(json.dumps({'id':job['id'],'status':job['status'],'lane':job['lane'],'source_sha256':job['source_sha256'],'log':job['log']}),flush=True)
            if args.action=='run':
                while job['status'] not in TERMINAL:job=wait(job['id'],60)
                print(json.dumps(job,indent=2));return 0 if job['status']=='passed' else 1
        elif args.action=='_worker':return worker(args.id)
        elif args.action=='_guest':return guest_main(json.loads(args.request))
        elif args.action=='_vm_idle':return vm_idle(args.seconds)
        elif args.action=='vm':
            config=vm_config()
            if args.vm_action=='setup':vm_setup(config)
            elif args.vm_action in ('start','gui'):
                vm_start(config,graphics=args.vm_action=='gui');write_json(home()/'vm-manual.json',{'time':time.time()})
            elif args.vm_action=='stop':
                vm_stop(config);(home()/'vm-manual.json').unlink(missing_ok=True)
            print(json.dumps({'name':config['name'],'image':config['image'],'state':vm_state(config) or 'missing'}))
        elif args.action=='status':print(json.dumps(status(args.id),indent=2))
        elif args.action=='wait':
            seconds=max(args.seconds,metadata(args.id).get('budget',7200)+60.0) if args.until_done else args.seconds
            job=wait(args.id,seconds);print(json.dumps(job,indent=2))
            return 0 if job['status']=='passed' else (2 if job['status'] not in TERMINAL else 1)
        elif args.action=='cancel':
            job=metadata(args.id)
            if job['status'] not in TERMINAL:(job_dir(args.id)/'cancel').touch()
            print(json.dumps({'id':args.id,'cancellation_requested':job['status'] not in TERMINAL}))
        elif args.action=='resources':
            values=capacities()
            for item in args.set:
                resource, value=item.split('=',1)
                if not re.fullmatch(r'[a-z0-9-]+',resource):raise ValueError('Invalid resource name')
                value=int(value)
                if not 1<=value<=8 or (resource=='macos-desktop' and value!=1):raise ValueError('Invalid resource capacity')
                values[resource]=value
            if args.set:write_json(home()/'resources.json',values)
            print(json.dumps(values,indent=2))
        elif args.action=='match':
            job=metadata(args.id);root=args.root.resolve()
            current=capture(root,read_json(root/'.agent/verify.json'))['sha256']
            matches=str(root)==job['root'] and current==job['source_sha256']
            print(json.dumps({'id':args.id,'matches':matches,'status':job['status']}))
            return 0 if matches and job['status']=='passed' else 1
        elif args.action=='auto':
            chosen=plan(args.root,args.tier,args.paths,args.final)
            later={'deferred':chosen['deferred'],'deferred_note':'Slow profiles run once when the whole batch is done: '
                   'python3 scripts/agent-verify.py auto --final'} if chosen['deferred'] else {}
            if chosen['profiles']:
                result=dict(submit(args.root,chosen['profiles'],final=args.final,profile_filters=chosen['filters'],lane=args.lane),**later)
            elif later:result=dict({'status':'deferred'},**later)
            else:result={'status':'not-required','reason':'Selection contains documentation-only changes'}
            print(json.dumps(result))
        elif args.action=='jobs':print(json.dumps(records(),indent=2))
        elif args.action=='gc':print(json.dumps(collect(),indent=2))
        elif args.action=='stats':print(json.dumps(stats_summary(),indent=2))
        elif args.action=='select':print(json.dumps(plan(args.root,args.tier,args.paths,args.final)))
        return 0
    except (ValueError,KeyError,OSError,VMUnavailable,subprocess.CalledProcessError) as exc:
        print(str(exc),file=sys.stderr);return 1


if __name__=='__main__':
    sys.exit(main())
