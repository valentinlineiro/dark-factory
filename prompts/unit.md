This project is a library or worker tested with Node's built-in test runner (`node:test`), not a web app. Where this differs from the above, this wins.

- Tests are `tests/*.test.ts` importing `{ test } from 'node:test'` and `assert from 'node:assert/strict'`. Never import `@playwright/test`: there is no browser and no HTTP server.
- Import the repository's modules directly from `/src/...` (for example `/src/src/main/...`). Use explicit `.ts` extensions when importing TypeScript files under Node 24.
- They run once (`unit`), not per screen size. There are no screenshots and no `judged` criteria: every criterion is kind "test".
- Write each test title as one plain quoted string in `test('exact title', async () => { ... })`.
- Test real module behaviour with faithful fakes only at external boundaries (KV, network, clock). A builder must not be able to pass by special-casing your test inputs, so vary inputs and assert the full return value or observable state.
