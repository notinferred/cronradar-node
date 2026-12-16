/**
 * CronRadar Node.js SDK Tests
 */

const assert = require('node:assert/strict');
const { afterEach, beforeEach, describe, it } = require('node:test');
const nock = require('nock').default;
const cronradar = require('../src/index');

describe('CronRadar Node.js SDK', () => {
  const originalEnv = process.env.CRONRADAR_API_KEY;
  let originalConsoleError;

  beforeEach(() => {
    originalConsoleError = console.error;
    console.error = () => {};
    // Set up test API key
    process.env.CRONRADAR_API_KEY = 'test-api-key-123';
    // Clean up any pending nock mocks
    nock.cleanAll();
    nock.disableNetConnect();
  });

  afterEach(() => {
    console.error = originalConsoleError;
    // Restore original environment
    if (originalEnv === undefined) delete process.env.CRONRADAR_API_KEY;
    else process.env.CRONRADAR_API_KEY = originalEnv;
    nock.cleanAll();
    nock.enableNetConnect();
  });

  describe('monitor()', () => {
    it('should send GET request to correct URL', async () => {
      const scope = nock('https://cron.life')
        .get('/api/v1/ping/test-job/test-api-key-123')
        .reply(200, 'OK');

      await cronradar.monitor('test-job');

      assert.equal(scope.isDone(), true);
    });

    it('should not throw when API key is missing', async () => {
      delete process.env.CRONRADAR_API_KEY;

      assert.equal(await cronradar.monitor('test-job'), undefined);
    });

    it('should URL encode special characters in monitor key', async () => {
      const scope = nock('https://cron.life')
        .get('/api/v1/ping/test%20job%2Fspecial/test-api-key-123')
        .reply(200, 'OK');

      await cronradar.monitor('test job/special');

      assert.equal(scope.isDone(), true);
    });

    it('should trigger sync on 404 when schedule provided', async () => {
      const pingScope = nock('https://cron.life')
        .get('/api/v1/ping/test-job/test-api-key-123')
        .reply(404);

      const syncScope = nock('https://cron.life')
        .post('/api/v1/sync')
        .reply(200, 'OK');

      const retryScope = nock('https://cron.life')
        .get('/api/v1/ping/test-job/test-api-key-123')
        .reply(200, 'OK');

      await cronradar.monitor('test-job', { schedule: '* * * * *' });

      assert.equal(pingScope.isDone(), true);
      assert.equal(syncScope.isDone(), true);
      assert.equal(retryScope.isDone(), true);
    });

    it('should not trigger sync on 404 without schedule', async () => {
      const pingScope = nock('https://cron.life')
        .get('/api/v1/ping/test-job/test-api-key-123')
        .reply(404);

      await cronradar.monitor('test-job');

      assert.equal(pingScope.isDone(), true);
    });

    it('preserves the requested grace period during self-registration', async () => {
      const scope = nock('https://cron.life')
        .get('/api/v1/ping/test-job/test-api-key-123').reply(404)
        .post('/api/v1/sync', body => body.monitors[0].gracePeriod === 600).reply(200)
        .get('/api/v1/ping/test-job/test-api-key-123').reply(200);

      await cronradar.monitor('test-job', { schedule: '0 * * * *', gracePeriod: 600 });
      assert.equal(scope.isDone(), true);
    });

    it('accepts a 100-character key and skips a 101-character key with a warning', async () => {
      const warnings = [];
      console.error = (message) => warnings.push(message);
      const scope = nock('https://cron.life')
        .get(`/api/v1/ping/${'k'.repeat(100)}/test-api-key-123`)
        .reply(200, 'OK');

      await cronradar.monitor('k'.repeat(100));
      await cronradar.monitor('k'.repeat(101));

      assert.equal(scope.isDone(), true);
      assert.deepEqual(warnings, [
        '[CronRadar] Invalid monitor key: length 101 exceeds maximum of 100 characters.',
      ]);
    });

    it('should handle network errors gracefully', async () => {
      nock('https://cron.life')
        .get('/api/v1/ping/test-job/test-api-key-123')
        .replyWithError('Connection refused');

      assert.equal(await cronradar.monitor('test-job'), undefined);
    });
  });

  describe('startJob()', () => {
    it('should send POST request to start endpoint', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/start')
        .reply(200, 'OK');

      await cronradar.startJob('test-job');

      assert.equal(scope.isDone(), true);
    });

    it('should include schedule query param when provided', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/start')
        .query({ schedule: '*/5 * * * *' })
        .reply(200, 'OK');

      await cronradar.startJob('test-job', { schedule: '*/5 * * * *' });

      assert.equal(scope.isDone(), true);
    });

    it('should not throw when API key is missing', async () => {
      delete process.env.CRONRADAR_API_KEY;

      assert.equal(await cronradar.startJob('test-job'), undefined);
    });

    it('passes the requested grace period when creating a lifecycle monitor', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/start')
        .query({ schedule: '0 * * * *', gracePeriod: '600' }).reply(200);

      await cronradar.startJob('test-job', { schedule: '0 * * * *', gracePeriod: 600 });
      assert.equal(scope.isDone(), true);
    });
  });

  describe('completeJob()', () => {
    it('should send POST request to complete endpoint', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/complete')
        .reply(200, 'OK');

      await cronradar.completeJob('test-job');

      assert.equal(scope.isDone(), true);
    });

    it('should not throw when API key is missing', async () => {
      delete process.env.CRONRADAR_API_KEY;

      assert.equal(await cronradar.completeJob('test-job'), undefined);
    });
  });

  describe('failJob()', () => {
    it('should send POST request to fail endpoint', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/fail')
        .reply(200, 'OK');

      await cronradar.failJob('test-job');

      assert.equal(scope.isDone(), true);
    });

    it('should include message query param when provided', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/fail')
        .query({ message: 'Job failed due to timeout' })
        .reply(200, 'OK');

      await cronradar.failJob('test-job', 'Job failed due to timeout');

      assert.equal(scope.isDone(), true);
    });

    it('should not throw when API key is missing', async () => {
      delete process.env.CRONRADAR_API_KEY;

      assert.equal(await cronradar.failJob('test-job', 'error'), undefined);
    });
  });

  describe('execution metadata', () => {
    it('encodes the same opaque ID and zero-based attempt on manual lifecycle calls', async () => {
      const run = { runId: 'work / 2+3 & 4', attempt: 0 };
      const metadata = { run_id: run.runId, attempt: '0' };
      const api = nock('https://cron.life')
        .post('/api/v1/ping/manual/test-api-key-123/start')
        .query({ ...metadata, schedule: '0 2 * * *' }).reply(200)
        .post('/api/v1/ping/manual/test-api-key-123/fail')
        .query({ ...metadata, message: 'timeout' }).reply(200)
        .post('/api/v1/ping/manual/test-api-key-123/complete')
        .query({ ...metadata, attempt: '1' }).reply(200);
      await cronradar.startJob('manual', { schedule: '0 2 * * *', ...run });
      await cronradar.failJob('manual', 'timeout', run);
      await cronradar.completeJob('manual', { ...run, attempt: 1 });
      api.done();
    });

    it('keeps reporting when optional metadata is invalid', async () => {
      const path = '/api/v1/ping/manual/test-api-key-123/complete';
      const api = nock('https://cron.life')
        .post(path).times(4).reply(200)
        .post(path).query({ run_id: 'valid' }).times(3).reply(200);
      for (const runId of [123, '  ', 'x'.repeat(129), undefined]) {
        await cronradar.completeJob('manual', { runId, attempt: 0 });
      }
      for (const attempt of [-1, 0.5, 2147483648]) {
        await cronradar.completeJob('manual', { runId: 'valid', attempt });
      }
      api.done();
    });
  });

  describe('wrap()', () => {
    it('still executes and reports if generating a run ID fails', async t => {
      t.mock.method(require('crypto'), 'randomBytes', () => { throw new Error('unavailable'); });
      const api = nock('https://cron.life')
        .post('/api/v1/ping/manual/test-api-key-123/start').reply(200)
        .post('/api/v1/ping/manual/test-api-key-123/complete').reply(200);
      assert.equal(await cronradar.wrap('manual', () => 17)(), 17);
      api.done();
    });

    it('pairs nested invocations with their own terminal reports', async () => {
      const events = [];
      const api = nock('https://cron.life')
        .post(/\/api\/v1\/ping\/overlap\//).query(true).times(4)
        .reply(200, request => {
          const url = new URL(request.url);
          events.push([url.pathname.split('/').pop(), url.searchParams.get('run_id')]);
          return 'OK';
        });
      const error = new Error('inner job failed');
      const options = Object.freeze({ schedule: '0 2 * * *' });
      const work = cronradar.wrap('overlap', async outer => {
        if (!outer) throw error;
        await assert.rejects(work(false), reason => reason === error);
        return 42;
      }, options);
      assert.equal(await work(true), 42);
      api.done();
      const outer = events[0][1], inner = events[1][1];
      assert.match(outer, /^[a-f0-9]{32}$/);
      assert.match(inner, /^[a-f0-9]{32}$/);
      assert.notEqual(outer, inner);
      assert.deepEqual(events, [['start', outer], ['start', inner], ['fail', inner], ['complete', outer]]);
    });

    it('should call startJob and completeJob on success', async () => {
      const startScope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/start')
        .query({ run_id: /^[a-f0-9]{32}$/ })
        .reply(200, 'OK');

      const completeScope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/complete')
        .query({ run_id: /^[a-f0-9]{32}$/ })
        .reply(200, 'OK');

      const wrappedFn = cronradar.wrap('test-job', async () => {
        return 'result';
      });

      const result = await wrappedFn();

      assert.equal(result, 'result');
      assert.equal(startScope.isDone(), true);
      assert.equal(completeScope.isDone(), true);
    });

    it('should call startJob and failJob on error', async () => {
      const startScope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/start')
        .query({ run_id: /^[a-f0-9]{32}$/ })
        .reply(200, 'OK');

      const failScope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/fail')
        .query({ message: 'Test error', run_id: /^[a-f0-9]{32}$/ })
        .reply(200, 'OK');

      const wrappedFn = cronradar.wrap('test-job', async () => {
        throw new Error('Test error');
      });

      await assert.rejects(wrappedFn(), /Test error/);
      assert.equal(startScope.isDone(), true);
      assert.equal(failScope.isDone(), true);
    });

    it('should pass arguments to wrapped function', async () => {
      nock('https://cron.life').post(/.*/).reply(200).persist();

      const wrappedFn = cronradar.wrap('test-job', async (a, b) => {
        return a + b;
      });

      const result = await wrappedFn(1, 2);

      assert.equal(result, 3);
    });

    it('preserves the receiver and exact result while monitoring is unavailable', async () => {
      nock('https://cron.life').post(/.*/).replyWithError('Unavailable').persist();
      const expected = { completed: true };
      const job = {
        expected,
        run: cronradar.wrap('test-job', function(value) {
          assert.equal(value, 7);
          return this.expected;
        })
      };

      assert.equal(await job.run(7), expected);
    });

    for (const error of [null, undefined, 'job rejected', 0, new Error('original error'),
      Object.defineProperty({}, 'message', { get() { throw new Error('getter failed'); } })]) {
      it(`preserves a thrown ${error === null ? 'null' : typeof error} value`, async () => {
        const scope = nock('https://cron.life').post(/.*/).replyWithError('Unavailable').persist();
        const wrapped = cronradar.wrap('test-job', () => { throw error; });
        let rejected = false;
        await wrapped().then(() => assert.fail('Expected the job failure'), actual => {
          rejected = true;
          assert.equal(actual, error);
        });
        assert.equal(rejected, true);
        assert.equal(scope.isDone(), true);
      });
    }

    it('does not let a monitoring diagnostic failure replace a successful job result', async () => {
      console.error = () => { throw new Error('stderr unavailable'); };
      const wrapped = cronradar.wrap('', () => 42);
      assert.equal(await wrapped(), 42);
    });
  });

  describe('syncMonitor()', () => {
    it('should send POST request to /api/v1/sync', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/sync', (body) => {
          return body.source && body.monitors && body.monitors.length === 1;
        })
        .reply(200, 'OK');

      await cronradar.syncMonitor('test-job', '* * * * *');

      assert.equal(scope.isDone(), true);
    });

    it('should include Basic auth header', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/sync')
        .matchHeader('Authorization', (val) => val.startsWith('Basic '))
        .reply(200, 'OK');

      await cronradar.syncMonitor('test-job', '* * * * *');

      assert.equal(scope.isDone(), true);
    });

    it('should send correct payload structure', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/sync', (body) => {
          return body.monitors[0].key === 'test-job' &&
                 body.monitors[0].schedule === '*/5 * * * *' &&
                 body.monitors[0].gracePeriod === 60;
        })
        .reply(200, 'OK');

      await cronradar.syncMonitor('test-job', '*/5 * * * *');

      assert.equal(scope.isDone(), true);
    });

    it('should generate readable name from kebab-case key', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/sync', (body) => {
          return body.monitors[0].name === 'Check Overdue Pings';
        })
        .reply(200, 'OK');

      await cronradar.syncMonitor('check-overdue-pings', '* * * * *');

      assert.equal(scope.isDone(), true);
    });

    it('uses the configured grace period for a single monitor', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/sync', body => body.monitors[0].gracePeriod === 600).reply(200);
      await cronradar.syncMonitor('test-job', '0 * * * *', { gracePeriod: 600 });
      assert.equal(scope.isDone(), true);
    });

    it('should not throw when API key is missing', async () => {
      delete process.env.CRONRADAR_API_KEY;

      assert.equal(await cronradar.syncMonitor('test-job', '* * * * *'), undefined);
    });
  });

  describe('grace period validation', () => {
    for (const gracePeriod of [59, -1, 60.5, NaN, Infinity, '600', 2147483648]) {
      it(`skips invalid grace ${String(gracePeriod)} without sending a partial registry`, async () => {
        const scope = nock('https://cron.life').post('/api/v1/sync').reply(200);
        assert.equal(await cronradar.syncMonitor('test-job', '0 * * * *', { gracePeriod }), undefined);
        assert.equal(await cronradar.syncMonitors([
          { key: 'valid-job', schedule: '0 * * * *', gracePeriod: 600 },
          { key: 'invalid-job', schedule: '0 * * * *', gracePeriod },
        ]), undefined);
        assert.equal(scope.isDone(), false);
      });
    }

    it('preserves individual grace periods in the complete registry', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/sync', body => body.mode === 'reconcile' &&
          body.monitors[0].gracePeriod === 600 && body.monitors[1].gracePeriod === 60)
        .reply(200);
      await cronradar.syncMonitors([
        { key: 'custom-job', schedule: '0 * * * *', gracePeriod: 600 },
        { key: 'default-job', schedule: '0 * * * *' },
      ]);
      assert.equal(scope.isDone(), true);
    });
  });

  describe('dayMatching', () => {
    it('forwards dayMatching in the reconcile payload and omits it when unset', async () => {
      let sent;
      const scope = nock('https://cron.life')
        .post('/api/v1/sync', body => { sent = body.monitors; return true; })
        .reply(200);
      await cronradar.syncMonitors([
        { key: 'both-job', schedule: '0 2 1 * 1', dayMatching: 'both' },
        { key: 'either-job', schedule: '0 2 1 * 1', dayMatching: 'either' },
        { key: 'unset-job', schedule: '0 2 1 * 1' },
        { key: 'invalid-job', schedule: '0 2 1 * 1', dayMatching: 'sometimes' },
      ]);
      assert.equal(scope.isDone(), true);
      assert.equal(sent[0].dayMatching, 'both');
      assert.equal(sent[1].dayMatching, 'either');
      assert.equal('dayMatching' in sent[2], false);
      assert.equal('dayMatching' in sent[3], false);
    });

    it('forwards dayMatching in syncMonitor', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/sync', body => body.monitors[0].dayMatching === 'both')
        .reply(200);
      await cronradar.syncMonitor('test-job', '0 2 1 * 1', { dayMatching: 'both' });
      assert.equal(scope.isDone(), true);
    });

    it('adds the dayMatching query to a start ping that carries a schedule', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/start')
        .query(query => query.schedule === '0 2 1 * 1' && query.dayMatching === 'both')
        .reply(200);
      await cronradar.startJob('test-job', { schedule: '0 2 1 * 1', dayMatching: 'both' });
      assert.equal(scope.isDone(), true);
    });

    it('sends dayMatching through wrap()', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/start')
        .query(query => query.dayMatching === 'either')
        .reply(200);
      nock('https://cron.life').post('/api/v1/ping/test-job/test-api-key-123/complete').query(true).reply(200);
      await cronradar.wrap('test-job', async () => {}, { schedule: '0 2 1 * 1', dayMatching: 'either' })();
      assert.equal(scope.isDone(), true);
    });

    it('omits dayMatching from a ping without it, without a schedule, or with an unknown value', async () => {
      const scope = nock('https://cron.life')
        .post('/api/v1/ping/test-job/test-api-key-123/start')
        .query(query => !Object.hasOwn(query, 'dayMatching'))
        .times(3)
        .reply(200);
      await cronradar.startJob('test-job', { schedule: '0 2 1 * 1' });
      await cronradar.startJob('test-job', { dayMatching: 'both' });
      await cronradar.startJob('test-job', { schedule: '0 2 1 * 1', dayMatching: 'sometimes' });
      assert.equal(scope.isDone(), true);
    });

    it('registers a missing monitor with dayMatching on the self-healing sync', async () => {
      nock('https://cron.life').get('/api/v1/ping/test-job/test-api-key-123').reply(404);
      const sync = nock('https://cron.life')
        .post('/api/v1/sync', body => body.monitors[0].dayMatching === 'both')
        .reply(200);
      nock('https://cron.life').get('/api/v1/ping/test-job/test-api-key-123').reply(200);
      await cronradar.monitor('test-job', { schedule: '0 2 1 * 1', dayMatching: 'both' });
      assert.equal(sync.isDone(), true);
    });
  });
});
