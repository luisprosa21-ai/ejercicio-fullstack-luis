import type { ProgressEvent } from '@reels/core';
import { EventEmitter } from 'node:events';

/** Productor de trabajos (BullMQ en producción). */
export interface JobQueue {
  enqueue(jobId: string): Promise<void>;
}

/** Fuente de eventos de progreso por job (QueueEvents de BullMQ en producción). */
export interface ProgressHub {
  subscribe(jobId: string, listener: (event: ProgressEvent) => void): () => void;
}

/** Hub en proceso: abanico de eventos por jobId (lo usan los tests y el adaptador BullMQ). */
export function createLocalHub(): ProgressHub & { publish(event: ProgressEvent): void } {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);
  return {
    publish: (event) => emitter.emit(event.jobId, event),
    subscribe(jobId, listener) {
      emitter.on(jobId, listener);
      return () => emitter.off(jobId, listener);
    },
  };
}
