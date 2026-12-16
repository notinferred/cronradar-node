import { wrap, syncMonitors, startJob, completeJob, failJob, type RunOptions } from '../src';

const execution: RunOptions = { runId: 'job-123', attempt: 0 };
void startJob('typed-job', { ...execution, schedule: '0 * * * *' });
void completeJob('typed-job', execution);
void failJob('typed-job', 'Test failure', execution);
void completeJob('typed-job');
void failJob('typed-job');

const job = {
  count: 1,
  run: wrap('typed-job', function(this: { count: number }, increment: number) {
    return this.count + increment;
  }),
};

const result: Promise<number> = job.run(2);
const registry: Promise<void> = syncMonitors([
  { key: 'typed-job', schedule: '0 * * * *', gracePeriod: 600, dayMatching: 'both' },
], { source: 'manual', version: '0.1.1' });
void result;
void registry;
