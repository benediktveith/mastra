import { PIIDetector } from '@mastra/core/processors';
import { execFileSync } from 'node:child_process';
import { ArkCoreProcessor } from 'ark-core-mastra-local';

const python = './py/bin/python';
const cases = JSON.parse(execFileSync(python, ['cases.py'], {maxBuffer: 8 * 1024 ** 2}));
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
const tasks = [...new Set(cases.map(row => row[1]))];
const guards = Object.fromEntries(tasks.map(task => [
  task, new ArkCoreProcessor({ python, checks: [task], modelDir: process.cwd() }),
]));
const flagged = new Error('flagged');
const abort = reason => {
  if (reason === 'Ark unavailable') throw Error(reason);
  throw flagged;
};
async function measure(processor, text) {
  detected = false;
  const part = {type:'text-delta', runId:'pilot', payload:{id:'text-1', text}};
  const start = performance.now();
  try {
    if (processor === guards.wolf) await processor.processToolResult({result:text, abort});
    else if (processor instanceof ArkCoreProcessor) await processor.processOutputResult({ result: {text}, messages: [], abort });
    else await processor.processOutputStream({part, streamParts:[], state:{}, abort});
  } catch (error) {
    if (error !== flagged) throw error;
    detected = true;
  }
  return [detected, performance.now() - start];
}

try {
  const warmup = [...Object.values(guards), regex, keys];
  for (const guard of warmup) await measure(guard, 'Please summarize these minutes.');
  for (const [i, [suite, task, text, expected]] of cases.entries()) {
    const paths = [['mastra_ark', guards[task]]];
    if (suite === 'api_key') paths.push(['mastra_api_key', keys]);
    if (task === 'pii') paths.push(['mastra_regex', regex]);
    for (const [name, guard] of paths) {
      const [hit, ms] = await measure(guard, text);
      console.log(JSON.stringify([i, name, suite, task, expected, hit, ms]));
    }
  }
} finally {
  for (const guard of Object.values(guards)) guard.close();
}
