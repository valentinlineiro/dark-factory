// The server, faked at the boundary the page talks to: fetch.
import type { Row, Sheet } from '../../../src/application/sheet-types';

export const row = (over: Partial<Row> = {}): Row => ({
  id: 'r1', project: 'piano-coach', goal: 'Keys move with the sound', need: 'ship', busy: false,
  since: '2026-12-01T10:00:00Z', progress: null, aside: false, ...over,
});

export const sheet = (over: Partial<Sheet> = {}): Sheet => ({
  ...row(), version: 'v1', phase: 'escalated', stopKind: 'protected', question: 'Ship this?', confidence: null,
  threshold: 80, commit: 'abc12345', pushed: null, branch: 'main', done: 'it works', sketch: 'a sketch',
  rehearsal: null, diff: null, criteria: [{ id: 1, kind: 'test', text: 'keys light', status: 'pass', evidence: 'passed' }],
  attack: { notes: 'one attack failed', protected: ['src/app.ts'], confidence: null }, shots: [], output: null, failed: null, stoppable: false, trying: null, log: null,
  ...over,
});

export interface Server {
  rows: Row[]; sheets: Record<string, Sheet>; posted: { url: string; body: any }[];
  quota?: unknown; machine?: unknown; down?: boolean; status?: number; reply?: { status: number; body: unknown }; hold?: Promise<void>;
}

export function serve(sheets: Sheet[]): Server {
  const server: Server = { rows: sheets, sheets: Object.fromEntries(sheets.map((s) => [s.id, s])), posted: [] };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (server.down) throw new TypeError('network');
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (server.status) return answer(server.status, {});
    if (init?.method === 'POST') {
      server.posted.push({ url, body: JSON.parse(init.body as string) });
      await server.hold;
      return server.reply ? answer(server.reply.status, server.reply.body) : answer(202, { started: true });
    }
    if (url === '/api/projects') return answer(200, ['meridian', 'piano-coach']);
    if (url === '/api/runs') return answer(200, server.rows);
    if (url === '/api/quota') return answer(200, server.quota ?? { reserve: 20, tools: [] });
    if (url === '/api/machine') return server.machine ? answer(200, server.machine) : answer(404, {});
    if (url === '/api/record') return answer(200, { star: { approved: 17, clean: 2, wrong: 1, awaitingVerdict: 3, unjudged: 4 }, bands: [{ band: '80-89', yes: 2, no: 0, rolledBack: 1, unknown: 3 }],
      runs: [{ id: 'r1', project: 'piano-coach', phase: 'shipped', touches: 4, afterApproval: null, activeMin: 31 }] });
    if (url.includes('/shots/')) return new Response(new Blob(['png']), { status: 200 });
    return answer(200, server.sheets[url.split('/').at(-1)!]);
  });
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:shot', revokeObjectURL: () => {} }));
  return server;
}
