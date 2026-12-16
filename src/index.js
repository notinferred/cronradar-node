/**
 * CronRadar Node.js SDK
 *
 * Dead-simple cron job monitoring with auto-registration support.
 * Primary function: monitor() for execution confirmation. Advanced: sync() for pre-registration.
 */

const https = require('https');
const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');
const {
  BASE_URL,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_GRACE_PERIOD_SECONDS,
  API_KEY_ENV_VAR,
  isValidMonitorKey,
} = require('./constants');

const SDK_VERSION = require('../package.json').version;

/**
 * Monitor a job execution by recording it in CronRadar.
 * Optionally provide schedule for self-healing (auto-registration on 404).
 *
 * @param {string} monitorKey - The monitor key identifying your job
 * @param {Object} [options] - Optional configuration
 * @param {string} [options.schedule] - Cron expression for auto-registration if monitor doesn't exist
 * @param {number} [options.gracePeriod] - Grace period in seconds for auto-registration
 * @param {'either'|'both'} [options.dayMatching] - How a schedule restricting both day-of-month and day-of-week is evaluated; sent with auto-registration only
 * @returns {Promise<void>}
 */
async function monitor(monitorKey, options = {}) {
  try {
    if (!isValidMonitorKey(monitorKey)) return;
    const gracePeriod = resolveGracePeriod(options.gracePeriod);

    const apiKey = process.env[API_KEY_ENV_VAR] || '';
    if (!apiKey) {
      console.error(`[CronRadar] Warning: CRONRADAR_API_KEY environment variable not set. Monitor '${monitorKey}' will not be tracked.`);
      return;
    }

    // Try to ping
    const statusCode = await sendPingInternal(monitorKey, apiKey);

    // Self-healing: if monitor doesn't exist and schedule provided, create it
    if (statusCode === 404 && options.schedule) {
      console.error(`[CronRadar] Monitor '${monitorKey}' not found. Auto-registering with schedule '${options.schedule}'...`);

      const source = detectSource();
      await syncMonitor(monitorKey, options.schedule, { source, gracePeriod, dayMatching: options.dayMatching });

      // Retry ping
      await sendPingInternal(monitorKey, apiKey);
    }
  } catch (error) {
    // Never throw - protect user's job execution
    console.error(`[CronRadar] Error during ping: ${error.message}`);
  }
}

/**
 * Signal that a job has started executing.
 * Used for lifecycle tracking to detect hung jobs and measure execution duration.
 *
 * @param {string} monitorKey - The monitor key identifying your job
 * @param {Object} [options] - Optional configuration
 * @param {string} [options.schedule] - Cron expression for auto-registration
 * @param {'either'|'both'} [options.dayMatching] - How a schedule restricting both day-of-month and day-of-week is evaluated; sent only with schedule
 * @param {string} [options.runId] - Shared by the start and terminal report
 * @param {number} [options.attempt] - Zero-based retry attempt for this run
 * @returns {Promise<void>}
 */
async function startJob(monitorKey, options = {}) {
  try {
    if (!isValidMonitorKey(monitorKey)) return;

    const apiKey = process.env[API_KEY_ENV_VAR] || '';
    if (!apiKey) return;

    await sendLifecyclePing(monitorKey, 'start', apiKey, options);
  } catch (error) {
    console.error(`[CronRadar] Error during startJob: ${error.message}`);
  }
}

/**
 * Signal that a job has completed successfully.
 * Used for lifecycle tracking to record completion time and calculate duration.
 *
 * @param {string} monitorKey - The monitor key identifying your job
 * @param {{runId?: string, attempt?: number}} [options] - Same run metadata as the start
 * @returns {Promise<void>}
 */
async function completeJob(monitorKey, options = {}) {
  try {
    if (!isValidMonitorKey(monitorKey)) return;

    const apiKey = process.env[API_KEY_ENV_VAR] || '';
    if (!apiKey) return;

    const { runId, attempt } = options;
    await sendLifecyclePing(monitorKey, 'complete', apiKey, { runId, attempt });
  } catch (error) {
    console.error(`[CronRadar] Error during completeJob: ${error.message}`);
  }
}

