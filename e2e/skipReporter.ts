import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';

/** The list reporter prints skipped titles but omits the archive condition. */
export default class SkipReporter implements Reporter {
  private readonly reasons: string[] = [];

  onTestEnd(test: TestCase, result: TestResult) {
    if (result.status !== 'skipped') return;
    const reason = result.annotations.find((a) => a.type === 'skip' || a.type === 'fixme');
    this.reasons.push(`${test.title} — ${reason?.description ?? 'no reason recorded'}`);
  }

  onEnd() {
    if (this.reasons.length) console.log('Skipped browser tests\n' + this.reasons.join('\n'));
  }
}
