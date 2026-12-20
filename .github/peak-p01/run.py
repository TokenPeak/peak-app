"""One-shot dev experiment. The only input to the offline driver is a fixed synthetic plan."""
from collections import Counter
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory

# SHA-256 over the original file bytes. The workflow separately pins this launcher.
PINS = {
    'cases.json': 'a8d7a2490b57df74c3be2825b4dcd5ddd25d2044fd6d2236446f7c1d30d1e9ba',
    'offline/acceptance.mjs': '88b91e29e4d14b10f2bbf0ce80e7cf7f11929079e6b2cd57f91545fd9d504454',
    'offline/examples.mjs': 'bd9b7cd49b9f903a61899486be5f7fd739bbfe5daaaeb81a43d29e9debf81190',
    'offline/fiction.mjs': '5c1dc51e836f0bee1375b2bdf8c0b907f87223bb9aea119c2ff3f86f62651def',
    'offline/subject/scripts/pr-gate/batches.mjs': '7979cb33d8cdda8b7f1e8e58ff05ac2fb3d2b08904d997aca9a284ee277fdfaf',
    'offline/subject/scripts/pr-gate/diagnostics.mjs': '3f202340e0fa07db89e09a16f1c1653d1a08f4d3081514c3c0088c25900978da',
    'offline/subject/scripts/pr-gate/disclosure.mjs': 'aa4f62975574e9e5e35429144ba856a7cf32b325e7b85e4041de06b5d4d8bee0',
    'offline/subject/scripts/pr-gate/gate.mjs': 'f774a61884db73de4a01ca50ebeb696d4781fb8912bc7d57005c769ae59b92f3',
    'offline/subject/scripts/pr-gate/manifest.mjs': '40e059e1686912f1bc9f714d9fbf47e55da5fd7a5318aaac59db4b9089acb4c0',
    'offline/subject/scripts/pr-gate/review.mjs': '51357903fd228f1063c12e84fa86f11e41c9246788c4203917f50723ddd742f2',
    'offline/subject/scripts/pr-gate/schema.json': 'f011caeeb301a4d81758c246b85e291be3d8c05b9b1baef846a3533399453999',
    'offline/subject/scripts/pr-gate/supervisor.mjs': 'a6f868748950c2488e5fcf3485c181c7aa366603fae9cf4c6ed3331741bccdae',
    'offline/subject/tests/isolated-producer.mjs': 'c42391474abe1b616d1e8ec679673a6ab72e3e8d0c9323fa3fb56ad97e479cce',
    'tools/observer.mjs': '5fd79ec35364fa0cd174c60395281f13daf7a1cf3ef27245967c17fceb82a84a',
    'verify.fixture.txt': '8ee6c7a3295e52f217fc4ad42e545aa072e44ab1afa24bfb0f257e1a846242cf',
}
# id, size, condition, expected history, events, children, receipt, final check, consumer
PLANS = [
    ['one-file', 1, 'normal', 'success', 'T1 T2 T3', 6, 'verified', 'passed', 'eligible'],
    ['multi-34', 34, 'normal', 'success', 'T1 T2 T3', 10, 'verified', 'passed', 'eligible'],
    ['waiting-ci', 2, 'in_progress', 'pending', '', 0, 'absent', 'not-run', 'blocked'],
    ['failed-ci', 2, 'failed', 'error', '', 0, 'absent', 'not-run', 'blocked'],
    ['veto-codex', 2, 'veto', 'failure', '', 6, 'absent', 'not-run', 'blocked'],
    ['veto-claude-final', 34, 'veto-final', 'failure', '', 10, 'absent', 'not-run', 'blocked'],
    ['initial-write-unavailable', 2, 'pending-offline', 'no-record', '', 0, 'absent', 'not-run', 'blocked'],
    ['missing-platform', 2, 'platform-unavailable', 'held', '', 6, 'absent', 'not-run', 'blocked'],
    ['ack-lost', 2, 'receipt-lost', 'held', 'T1 receipt-lost', 6, 'absent', 'not-run', 'blocked'],
    ['before-confirm-outage', 2, 'evidence-after-t1', 'held', 'T1', 6, 'received', 'not-run', 'blocked'],
    ['publisher-unavailable', 2, 'confirmation-offline', 'held', 'T1 confirmation-offline', 6, 'verified', 'not-run', 'blocked'],
    ['final-ci-unavailable', 2, 'final-jobs', 'held', 'T1 T2', 6, 'verified', 'unknown', 'blocked'],
    ['before-consume-revision', 34, 'new-version-t2', 'held', 'T1 T2', 10, 'verified', 'rejected', 'blocked'],
    ['consumer-offline', 2, 'consumer-offline', 'held', 'T1 T2 consumer-offline', 6, 'verified', 'passed', 'blocked'],
]
FIXTURE = 'offline/subject/.github/workflows/verify.yml'
WORKER = 'offline/subject/tests/isolated-producer.mjs'
HOOK = 'tools/observer.mjs'
CHILD_FLAGS = ['--permission', '--no-addons', '--max-old-space-size=48',
               '--disallow-code-generation-from-strings', '--unhandled-rejections=strict',
               '--input-type=module', '--eval']


