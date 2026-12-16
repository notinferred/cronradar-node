/**
 * CronRadar Node.js SDK TypeScript Definitions
 */

/** How a schedule that restricts both day-of-month and day-of-week is evaluated. */
export type DayMatching = 'either' | 'both';

export interface RunOptions {
  /** Opaque ID shared by the start and terminal report of one execution, up to 128 characters. */
  runId?: string;
  /** Zero-based retry attempt. Sent only with a valid runId. */
  attempt?: number;
}

export interface MonitorOptions {
  /**
   * Cron expression for auto-registration if monitor doesn't exist
   */
  schedule?: string;

  /**
   * Grace period in seconds for auto-registration
   */
  gracePeriod?: number;

  /**
   * Day-matching rule sent with `schedule`. Omit to let the server derive it from the source.
   */
  dayMatching?: DayMatching;
}

export interface SyncOptions {
  /**
   * Source framework (e.g., "bull", "agenda"). Auto-detected if not provided.
   */
  source?: string;

  /**
   * Human-readable name. Generated from key if not provided.
   */
  name?: string;

  /**
   * Grace period in seconds before alerting (default: 60)
   */
  gracePeriod?: number;

  /**
   * Day-matching rule. Omit to let the server keep an existing monitor's rule or derive one from the source.
   */
  dayMatching?: DayMatching;
}

/**
 * Monitor a job execution by recording it in CronRadar.
 * Optionally provide schedule for self-healing (auto-registration on 404).
 *
 * @param monitorKey - The monitor key identifying your job
 * @param options - Optional configuration
 * @returns Promise that resolves when monitoring is complete
 */
export function monitor(monitorKey: string, options?: MonitorOptions): Promise<void>;

/**
 * Signal that a job has started executing.
 * Used for lifecycle tracking to detect hung jobs and measure execution duration.
 *
 * @param monitorKey - The monitor key identifying your job
 * @param options - Optional configuration (schedule for auto-registration)
 */
export function startJob(monitorKey: string, options?: MonitorOptions & RunOptions): Promise<void>;

/**
 * Signal that a job has completed successfully.
 * Used for lifecycle tracking to record completion time and calculate duration.
 *
 * @param monitorKey - The monitor key identifying your job
 */
export function completeJob(monitorKey: string, options?: RunOptions): Promise<void>;

/**
 * Signal that a job has failed. Triggers immediate alerts without waiting for grace period.
 *
 * @param monitorKey - The monitor key identifying your job
 * @param message - Optional failure message for debugging
 */
export function failJob(monitorKey: string, message?: string | null, options?: RunOptions): Promise<void>;

/**
 * Wrap an async function with automatic lifecycle monitoring.
 * Each invocation automatically links start and completion or failure with a unique run ID.
 *
 * @param monitorKey - The monitor key identifying your job
 * @param func - The async function to wrap
 * @param options - Optional configuration (schedule for auto-registration)
 * @returns Wrapped function with the same call signature
 */
export function wrap<TThis, TArgs extends unknown[], TReturn>(
  monitorKey: string,
  func: (this: TThis, ...args: TArgs) => Promise<TReturn> | TReturn,
  options?: MonitorOptions
): (this: TThis, ...args: TArgs) => Promise<TReturn>;

/**
 * Pre-register a monitor with CronRadar, setting up expectations for when it should run.
 * Used internally by extensions to sync discovered jobs. Advanced usage only.
 *
 * @param monitorKey - The unique identifier for this monitor
 * @param schedule - Cron expression defining when the job runs
 * @param options - Optional configuration
 * @returns Promise that resolves when sync is complete
 */
export function syncMonitor(
  monitorKey: string,
  schedule: string,
  options?: SyncOptions
): Promise<void>;

export interface MonitorDefinition {
  key: string;
  schedule: string;
  name?: string;
  /** Whole seconds, at least 60. Defaults to 60. */
  gracePeriod?: number;
  /** Omit to keep an existing monitor's rule or derive one from the source. */
  dayMatching?: DayMatching;
}

/** Reconcile the complete recurring-job registry for one source. Never throws. */
export function syncMonitors(
  monitors: MonitorDefinition[],
  options?: { source?: string; version?: string }
): Promise<void>;
