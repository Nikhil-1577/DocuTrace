import type { StorageProvider } from '@docutrace/shared';
import type { ChunkingConfig, EmbeddingProvider, PdfExtractionOptions } from '@docutrace/shared/intelligence';
import type { Db } from 'mongodb';
import type { Logger } from 'pino';
import { claimNextJob } from './services/job.service.js';
import { processClaimedJob, type ProcessJobOutcome } from './services/processor.js';

export interface WorkerOptions {
  db: Db;
  storage: StorageProvider;
  embeddingProvider: EmbeddingProvider | null;
  workerId: string;
  pollIntervalMs: number;
  leaseDurationMs: number;
  heartbeatIntervalMs: number;
  baseRetryDelayMs: number;
  maxRetryDelayMs: number;
  chunkingConfig?: ChunkingConfig;
  extractionOptions?: PdfExtractionOptions;
  log: Logger;
}

export class DocuTraceWorker {
  private readonly options: WorkerOptions;
  private running = false;
  private stopRequested = false;
  private loopPromise: Promise<void> | null = null;
  private sleepTimer: NodeJS.Timeout | null = null;
  private wakeSleep: (() => void) | null = null;

  constructor(options: WorkerOptions) {
    this.options = options;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.stopRequested = false;
    this.options.log.info(
      { pollIntervalMs: this.options.pollIntervalMs, leaseDurationMs: this.options.leaseDurationMs },
      'DocuTrace background worker started',
    );
    this.loopPromise = this.runLoop();
  }

  public async runOnce(): Promise<ProcessJobOutcome | null> {
    const job = await claimNextJob(this.options.db, {
      workerId: this.options.workerId,
      leaseDurationMs: this.options.leaseDurationMs,
    });
    if (!job) {
      return null;
    }

    return processClaimedJob(job, {
      db: this.options.db,
      storage: this.options.storage,
      embeddingProvider: this.options.embeddingProvider,
      workerId: this.options.workerId,
      leaseDurationMs: this.options.leaseDurationMs,
      heartbeatIntervalMs: this.options.heartbeatIntervalMs,
      baseRetryDelayMs: this.options.baseRetryDelayMs,
      maxRetryDelayMs: this.options.maxRetryDelayMs,
      chunkingConfig: this.options.chunkingConfig,
      extractionOptions: this.options.extractionOptions,
      log: this.options.log,
    });
  }

  public async stop(): Promise<void> {
    if (!this.running) return;
    this.stopRequested = true;
    if (this.sleepTimer) {
      clearTimeout(this.sleepTimer);
      this.sleepTimer = null;
    }
    this.wakeSleep?.();
    this.wakeSleep = null;

    await this.loopPromise;
    this.running = false;
    this.loopPromise = null;
    this.options.log.info('DocuTrace background worker stopped cleanly');
  }

  private async runLoop(): Promise<void> {
    while (!this.stopRequested) {
      try {
        const outcome = await this.runOnce();
        if (outcome) {
          continue;
        }
      } catch (err) {
        this.options.log.error({ err }, 'Unexpected error in worker polling iteration');
      }

      if (!this.stopRequested) {
        await this.sleep(this.options.pollIntervalMs);
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.wakeSleep = resolve;
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = null;
        this.wakeSleep = null;
        resolve();
      }, ms);
      this.sleepTimer.unref();
    });
  }
}
