#!/usr/bin/env python3
import os, shutil, sys
ak = os.environ.get("AK_BIN") or shutil.which("ak") or os.path.expanduser("~/.local/bin/ak")
if not os.path.isfile(ak): sys.exit(f"ak binary not found: {ak}")
os.environ["AK_VERIFY_SHIM_ROOT"] = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
os.execv(ak, [ak, "verify", *sys.argv[1:]])
