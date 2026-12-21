import type { Processor } from '@mastra/core/processors';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

type Check = 'pii' | 'dlp' | 'wolf' | 'tiger';

interface Options {
  python: string;
  checks?: Check[];
  modelDir?: string;
  timeoutMs?: number;
}

interface Pending {
  resolve: (value: Check | null) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

function* strings(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) yield* strings(entry);
  }
}

/** Reuse one process across calls. Close it when the application stops. */
export class ArkCoreProcessor implements Processor {
  readonly id = 'ark-core';
  readonly name = 'Ark Core';
  private readonly child;
  private readonly pending = new Map<number, Pending>();
  private readonly checks: Check[];
  private readonly timeoutMs: number;
  private closed = false;
  private sequence = 0;

  constructor({ python, checks = ['pii', 'dlp'], modelDir, timeoutMs = 30000 }: Options) {
    this.checks = [...checks];
    this.timeoutMs = timeoutMs;
    const script = fileURLToPath(new URL('../worker.py', import.meta.url));
    this.child = spawn(python, [script, JSON.stringify(checks), modelDir ?? ''], {
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    this.child.once('error', () => this.close());
    this.child.once('exit', () => this.close());
    this.child.stdin.on('error', () => this.close());
    createInterface({ input: this.child.stdout }).on('line', line => {
      try {
        const { id, match, error } = JSON.parse(line);
        const request = this.pending.get(id);
        if (!request || (!error && match !== null && !this.checks.includes(match))) {
          this.close();
          return;
        }
        clearTimeout(request.timer);
        this.pending.delete(id);
        if (error) request.reject(new Error('Local classification failed'));
        else request.resolve(match);
      } catch {
        this.close();
      }
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.child.kill();
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error('Ark worker unavailable'));
    }
    this.pending.clear();
  }

  private async inspect(text: string, abort: (reason: string) => never) {
    if (!text.trim()) return;
    if (this.closed || this.pending.size >= 64) return abort('Ark unavailable');
    const id = ++this.sequence;
    const match = await new Promise<Check | null>((resolve, reject) => {
      const timer = setTimeout(() => this.close(), this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ id, text }) + '\n');
    }).catch(() => abort('Ark unavailable'));
    if (match) abort('Ark flagged ' + match);
  }

  async processInput({ messages, abort }: Parameters<NonNullable<Processor['processInput']>>[0]) {
    for (const message of messages) {
      if (message.role !== 'user') continue;
      const text = message.content.parts.filter(part => part.type === 'text').map(part => part.text).join('');
      await this.inspect(text, abort);
    }
    return messages;
  }

  async processToolResult({ result, modelOutput, abort }: Parameters<NonNullable<Processor['processToolResult']>>[0]) {
    for (const text of strings(modelOutput ?? result)) await this.inspect(text, abort);
  }

  async processOutputResult({ result, messages, abort }: Parameters<NonNullable<Processor['processOutputResult']>>[0]) {
    await this.inspect(result.text, abort);
    return messages;
  }
}