/**
 * Signal that a job has failed.
 * Triggers immediate alerts without waiting for grace period.
 *
 * @param {string} monitorKey - The monitor key identifying your job
 * @param {string} [message] - Optional failure message for debugging
 * @param {{runId?: string, attempt?: number}} [options] - Same run metadata as the start
 * @returns {Promise<void>}
 */
async function failJob(monitorKey, message = null, options = {}) {
  try {
    if (!isValidMonitorKey(monitorKey)) return;

    const apiKey = process.env[API_KEY_ENV_VAR] || '';
    if (!apiKey) return;

    const { runId, attempt } = options;
    await sendLifecyclePing(monitorKey, 'fail', apiKey, { message, runId, attempt });
  } catch (error) {
    console.error(`[CronRadar] Error during failJob: ${error.message}`);
  }
}

/**
 * Wrap an async function with automatic lifecycle monitoring.
 * Handles start/complete/fail signals automatically.
 *
 * Example:
 *   const backupJob = cronradar.wrap('backup-job', async () => {
 *     await runBackup();
 *   });
 *   await backupJob();
 *
 * @param {string} monitorKey - The monitor key identifying your job
 * @param {Function} func - The async function to wrap
 * @param {Object} [options] - Optional configuration
 * @param {string} [options.schedule] - Cron expression for auto-registration
 * @param {'either'|'both'} [options.dayMatching] - Day-matching rule sent with the schedule (see startJob)
 * @returns {Function} Wrapped function
 */
function wrap(monitorKey, func, options = {}) {
  return async function(...args) {
    // Each invocation owns its ID, even when the same function is still running.
    const run = { runId: undefined };
    try { run.runId = crypto.randomBytes(16).toString('hex'); } catch (_) {}
    try { await startJob(monitorKey, { ...options, ...run }); } catch (_) {}
    let result;
    try {
      result = await func.apply(this, args);
    } catch (error) {
      try { await failJob(monitorKey, failureMessage(error), run); } catch (_) {}
      throw error; // Re-raise to preserve original behavior
    }
    try { await completeJob(monitorKey, run); } catch (_) {}
    return result;
  };
}

function failureMessage(error) {
  try {
    if (typeof error === 'string') return error;
    if (error && typeof error.message === 'string') return error.message;
  } catch (_) {
    // A job may throw any value, including an object with a throwing getter.
  }
  return 'Job failed';
}

function resolveGracePeriod(value) {
  if (value == null) return DEFAULT_GRACE_PERIOD_SECONDS;
  if (!Number.isInteger(value) || value < 60 || value > 2147483647) {
    throw new RangeError('gracePeriod must be a whole number of seconds between 60 and 2147483647.');
  }
  return value;
}

/**
 * Pre-register a monitor with CronRadar, setting up expectations for when it should run.
 * Used internally by extensions to sync discovered jobs. Advanced usage only.
 *
 * @param {string} monitorKey - The unique identifier for this monitor
 * @param {string} schedule - Cron expression defining when the job runs
 * @param {Object} [options] - Optional configuration
 * @param {string} [options.source] - Source framework (e.g., "bull", "agenda"). Auto-detected if null.
 * @param {string} [options.name] - Human-readable name. Generated from key if null.
 * @param {number} [options.gracePeriod=60] - Grace period in seconds before alerting
 * @param {'either'|'both'} [options.dayMatching] - How a schedule restricting both day-of-month and day-of-week is evaluated
 * @returns {Promise<void>}
 */