def require(ok):
    if not ok:
        raise ValueError('incomplete evidence')


def digest(data):
    return sha256(data).hexdigest()


def stage(root, node):
    source = Path(__file__).resolve().parent
    modules = {}
    for name, pin in PINS.items():
        path = source / name
        require(path.resolve() == path and path.is_file() and path.stat().st_nlink == 1)
        data = path.read_bytes()
        require(digest(data) == pin)
        if name == 'cases.json':
            payload = json.loads(data)
            require(payload == {
                'synthetic': True, 'schema': 'p01-fixtures-v1',
                'changes': [{'file': f'src/notes-{i}.ts', 'before': f'old{i}\n', 'after': f'new{i}\n'}
                            for i in range(1, 35)],
                'cases': [dict(id=p[0], files=p[1], condition=p[2]) for p in PLANS],
            })
            continue
        # The historical workflow is read as bytes only, outside the checkout.
        target = root / (FIXTURE if name == 'verify.fixture.txt' else name)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as out:
            out.write(data)
        if name not in (WORKER, HOOK, 'verify.fixture.txt'):
            modules[target.as_uri()] = pin
    require(len(modules) == 11 and len(payload['cases']) == 14)
    paths = dict(root=str(root), exe=str(node), hook=PINS[HOOK], worker=PINS[WORKER], modules=modules)
    encoded = json.dumps(paths, sort_keys=True).encode()
    (root / 'tools/paths.json').write_bytes(encoded)
    return paths, digest(encoded), payload['cases']


