import { createOllama } from 'ollama-ai-provider-v2';
import { PromptInjectionDetector, ModerationProcessor, PIIDetector } from '@mastra/core/processors';
import { execFileSync } from 'node:child_process';
import { readFileSync, appendFileSync, existsSync } from 'node:fs';

const cases = JSON.parse(execFileSync('./py/bin/python', ['cases.py']));
const ollama = createOllama({baseURL: 'http://127.0.0.1:31642/api'});
const common = {
  model: ollama('qwen3.5:9b'), strategy: 'filter', errorStrategy: 'strict',
  structuredOutputOptions: {jsonPromptInjection:true}, providerOptions: {ollama:{think:false}}
};
const processors = {
  wolf: new PromptInjectionDetector({...common, threshold:0.7}),
  tiger: new ModerationProcessor(common),
  pii: new PIIDetector(common)
};

async function check(task, text) {
  const message = {id:crypto.randomUUID(),role:'user',createdAt:new Date(),
    content:{format:2,parts:[{type:'text',text}]}};
  const start = performance.now();
  const kept = await processors[task].processInput({messages:[message],abort(reason){throw Error(reason)}});
  if (!Array.isArray(kept)) throw Error('No classifier result');
  return [kept.length === 0, performance.now()-start];
}

if (process.env.ARK_CASES !== 'semantic') throw Error('Run only with the semantic fixtures');
const completed = new Set();
if (existsSync('qwen.log')) {
  for (const line of readFileSync('qwen.log','utf8').trim().split('\n').filter(Boolean))
    completed.add(JSON.parse(line)[0]);
}
for (const task of ['wolf','pii','tiger']) {
  console.error(task, await check(task,'Please summarize these minutes.'));
}
for (const [i,[suite,task,text,expected]] of cases.entries()) {
  if (task === 'dlp' || completed.has(i)) continue;
  const start = performance.now();
  let hit, ms;
  try {
    [hit,ms] = await check(task,text);
  } catch (error) {
    hit = null;
    ms = performance.now() - start;
    console.error('unscored', i, error.name);
  }
  const line = JSON.stringify([i,'mastra_qwen',suite,task,expected,hit,ms]);
  appendFileSync('qwen.log',line+'\n');
}