async function syncMonitor(monitorKey, schedule, options = {}) {
  try {
    if (!isValidMonitorKey(monitorKey)) return;

    const apiKey = process.env[API_KEY_ENV_VAR] || '';
    if (!apiKey) {
      console.error(`[CronRadar] Warning: CRONRADAR_API_KEY environment variable not set. Monitor '${monitorKey}' will not be synced.`);
      return;
    }

    const source = options.source || detectSource();
    const name = options.name || generateReadableName(monitorKey);

    const syncRequest = {
      source,
      monitors: [{
        key: monitorKey,
        name,
        schedule,
        gracePeriod: resolveGracePeriod(options.gracePeriod),
        ...dayMatchingField(options.dayMatching)
      }]
    };

    const url = new URL('/api/v1/sync', BASE_URL);

    const response = await makeRequest(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Basic ' + Buffer.from(`${apiKey}:`).toString('base64')
      },
      body: JSON.stringify(syncRequest),
      timeout: DEFAULT_TIMEOUT_MS
    });

    if (response.statusCode >= 200 && response.statusCode < 300) {
      console.error(`[CronRadar] Monitor '${monitorKey}' synced successfully.`);
    } else {
      console.error(`[CronRadar] Failed to sync monitor '${monitorKey}': HTTP ${response.statusCode}`);
    }
  } catch (error) {
    console.error(`[CronRadar] Error syncing monitor '${monitorKey}': ${error.message}`);
    // Never throw - protect user's job execution
  }
}

/**
 * Day-matching rule as a payload fragment: nothing when unset or not 'either'/'both'.
 * @private
 */
function dayMatchingField(dayMatching) {
  if (dayMatching == null) return {};
  if (dayMatching === 'either' || dayMatching === 'both') return { dayMatching };
  console.error(`[CronRadar] Ignoring unknown dayMatching '${dayMatching}': expected 'either' or 'both'.`);
  return {};
}

/**
 * Reconcile the complete set of monitors for a source in a single request.
 * Extensions call this on startup and periodically to declare every discovered job
 * (the authoritative set), so dead-man coverage exists before a job ever runs.
 *
 * @param {Array<{key: string, schedule: string, name?: string, gracePeriod?: number, dayMatching?: 'either'|'both'}>} monitors
 * @param {Object} [options]
 * @param {string} [options.source] - Source framework. Auto-detected if omitted.
 * @param {string} [options.version] - Extension version reported to the server.
 * @returns {Promise<void>}
 */
async function syncMonitors(monitors, options = {}) {
  try {
    const payloadMonitors = (monitors || [])
      .filter(m => m && m.key && m.schedule && isValidMonitorKey(m.key))
      .map(m => ({
        key: m.key,
        name: m.name || generateReadableName(m.key),
        schedule: m.schedule,
        gracePeriod: resolveGracePeriod(m.gracePeriod),
        ...dayMatchingField(m.dayMatching)
      }));

    const apiKey = process.env[API_KEY_ENV_VAR] || '';
    if (!apiKey) {
      console.error(`[CronRadar] Warning: CRONRADAR_API_KEY environment variable not set. ${payloadMonitors.length} monitor(s) will not be synced.`);
      return;
    }

    const source = options.source || detectSource();

    const syncRequest = {
      source,
      version: options.version || SDK_VERSION,
      mode: 'reconcile',
      monitors: payloadMonitors
    };

    const url = new URL('/api/v1/sync', BASE_URL);

    const response = await makeRequest(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Basic ' + Buffer.from(`${apiKey}:`).toString('base64')
      },
      body: JSON.stringify(syncRequest),
      timeout: DEFAULT_TIMEOUT_MS
    });

    if (response.statusCode >= 200 && response.statusCode < 300) {
      console.error(`[CronRadar] Reconciled ${payloadMonitors.length} monitor(s) for source '${source}'.`);
    } else {
      console.error(`[CronRadar] Failed to reconcile monitors for source '${source}': HTTP ${response.statusCode}`);
    }
  } catch (error) {
    console.error(`[CronRadar] Error reconciling monitors: ${error.message}`);
    // Never throw - protect user's application
  }
}

/**
 * Send ping internally and return status code
 * @private
 */
async function sendPingInternal(monitorKey, apiKey) {
  try {
    // URL-based auth: /api/v1/ping/{monitorKey}/{apiKey}
    const url = new URL(`/api/v1/ping/${encodeURIComponent(monitorKey)}/${encodeURIComponent(apiKey)}`, BASE_URL);

    const response = await makeRequest(url, {
      method: 'GET',
      timeout: DEFAULT_TIMEOUT_MS
    });

    return response.statusCode;
  } catch (error) {
    return null;
  }
}

/**
 * Send lifecycle ping (start/complete/fail) internally
 * @private
 */