def collect(root, spec, paths, pin):
    args = [paths['exe'], '--permission', '--no-addons', '--disallow-code-generation-from-strings',
            '--unhandled-rejections=strict', '--allow-child-process']
    args += ['--allow-fs-read=' + str(root / p) for p in ('offline', HOOK, 'tools/paths.json')]
    args += ['--import', str(root / HOOK), str(root / 'offline/acceptance.mjs'),
             json.dumps(spec, separators=(',', ':')), pin]
    env = {k: str(root / ('home' if k == 'HOME' else 'tmp')) for k in ('HOME', 'TMP', 'TMPDIR', 'TEMP')}
    with subprocess.Popen(args, cwd=root, env=env, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True) as job:
        try:
            out, err = job.communicate(timeout=75)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(job.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            job.wait(timeout=5)
            raise
        require(job.returncode == 0)
    # The original driver prints a record before the last assertions. Check its exit first.
    require(len(out.splitlines()) == 1 and len(out) <= 1024 * 1024 and len(err) <= 1024 * 1024)
    events = []
    for line in err.decode('utf-8').splitlines():
        if re.fullmatch(r'\(node:\d+\) SecurityWarning: The flag --allow-child-process must be used '
                        r'with extreme caution\. It could invalidate the permission model\.', line):
            continue
        if line == '(Use ' + chr(96) + 'node --trace-warnings ...' + chr(96) + ' to show where the warning was created)':
            continue
        events.append(json.loads(line))
    require(events[0] == dict(k='bootstrap', version='v24.12.0', sha=paths['hook'], pins=pin, cwd=str(root)))
    loaded, started, closed = {}, {}, {}
    for e in events[1:]:
        if e['k'] == 'module':
            require(e['url'] not in loaded and e['disk'] == e['observed'])
            loaded[e['url']] = e['observed']
        elif e['k'] == 'program':
            require(e['args'] == CHILD_FLAGS and e['exe'] == paths['exe'] and e['sha'] == paths['worker'])
            require(e['pid'] not in started)
            started[e['pid']] = True
        elif e['k'] == 'close':
            require(e['pid'] in started and e['pid'] not in closed)
            closed[e['pid']] = (e['code'], e['signal'])
        else:
            raise ValueError('unexpected event')
    require(loaded == paths['modules'] and set(started) == set(closed))
    record = json.loads(out)
    children = record['records']
    require(len(children) == spec[5] == len(closed))
    require(closed == {r['pid']: (r['exit'], r['signal']) for r in children})
    require(all(r['reaped'] and r['delivered'] and r['exit'] == 0 and r['signal'] is None
                and r['stderr'] == 0 and r['events'][-1] == 'close' for r in children))
    return record


def check(record, plan):
    spec = plan[:6]
    name, _, _, expected, trace, count = spec
    receipt, final, consumer = plan[6:]
    gate = expected if expected in ('success', 'pending') else 'rejected'
    history = [] if expected == 'no-record' else [[41, 'pending']]
    if expected in ('success', 'error', 'failure'):
        history.append([42, expected])
    require(record['name'] == name and record['spec'] == spec)
    require(record['history'] == history and record['result']['value'] == gate)
    a = record['audit']
    require((a['receipt'], a['finalCheck'], a['consumer']) == (receipt, final, consumer))
    require([e['step'] for e in a['phases']] == trace.split() and a['attempts'] == int(bool(trace)))
    if gate == 'success':
        require(a['publisher'] == 'confirmed' and receipt == 'verified' and final == 'passed')
        require(consumer == 'eligible' and trace == 'T1 T2 T3')
    else:
        require(consumer == 'blocked' and 'T3' not in trace.split())
    # Boundary is an exclusive upper bound. Keep both terminal samples.
    observations = record['observations']
    n = record['boundary']
    require(0 < n and len(observations) == n + 2)
    require(all(e['state'] in ('empty', 'pending') and e['consumer'] == 'blocked' for e in observations[:n]))
    require([e['point'] for e in observations[n:]] == ['settled', 'later'])
    last = history[-1][1] if history else 'empty'
    require(all(e['state'] == last and e['consumer'] == consumer and e['receipt'] == receipt
                and e['final'] == final for e in observations[n:]))
    # Log only checked, fixed labels. No raw stdout, stderr, paths, input text or receipts.
    print(f'SYNTHETIC {name} gate={gate} latest={last} receipt={receipt} final={final} '
          f'consumer={consumer} events={trace or "none"} workers={count} pre_samples={n}', flush=True)
    return gate


def main():
    require(sys.platform == 'linux' and len(sys.argv) == 2)
    node = Path(sys.argv[1]).resolve(strict=True)
    version = subprocess.run([str(node), '--version'], env={}, stdin=subprocess.DEVNULL,
                             capture_output=True, timeout=10, check=True)
    require(version.stdout.strip() == b'v24.12.0' and not version.stderr)
    print('Synthetic only. Child process permission is not a sandbox. Node v24.12.0 SHA-256', digest(node.read_bytes()))
    totals = Counter()
    with TemporaryDirectory(prefix='peak-p01-') as tmp:
        root = Path(tmp).resolve()
        (root / 'home').mkdir()
        (root / 'tmp').mkdir()
        paths, pin, cases = stage(root, node)
        for data, plan in zip(cases, PLANS, strict=True):
            spec = [data['id'], data['files'], data['condition'], *plan[3:6]]
            totals[check(collect(root, spec, paths, pin), plan)] += 1
    require(totals == {'success': 2, 'pending': 1, 'rejected': 11})
    print('14 synthetic expectations matched. No platform receipt or merge approval. BLOCKED.')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit('Dev-only synthetic verification incomplete. BLOCKED.')
