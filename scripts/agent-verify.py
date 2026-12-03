#!/usr/bin/env python3
"""Shared Codex/Claude/Antigravity verification entrypoint: frozen async jobs by default."""
import json
import os
from pathlib import Path
import subprocess
import sys

toolkit_env = os.environ.get('AGENT_TOOLKIT_ROOT')
if toolkit_env and (Path(toolkit_env) / 'templates/agent_jobs.py').is_file():
    sys.path.insert(0, str(Path(toolkit_env) / 'templates'))
import agent_jobs

root = Path(__file__).resolve().parents[1]
args = sys.argv[1:]
if args and args[0] == 'fleet':
    toolkit_root = Path(toolkit_env) if toolkit_env else Path.home() / 'code/agent-toolkit'
    fleet_py = toolkit_root / 'fleet.py'
    if not fleet_py.is_file():
        sys.exit(f'Fleet control plane not found: {fleet_py}')
    sys.exit(subprocess.run([sys.executable, str(fleet_py), *args[1:]]).returncode)
if '--in-place' in args:
    args.remove('--in-place')
    sys.exit(subprocess.run([sys.executable, str(Path(__file__).with_name('agent-local-verify.py')), *args]).returncode)
if args == ['--list']:
    for name, spec in agent_jobs.read_json(root/'.agent/verify.json')['profiles'].items():
        print(f"{name}: {spec.get('description','')}")
    sys.exit(0)
if '--dry-run' in args:
    args.remove('--dry-run')
    if len(args)!=1: sys.exit('Use PROFILE --dry-run')
    spec = agent_jobs.read_json(root/'.agent/verify.json')['profiles'][args[0]]
    agent_jobs.validate_spec(spec)
    print(json.dumps(spec,indent=2));sys.exit(0)
commands = {'submit','run','status','wait','cancel','jobs','select','auto','match','resources','gc','vm','stats'}
if args and args[0] not in commands and not args[0].startswith('-'):
    args.insert(0,'submit')
if args and args[0] in {'submit','run','select','auto','match'} and '--root' not in args:
    args += ['--root',str(root)]
sys.argv = [sys.argv[0]] + args
sys.exit(agent_jobs.main())
