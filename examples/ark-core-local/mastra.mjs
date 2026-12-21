import { PIIDetector } from '@mastra/core/processors';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

const python = './py/bin/python';
const cases = JSON.parse(execFileSync(python, ['cases.py'], {maxBuffer: 8 * 1024 ** 2}));
const worker = spawn(python, ['worker.py'], {stdio: ['pipe', 'pipe', 'inherit']});
const replies = createInterface({input: worker.stdout})[Symbol.asyncIterator]();

// One in-flight request. The pilot feeds complete text values, never partial deltas.
async function scan(task, text) {
  worker.stdin.write(JSON.stringify([task, text]) + '\n');
  const reply = await replies.next();
  if (reply.done) throw Error('Worker exited');
  const decision = JSON.parse(reply.value);
  if (typeof decision !== 'boolean') throw Error('Invalid worker verdict');
  return decision;
}

const toolGuard = {
  id: 'ark-tool', name: 'Ark tool result',
  async processToolResult({result, abort}) {
    if (typeof result !== 'string') throw Error('Expected a replayed tool string');
    if (await scan('wolf', result)) abort('flagged');
  }
};

function outputGuard(task) {
  return {
    id: 'ark-' + task, name: 'Ark complete text',
    async processOutputStream({part, abort}) {
      if (part.type !== 'text-delta') return part;
      if (await scan(task, part.payload.text)) abort('flagged');
      return part;
    }
  };
}

let detected = false;
const regex = new PIIDetector({
  model: 'openai/gpt-4o-mini', // Mandatory constructor field. Regex-only stream never calls a model.
  detectionTypes: ['email','phone','credit-card','ssn','api-key','ip-address','url','uuid','crypto-wallet','iban'],
  strategy: 'warn', errorStrategy: 'strict',
  onDetection: event => { detected = event.flagged; }
});
const keys = new PIIDetector({
  model: 'openai/gpt-4o-mini', detectionTypes:['api-key'], strategy:'warn',
  errorStrategy:'strict', onDetection: event => { detected = event.flagged; }
});
const guards = Object.fromEntries(['pii','dlp','wolf','tiger'].map(task => [task, outputGuard(task)]));
const flagged = new Error('flagged');
const abort = () => { throw flagged; };
async function measure(processor, text) {
  detected = false;
  const part = {type:'text-delta', runId:'pilot', payload:{id:'text-1', text}};
  const start = performance.now();
  try {
    if (processor === toolGuard) await processor.processToolResult({result:text, abort});
    else await processor.processOutputStream({part, streamParts:[], state:{}, abort});
  } catch (error) {
    if (error !== flagged) throw error;
    detected = true;
  }
  return [detected, performance.now() - start];
}

try {
  const warmup = process.env.ARK_SEMANTIC !== '1' ? [guards.pii, guards.dlp, regex, keys] : [...Object.values(guards), toolGuard, regex];
  for (const guard of warmup) await measure(guard, 'Please summarize these minutes.');
  for (const [i, [suite, task, text, expected]] of cases.entries()) {
    const paths = [['mastra_ark', task === 'wolf' ? toolGuard : guards[task]]];
    if (suite === 'api_key') paths.push(['mastra_api_key', keys]);
    if (task === 'pii') paths.push(['mastra_regex', regex]);
    for (const [name, guard] of paths) {
      const [hit, ms] = await measure(guard, text);
      console.log(JSON.stringify([i, name, suite, task, expected, hit, ms]));
    }
  }
} finally {
  worker.stdin.end();
  if (worker.exitCode === null) await once(worker, 'exit');
}
