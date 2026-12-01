import { ComponentFixture, TestBed } from '@angular/core/testing';
import { App } from './app';
import { row, serve, sheet } from './testing';

let fixture: ComponentFixture<App>;
const el = () => fixture.nativeElement as HTMLElement;
const settle = async () => { for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r)); fixture.detectChanges(); } };
const open = async () => { fixture = TestBed.createComponent(App); await settle(); };
const buttons = () => [...el().querySelectorAll('button')].map((b) => b.textContent!.trim());
const press = async (label: string, root: ParentNode = el()) => {
  const button = [...root.querySelectorAll('button')].find((b) => b.textContent!.trim() === label);
  expect(button, `button ${label} among ${buttons().join(', ')}`).toBeTruthy();
  button!.click();
  await settle();
};
const type = async (selector: string, value: string) => {
  const field = el().querySelector<HTMLTextAreaElement>(selector)!;
  field.value = value;
  field.dispatchEvent(new Event('input'));
  await settle();
};
const text = () => el().textContent!.replace(/\s+/g, ' ');
const actions = () => [...el().querySelectorAll('.sign button')].map((b) => b.textContent!.trim());

beforeEach(() => { sessionStorage.clear(); location.hash = '#k=key'; });
afterEach(() => { fixture?.destroy(); vi.unstubAllGlobals(); });

describe('the list', () => {
  it('shouldSelectTheOldestWaitingRunWhenThePageOpens', async () => {
    const server = serve([sheet({ id: 'old', goal: 'older goal' }), sheet({ id: 'new', goal: 'newer goal', since: '2026-12-02T00:00:00Z' })]);
    server.rows.unshift(row({ id: 'done', need: null }));
    await open();
    expect(el().querySelector('[aria-current="true"]')!.textContent).toContain('older goal');
    expect(el().querySelector('main')!.textContent).toContain('older goal');
  });

  it('shouldTakeTheKeyFromTheLinkAndRemoveItFromTheAddress', async () => {
    serve([sheet()]);
    await open();
    expect(sessionStorage.getItem('factory-key')).toBe('key');
    expect(location.hash).toBe('');
  });

  it('shouldSayNothingIsWaitingWhenNoRunNeedsYou', async () => {
    serve([]);
    await open();
    expect(text()).toContain('Nothing is waiting for you');
  });

  it('shouldSayTheFactoryIsUnreachableAndKeepTheLastSheetWhenAPollFails', async () => {
    const server = serve([sheet()]);
    await open();
    server.down = true;
    await fixture.componentInstance.refresh();
    await settle();
    expect(text()).toContain('cannot be reached');
    expect(text()).toContain('Keys move with the sound');
    expect(el().querySelector<HTMLButtonElement>('.sign button')!.disabled).toBe(true);
  });

  it('shouldAskForTheLinkAgainWhenTheKeyIsRefused', async () => {
    const server = serve([sheet()]);
    server.status = 401;
    await open();
    expect(text()).toContain('Open the link that factory ui printed');
  });

  it('shouldSayWhenEachRunStartedWaiting', async () => {
    serve([sheet({ since: '2026-12-01T10:05:00Z' })]);
    await open();
    expect(el().querySelector('nav time')!.getAttribute('datetime')).toBe('2026-12-01T10:05:00Z');
  });

  it('shouldListRunsThatCannotBeReadWithTheirReason', async () => {
    const server = serve([sheet()]);
    server.rows.push(row({ id: 'broken', need: null, error: 'state.json is not JSON' }));
    await open();
    expect(text()).toContain('broken');
    expect(text()).toContain('state.json is not JSON');
  });
});

