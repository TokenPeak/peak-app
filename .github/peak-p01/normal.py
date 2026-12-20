"""GitHub dev only. Two fixed synthetic cases. No approval or real platform receipt."""
from contextlib import redirect_stdout
from hashlib import sha256
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory

driver_sha = '769f7c56e72a73b123b90dd024f22f98abec76c695cc7df5cf4195416bb019fc'
normal_plans = [
    ['one-file', 1, 'normal', 'success', 'T1 T2 T3', 6, 'verified', 'passed', 'eligible'],
    ['multi-34', 34, 'normal', 'success', 'T1 T2 T3', 10, 'verified', 'passed', 'eligible'],
]


def main():
    if sys.platform != 'linux' or sys.version_info < (3, 10) or len(sys.argv) != 2:
        raise ValueError('runtime')
    path = Path(__file__).resolve().with_name('run.py')
    if path.resolve(strict=True) != path or path.stat().st_nlink != 1 or sha256(path.read_bytes()).hexdigest() != driver_sha:
        raise ValueError('driver')
    # Load the pinned helpers under a non-main name. The full suite has its own entry point.
    driver = runpy.run_path(str(path), run_name='peak_synthetic_driver')
    require = driver['require']
    require([p for p in driver['PLANS'] if p[2] == 'normal'] == normal_plans)

    node = Path(sys.argv[1]).resolve(strict=True)
    version = subprocess.run([str(node), '--version'], env={}, stdin=subprocess.DEVNULL,
                             capture_output=True, timeout=10, check=True)
    require(version.stdout.strip() == b'v24.12.0' and not version.stderr)
    print('Synthetic only. Child process permission is not a sandbox. Node v24.12.0 SHA-256',
          sha256(node.read_bytes()).hexdigest(), flush=True)

    with TemporaryDirectory(prefix='peak-p01-normal-') as tmp:
        root = Path(tmp).resolve()
        (root / 'home').mkdir()
        (root / 'tmp').mkdir()
        paths, pin, cases = driver['stage'](root, node)
        require([c for c in cases if c['condition'] == 'normal'] ==
                [dict(id=p[0], files=p[1], condition=p[2]) for p in normal_plans])
        matched = []
        for plan in normal_plans:
            record = driver['collect'](root, plan[:6], paths, pin)
            require(record['audit']['platform'] == 'simulated')
            # Keep every assertion, but keep simulated approval fields out of the job log.
            with redirect_stdout(None):
                require(driver['check'](record, plan) == 'success')
            matched.append(plan[0])
            print(f'SYNTHETIC ONLY case={plan[0]} files={plan[1]} expectation=matched '
                  f'events={plan[4]} workers={plan[5]} merge=BLOCKED', flush=True)
        require(matched == ['one-file', 'multi-34'])
    print('Synthetic Only - 2/2 normal cases matched. No platform receipt. No Merge Approval. BLOCKED.')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit('Synthetic Only - two-case verification incomplete. No Merge Approval. BLOCKED.')
