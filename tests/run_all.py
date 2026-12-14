"""Run the whole portal suite against a locally served build.

    python tests/run_all.py                 # local build on :8081
    PORTAL_BASE_URL=https://mcq-portal-jade.vercel.app python tests/run_all.py

The built-in local server applies gzip to text assets so transfer budgets are
measured on encoded responses, not the identity-only Python development server.
Every spec is a plain script that exits non-zero when a check fails, so the
suite is easy to run one at a time and easy to read in CI logs.
"""
import os
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.stdout.reconfigure(encoding='utf-8', errors='replace')
PORT = os.environ.get('PORTAL_PORT', '8081')
SPECS = [
    'test_source_schema.py',
    'test_banks.py',
    'test_accounts.py',
    'test_pin_change.py',
    'test_catalog.py',
    'test_source_flow.py',
    'test_quiz.py',
    'test_bot_competition.py',
    'test_league.py',
    'test_league_privacy.py',
    'test_league_bot_disclosure.py',
    'test_league_subject_accuracy.py',
    'test_vs_offline_competition.py',
    'test_offline_cold_start.py',
    'test_vs.py',
    'test_vs_revamp.py',
    'test_vs2.py',
    'test_player_card.py',
    'test_share.py',
    'test_tour.py',
    'test_offline.py',
    'test_a11y.py',
    'test_adversarial_continuity.py',
    'test_deliberate_failure_chaos.py',
    'test_network_data_consumption.py',
    'test_vs_adaptive_integration.py',
    'test_security.py',
    'test_sync_reliability.py',
    'test_sync_concurrency.py',
    'test_sync_edge_cases.py',
    'test_sync_multitab.py',
    'test_logout_sync_guard.py',
    'test_achievements.py',
    'test_achievements_flow.py',
    'test_phase0.py',
    'test_review.py',
    'test_review_flow.py',
    'test_search.py',
    'test_search_flow.py',
    'test_admin_flags.py',
    'test_subject_mastery.py',
]


def wait_for_server(url, tries=40):
    for _ in range(tries):
        try:
            urllib.request.urlopen(url, timeout=2)
            return True
        except Exception:
            time.sleep(0.25)
    return False


def selected_specs():
    skipped = {
        spec.strip()
        for spec in os.environ.get('PORTAL_SKIP_SPECS', '').split(',')
        if spec.strip()
    }
    unknown = skipped.difference(SPECS)
    if unknown:
        raise ValueError('unknown specs in PORTAL_SKIP_SPECS: ' + ', '.join(sorted(unknown)))
    return [spec for spec in SPECS if spec not in skipped], sorted(skipped)


def failing_report_rows(rows):
    return [row for row in rows if row.startswith('FAIL')]


def main():
    try:
        specs, skipped = selected_specs()
    except ValueError as e:
        print(str(e), flush=True)
        return 2
    if skipped:
        print('skipping specs: ' + ', '.join(skipped), flush=True)

    report = os.path.join(HERE, 'report.txt')
    if os.path.exists(report):
        os.remove(report)

    own_server = 'PORTAL_BASE_URL' not in os.environ
    server = None
    if own_server:
        server = subprocess.Popen([sys.executable, os.path.join(HERE, 'gzip_server.py'), PORT],
                                  cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if not wait_for_server('http://127.0.0.1:%s/index.html' % PORT):
            print('server did not start', flush=True)
            server.terminate()
            return 2

    env = dict(os.environ)
    env.setdefault('PORTAL_BASE_URL', 'http://127.0.0.1:%s' % PORT)

    failed = []
    try:
        for spec in specs:
            print('--- ' + spec, flush=True)
            res = subprocess.run([sys.executable, os.path.join(HERE, spec)],
                                 cwd=HERE, env=env, stdout=subprocess.PIPE,
                                 stderr=subprocess.STDOUT)
            out = res.stdout.decode('utf-8', 'replace')
            print(out, flush=True)
            if res.returncode != 0:
                failed.append(spec)
    finally:
        if server:
            server.terminate()

    print('=== summary ===', flush=True)
    bad = []
    if os.path.exists(report):
        rows = [l.rstrip('\n') for l in open(report, encoding='utf-8')]
        total = len(rows)
        bad = failing_report_rows(rows)
        print('%d checks, %d failed' % (total, len(bad)), flush=True)
        for r in bad:
            print(r, flush=True)
    else:
        print('no report written', flush=True)
        failed = specs

    if failed or bad:
        if failed:
            print('failing specs: ' + ', '.join(failed), flush=True)
        if bad and not failed:
            print('check failures are recorded in tests/report.txt', flush=True)
        return 1
    if skipped:
        print('%d selected specs green; %d skipped' % (len(specs), len(skipped)), flush=True)
    else:
        print('all specs green', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
