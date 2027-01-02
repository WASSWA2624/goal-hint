import assert from 'node:assert/strict';
import test from 'node:test';
import { createTipsterSlipFeedHandler, createTipsterSlipReadHandler } from '../src/server/tipsters/tipster-http.ts';

test('Tipster feed and direct details follow full access instead of sign-in', async () => {
  let tier = 'free', feedRequest, detailRequest;
  const member = { accountId: 'member', blocked: false, administrator: false, phone: '256772177910' };
  const services = async () => ({
    tipsters: {
      publicFeed: async input => { feedRequest = input; return { slips: [], statistics: {}, nextCursor: null }; },
      readSlip: async (...input) => { detailRequest = input; return { locked: !input[2], selections: null }; },
    },
    sessions: { verify: async () => member },
    config: { production: false },
  });
  const access = async () => ({ tier, signedIn: true, mode: 'on' });
  const request = () => new Request('https://goalhint.test/api/tipster-slips', {
    headers: { cookie: 'goal-hint-member=verified-session' },
  });
  const feed = createTipsterSlipFeedHandler(services, access);
  const detail = createTipsterSlipReadHandler(services, access);

  await feed(request());
  assert.equal(feedRequest.signedIn, true);
  assert.equal(feedRequest.fullAccess, false);
  const locked = await (await detail(request(), 'TS1234567890ABCDEF')).json();
  assert.equal(detailRequest[1], 'member');
  assert.equal(detailRequest[2], false);
  assert.equal(locked.locked, true);

  tier = 'full';
  await feed(request());
  assert.equal(feedRequest.fullAccess, true);
  const unlocked = await (await detail(request(), 'TS1234567890ABCDEF')).json();
  assert.equal(detailRequest[2], true);
  assert.equal(unlocked.locked, false);
});