describe('the sheets', () => {
  const cases = [
    ['approval', { need: 'approval', stopKind: null }, ['Approve and build', 'Send back', 'Set aside']],
    ['answer', { need: 'answer', stopKind: 'question' }, ['Answer', 'Set aside']],
    ['ship', { need: 'ship' }, ['Ship', 'Send back', 'Set aside']],
    ['test-fix', { need: 'test-fix', stopKind: 'faulty-test', diff: '-a\n+b' }, ['Use the fix', 'Build again', 'Set aside']],
    ['stopped-ship', { need: 'stopped-ship', stopKind: 'ship', pushed: 'abc' }, ['Try again', 'Roll back', 'Set aside']],
    ['verdict', { need: 'verdict', phase: 'shipped', pushed: 'abc' }, ['It worked', 'It did not', 'Roll back', 'Set aside']],
    ['resume', { need: 'resume', phase: 'building' }, ['Resume', 'Set aside']],
  ] as const;
  for (const [need, over, expected] of cases) {
    it(`shouldOfferExactlyTheseActionsWhenWaitingFor ${need}`, async () => {
      serve([sheet(over)]);
      await open();
      expect(actions()).toEqual([...expected]);
    });
  }

  it('shouldShowMarkupAsTextWhenARunFileHoldsIt', async () => {
    const markup = '<img src=x onerror=alert(1)>';
    serve([sheet({ need: 'approval', done: markup, sketch: markup, goal: markup, rehearsal: markup })]);
    await open();
    expect(el().querySelector('img')).toBeNull();
    expect(text()).toContain(markup);
  });

  it('shouldNotSayAllPassWhenACriterionFailsOrIsUnjudged', async () => {
    serve([sheet({ criteria: [
      { id: 1, kind: 'test', text: 'a', status: 'pass', evidence: null },
      { id: 2, kind: 'test', text: 'b', status: null, evidence: null },
      { id: 3, kind: 'test', text: 'c', status: 'fail', evidence: null }] })]);
    await open();
    expect(text()).not.toContain('All 3');
    expect(text()).toContain('1 of 3 criteria pass');
    expect(text()).toContain('Failing: 3');
    expect(text()).toContain('Not judged: 2');
  });

  it('shouldSayNotCheckedWhenThereAreNoResultsScreenshotsOrAttack', async () => {
    serve([sheet({ criteria: [], shots: [], attack: null })]);
    await open();
    for (const line of ['No criteria results', 'No screenshots', 'Not attacked', 'No confidence score'])
      expect(text()).toContain(line);
  });

  it('shouldFoldALongGoalUntilAsked', async () => {
    serve([sheet({ goal: 'word '.repeat(80) })]);
    await open();
    expect(el().querySelector('.goal')!.classList).toContain('folded');
    await press('Show the whole goal');
    expect(el().querySelector('.goal')!.classList).not.toContain('folded');
  });

  it('shouldShowTheScreenshotsOfThisBuild', async () => {
    serve([sheet({ shots: [{ viewport: 'ipad', name: 'a.png' }] })]);
    await open();
    expect(el().querySelector('img')!.getAttribute('src')).toBe('blob:shot');
    expect(el().querySelector('img')!.getAttribute('alt')).toBe('a.png on ipad');
  });

  it('shouldAskAgainNamingProjectBranchAndCommitWhenShipOrRollBackIsPressed', async () => {
    for (const [over, label] of [[{ need: 'ship' }, 'Ship'], [{ need: 'verdict', phase: 'shipped', pushed: 'dda6887x' }, 'Roll back']] as const) {
      const server = serve([sheet(over)]);
      await open();
      await press(label);
      expect(server.posted).toEqual([]);
      const dialog = el().querySelector('dialog')!;
      for (const word of ['piano-coach', 'main', label === 'Ship' ? 'abc12345' : 'dda6887x']) expect(dialog.textContent).toContain(word);
      await press('Cancel', dialog);
      expect(server.posted).toEqual([]);
      await press(label);
      await press(`Yes, ${label.toLowerCase()}`, el().querySelector('dialog')!);
      expect(server.posted).toEqual([{ url: `/api/runs/r1/${label === 'Ship' ? 'ship' : 'rollback'}`, body: { version: 'v1' } }]);
      fixture.destroy();
    }
  });

  it('shouldSendTheVersionTheTextAndTheRulingsWhenAnUnsureStopIsAnswered', async () => {
    const server = serve([sheet({ need: 'answer', stopKind: 'unsure',
      criteria: [{ id: 2, kind: 'judged', text: 'hands', status: 'unsure', evidence: 'blurry' }] })]);
    await open();
    el().querySelector<HTMLInputElement>('input[type="radio"][value="pass"]')!.click();
    await type('textarea', 'looks fine');
    await press('Answer');
    expect(server.posted).toEqual([{ url: '/api/runs/r1/answer', body: { version: 'v1', text: 'looks fine', rulings: { 2: 'pass' } } }]);
  });

  it('shouldSendMoreRunsAndHoursWhenALimitStopIsAnswered', async () => {
    const server = serve([sheet({ need: 'answer', stopKind: 'limit' })]);
    await open();
    await type('input[name="addRuns"]', '5');
    await type('textarea', 'go on');
    await press('Answer');
    expect(server.posted[0].body).toEqual({ version: 'v1', text: 'go on', addRuns: 5 });
  });

  it('shouldDisableActionsWhileOneIsBeingSent', async () => {
    const server = serve([sheet({ need: 'verdict', phase: 'shipped', pushed: 'abc' })]);
    let release!: () => void;
    server.hold = new Promise((r) => { release = r; });
    await open();
    await press('It worked');
    expect([...el().querySelectorAll<HTMLButtonElement>('.sign button')].every((b) => b.disabled)).toBe(true);
    release();
    await settle();
    expect(server.posted).toHaveLength(1);
  });

  it('shouldShowTheReasonAndKeepTheTypedTextWhenAnActionIsRefused', async () => {
    const server = serve([sheet({ need: 'answer', stopKind: 'question' })]);
    server.reply = { status: 409, body: { reason: 'the run changed since you opened it: look again' } };
    await open();
    await type('textarea', 'my answer');
    await press('Answer');
    expect(el().querySelector('[role="alert"]')!.textContent).toContain('changed since');
    expect(el().querySelector('textarea')!.value).toBe('my answer');
  });

  it('shouldShowTheOutputWhenTheLastActionFailed', async () => {
    serve([sheet({ failed: 'ship', output: 'factory: gh is not signed in' })]);
    await open();
    expect(text()).toContain('The last action (ship) failed');
    expect(text()).toContain('gh is not signed in');
  });
});
