import 'dotenv/config';

import { SystemMessage } from '@langchain/core/messages';
import { MCPAdapter } from '@langchain/mcp-adapters';
import { ChatOpenAI } from '@langchain/openai';
import { END, MessagesValue, START, StateGraph, StateSchema } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';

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
const waitBeforeStart = process.argv.includes('--wait-before-mission');
const botUsername = process.env.LANGGRAPH_BOT_USERNAME || 'LangGraph';
const minecraftEnv = Object.fromEntries(
  ['MINECRAFT_HOST', 'MINECRAFT_PORT', 'MINECRAFT_AUTH', 'MINECRAFT_VERSION', 'MAX_AI_CALLS', 'MAX_TOOL_CALLS', 'MAX_MISSION_SECONDS']
    .filter((name) => typeof process.env[name] === 'string')
    .map((name) => [name, process.env[name]]),
);
minecraftEnv.MINECRAFT_USERNAME = botUsername;

if (!process.env.OPENAI_API_KEY) {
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
    console.log(`Framework: LANGGRAPH`);
    console.log(`Bot username: ${botUsername}`);
    console.log(`MCP tools: ${tools.map((tool) => tool.name).join(', ')}`);



    const limits = getRunLimits();
    const startedAt = Date.now();
    const tracker = createRunTracker(limits.aiCalls);
    const model = new ChatOpenAI({
      model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
      temperature: 0,
      callbacks: [tracker.callback],
    }).bindTools(tools);

    const state = new StateSchema({ messages: MessagesValue });
    const callModel = async (currentState) => {
      const response = await model.invoke([
        new SystemMessage([
          'You control a Minecraft bot only through the supplied MCP tools.',
          'This mission is continuous until the timer expires. After every successful break and inventory verification, immediately call find_wood again, navigate to another reachable log, break it, and verify inventory again.',
          'Do not return a final answer after one collection. Keep tool-calling until the mission timer, AI-call limit, or tool-call limit stops the run. Never claim collection succeeded unless inventory verification confirms it.',
        ].join(' ')),
        ...currentState.messages,
      ]);

      for (const call of response.tool_calls || []) {
        console.log(`Tool call: ${call.name} ${JSON.stringify(call.args)}`);
      }

      return { messages: [response] };
    };

    const routeAfterModel = (currentState) => {
      const lastMessage = currentState.messages.at(-1);
      return lastMessage?.tool_calls?.length ? 'tools' : END;
    };

    const graph = new StateGraph(state)
      .addNode('model', callModel)
      .addNode('tools', new ToolNode(tools))
      .addEdge(START, 'model')
      .addConditionalEdges('model', routeAfterModel, ['tools', END])
      .addEdge('tools', 'model')
      .compile();

    const mission = parseMissionText(process.argv.slice(2))
      || 'Walk forward for 2 seconds, then report the bot final x, y, and z coordinates.';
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
    let totalToolCalls = 0;

    for (let round = 0; round < 12; round += 1) {
      if (abortController.signal.aborted || tracker.metrics.aiCalls >= limits.aiCalls || totalToolCalls >= limits.toolCalls) {
        break;
      }

      const continuePrompt = round === 0
        ? mission
        : 'Continue the continuous mission now. Reassess find_wood, move near another log, break it, verify inventory, and continue until the timer or call limit expires.';

      try {
        result = await graph.invoke({
          messages: [{ role: 'user', content: continuePrompt }],
        }, { recursionLimit: Math.max(60, limits.aiCalls * 2 + limits.toolCalls), signal: abortController.signal });
      } catch (error) {
        if (abortController.signal.aborted) {
          timedOut = true;
          break;
        }
        throw error;
      }

      const roundToolCalls = countToolCalls(result.messages);
      totalToolCalls += roundToolCalls;
      countMessageUsage(result.messages, tracker.metrics);

      for (const call of result.messages.flatMap((message) => message.tool_calls || [])) {
        console.log(`Tool call: ${call.name} ${JSON.stringify(call.args)}`);
      }

      const roundFinal = result.messages.at(-1);
      finalResult = typeof roundFinal?.content === 'string'
        ? roundFinal.content
        : JSON.stringify(roundFinal?.content ?? '(No final response.)');
      console.log(`Collection round ${round + 1}: ${finalResult}`);

      if (Date.now() - startedAt >= missionSeconds * 1000) {
        timedOut = true;
        abortController.abort();
        break;
      }
    }

    clearTimeout(timeoutHandle);

    countMessageUsage(result.messages, tracker.metrics);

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
    const toolCallCount = totalToolCalls;
    countMessageUsage(result.messages, tracker.metrics);
    if (toolCallCount > limits.toolCalls) {
      throw new Error(`MAX_TOOL_CALLS reached: ${limits.toolCalls}.`);
    }

    console.log('Agent result:', finalResult);
    const { summary, durationSeconds } = printRunSummary(
      'LangGraph', mission, startedAt, tracker.metrics,
      toolCallCount, finalResult,
    );
    await appendRunCsv(
      'LangGraph', mission, durationSeconds, toolCallCount,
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
  console.error('LangGraph mission failed:', error.message);
  process.exitCode = 1;
});