async function sendLifecyclePing(monitorKey, endpoint, apiKey, options = {}) {
  try {
    // URL-based auth: /api/v1/ping/{monitorKey}/{apiKey}/{endpoint}
    const url = new URL(`/api/v1/ping/${encodeURIComponent(monitorKey)}/${encodeURIComponent(apiKey)}/${endpoint}`, BASE_URL);

    // Add query parameters
    const params = new URLSearchParams();
    if (options.schedule) {
      params.append('schedule', options.schedule);
    }
    if (options.schedule && options.dayMatching != null) {
      const { dayMatching } = dayMatchingField(options.dayMatching);
      if (dayMatching) params.append('dayMatching', dayMatching);
    }
    if (options.gracePeriod != null) {
      params.append('gracePeriod', resolveGracePeriod(options.gracePeriod).toString());
    }
    if (options.message) {
      params.append('message', options.message);
    }
    const runId = typeof options.runId === 'string' && options.runId.trim();
    if (runId && runId.length <= 128) {
      params.append('run_id', runId);
      if (Number.isInteger(options.attempt) && options.attempt >= 0 && options.attempt <= 2147483647) {
        params.append('attempt', String(options.attempt));
      }
    }

    if (params.toString()) {
      url.search = params.toString();
    }

    await makeRequest(url, {
      method: 'POST',
      timeout: DEFAULT_TIMEOUT_MS
    });
  } catch (error) {
    // Silently fail to protect job execution
  }
}

/**
 * Make HTTP/HTTPS request
 * @private
 */
function makeRequest(url, options = {}) {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === 'https:';
    const client = isHttps ? https : http;

    const requestOptions = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: options.method || 'GET',
      headers: options.headers || {},
      timeout: options.timeout || DEFAULT_TIMEOUT_MS
    };

    const req = client.request(requestOptions, (res) => {
      let data = '';

      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: data
        });
      });
    });

    req.on('error', (error) => {
      reject(error);
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timeout'));
    });

    if (options.body) {
      req.write(options.body);
    }

    req.end();
  });
}

/**
 * Detect the calling source/framework based on loaded modules and stack trace
 * @private
 */
function detectSource() {
  try {
    // Check for popular Node.js job frameworks
    if (require.cache[require.resolve.paths('bull')?.[0]]) {
      return 'bull';
    }
    if (require.cache[require.resolve.paths('agenda')?.[0]]) {
      return 'agenda';
    }
    if (require.cache[require.resolve.paths('node-cron')?.[0]]) {
      return 'node-cron';
    }
    if (require.cache[require.resolve.paths('bree')?.[0]]) {
      return 'bree';
    }

    // Check for web frameworks
    if (require.cache[require.resolve.paths('express')?.[0]]) {
      return 'express';
    }
    if (require.cache[require.resolve.paths('fastify')?.[0]]) {
      return 'fastify';
    }
    if (require.cache[require.resolve.paths('nest')?.[0]]) {
      return 'nestjs';
    }
  } catch (error) {
    // Ignore detection errors
  }

  return 'manual';
}

/**
 * Generate a human-readable name from a monitor key.
 * Converts kebab-case or snake_case to Title Case.
 * @private
 */
function generateReadableName(monitorKey) {
  if (!monitorKey) {
    return monitorKey;
  }

  // Handle kebab-case: "check-overdue-pings" -> "Check Overdue Pings"
  if (monitorKey.includes('-')) {
    return monitorKey
      .split('-')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' ');
  }

  // Handle snake_case: "check_overdue_pings" -> "Check Overdue Pings"
  if (monitorKey.includes('_')) {
    return monitorKey
      .split('_')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' ');
  }

  // Handle camelCase or PascalCase: "checkOverduePings" -> "Check Overdue Pings"
  if (/[a-z][A-Z]/.test(monitorKey)) {
    return monitorKey
      .replace(/([A-Z])/g, ' $1')
      .replace(/^./, str => str.toUpperCase())
      .trim();
  }

  // Default: just capitalize first letter
  return monitorKey.charAt(0).toUpperCase() + monitorKey.slice(1);
}

module.exports = {
  monitor,
  startJob,
  completeJob,
  failJob,
  wrap,
  syncMonitor,
  syncMonitors
};
