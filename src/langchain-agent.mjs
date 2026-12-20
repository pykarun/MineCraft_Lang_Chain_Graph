import 'dotenv/config';

import { MCPAdapter } from '@langchain/mcp-adapters';
import { ChatOpenAI } from '@langchain/openai';
import { createAgent } from 'langchain';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  waitToDisconnect,
  waitBeforeMission,
} from './runner-pause.mjs';
import {
  appendRunCsv,
  countToolCalls,
  countMessageUsage,
  createRunTracker,
  getRunLimits,
  getInventorySnapshot,
  findMcpTool,
  parseMissionDuration,
  parseMissionText,
  printRunSummary,
} from './run-metrics.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const apiKey = process.env.OPENAI_API_KEY;
const waitBeforeStart = process.argv.includes('--wait-before-mission');
const mission = parseMissionText(process.argv.slice(2))
  || 'Walk forward for 2 seconds, then report the bot final x, y, and z coordinates.';
const botUsername = process.env.LANGCHAIN_BOT_USERNAME || 'LangChain';
const minecraftEnv = Object.fromEntries(
  ['MINECRAFT_HOST', 'MINECRAFT_PORT', 'MINECRAFT_AUTH', 'MINECRAFT_VERSION', 'MAX_AI_CALLS', 'MAX_TOOL_CALLS', 'MAX_MISSION_SECONDS']
    .filter((name) => typeof process.env[name] === 'string')
    .map((name) => [name, process.env[name]]),
);
minecraftEnv.MINECRAFT_USERNAME = botUsername;

if (!apiKey) {
  throw new Error('OPENAI_API_KEY is missing. Add it to the project .env file.');
}

const adapter = new MCPAdapter({
  servers: {
    minecraft: {
      command: process.execPath,
      args: [resolve(projectRoot, 'src', 'mcp-server.js')],
      cwd: projectRoot,
      env: minecraftEnv,
    },
  },
});

async function main() {
  try {
    const tools = await adapter.listTools();
    console.log('Framework: LANGCHAIN');
    console.log(`Bot username: ${botUsername}`);
    console.log(`MCP tools: ${tools.map((tool) => tool.name).join(', ')}`);

    const limits = getRunLimits();
    const startedAt = Date.now();
    const tracker = createRunTracker(limits.aiCalls);
    const agent = createAgent({
      model: new ChatOpenAI({
        model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
        temperature: 0,
        callbacks: [tracker.callback],
      }),
      tools,
      systemPrompt: [
        'You control a Minecraft bot only through the supplied MCP tools.',
        'For the wood-gathering mission, continuously repeat this cycle until the mission duration expires: find the nearest reachable wood log, navigate near it, break it, verify the inventory increased, then find the next log.',
        'Do not stop after collecting one log. Use remaining time to collect more logs from reassessed targets. Never claim collection succeeded unless inventory verification confirms it.',
      ].join(' '),
    });

    console.log(`Mission: ${mission}`);

    if (waitBeforeStart) {
      await waitBeforeMission(botUsername);
    }

    const missionSeconds = parseMissionDuration(process.argv);
    const inventoryBefore = await getInventorySnapshot(tools);
    tracker.metrics.toolCalls += 1;
    let timedOut = false;
    let timeoutHandle;

    const abortController = new AbortController();
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, missionSeconds * 1000);

    let result = { messages: [] };
    let finalResult = '(No final response.)';

    try {
      result = await agent.invoke({
        messages: [{ role: 'user', content: mission }],
      }, { recursionLimit: Math.max(60, limits.aiCalls * 2 + limits.toolCalls), signal: abortController.signal });
    } catch (error) {
      if (abortController.signal.aborted) {
        timedOut = true;
      } else {
        throw error;
      }
    }

    clearTimeout(timeoutHandle);

    const totalToolCalls = countToolCalls(result.messages);
    countMessageUsage(result.messages, tracker.metrics);

    for (const call of result.messages.flatMap((message) => message.tool_calls || [])) {
      console.log(`Tool call: ${call.name} ${JSON.stringify(call.args)}`);
    }

    const finalMessage = result.messages.at(-1);
    const finalContent = finalMessage?.content ?? finalMessage?.text;
    finalResult = typeof finalContent === 'string'
      ? finalContent
      : JSON.stringify(finalContent ?? '(No final response.)');

    clearTimeout(timeoutHandle);

    if (timedOut) {
      await findMcpTool(tools, 'stop_movement').invoke({});
    }

    const inventoryAfter = await getInventorySnapshot(tools);
    tracker.metrics.toolCalls += 1;
    if (totalToolCalls > limits.toolCalls) {
      throw new Error(`MAX_TOOL_CALLS reached: ${limits.toolCalls}.`);
    }

    console.log('Agent result:', finalResult);
    const { summary, durationSeconds } = printRunSummary(
      'LangChain', mission, startedAt, tracker.metrics,
      totalToolCalls, finalResult,
    );
    await appendRunCsv(
      'LangChain', mission, durationSeconds, totalToolCalls,
      tracker.metrics, finalResult,
      missionSeconds,
      timedOut,
      inventoryBefore,
      inventoryAfter,
    );
    console.log(`Configured limits: AI=${limits.aiCalls}, tools=${limits.toolCalls}, mission=${missionSeconds}s, stoppedByTimeout=${timedOut}`);
    console.log(`Inventory before: ${JSON.stringify(inventoryBefore)}`);
    console.log(`Inventory after: ${JSON.stringify(inventoryAfter)}`);
    if (tracker.metrics.totalTokens === 0) {
      console.log('Token usage was not returned by the model callback; configure usage reporting or inspect provider billing.');
    }
    await waitToDisconnect(botUsername);
    void summary;
  } finally {
    await adapter.close();
  }
}

main().catch((error) => {
  console.error('LangChain mission failed:', error.message);
  process.exitCode = 1;
});