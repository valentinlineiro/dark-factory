This project is an API, not a web app. Where this differs from the above, this wins.

- Tests are Playwright tests that use only the `request` fixture against the served app's relative URLs
  (`test('...', async ({ request }) => { const r = await request.get('/path'); ... })`). Never use `page`: there is no browser.
- They run once, not per screen size. There are no screenshots and no `judged` criteria: every criterion is kind "test".
- done.md's contract is the HTTP surface: methods, paths, status codes, request and response bodies, headers.
- Test what a caller sees on the wire. A builder must not be able to pass by special-casing the test's inputs, so
  vary inputs, check error statuses and bodies, and check that state persists across calls where the goal says so.
