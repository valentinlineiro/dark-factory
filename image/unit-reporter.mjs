// Custom node:test reporter writing a Playwright-compatible report JSON for dark-factory.
import { writeFileSync } from 'node:fs';

export default async function* unitReporter(source) {
  const specs = [];
  const errors = [];
  for await (const event of source) {
    if (event.type === 'test:pass' || event.type === 'test:fail') {
      const data = event.data ?? {};
      if (data.details?.type === 'suite') continue;
      // node:test marks a file-level failure when a module fails to load (e.g. syntax/import error).
      const isLoadError = data.details?.error?.failureType === 'testCodeFailure' && data.name?.startsWith('/') && !data.nesting;
      if (event.type === 'test:fail' && isLoadError) {
        errors.push(`${data.name}: ${data.details.error.message ?? data.details.error}`);
        continue;
      }
      const status = data.skip || data.todo ? 'skipped' : event.type === 'test:pass' ? 'expected' : 'unexpected';
      specs.push({ title: data.name, tests: [{ status }] });
    }
  }
  const out = process.env.UNIT_REPORT_PATH || '/results/report-unit.json';
  writeFileSync(out, JSON.stringify({ specs, errors }, null, 2));
}
