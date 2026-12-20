import { appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export function getMissionDuration() {
  const seconds = Number(process.env.MAX_MISSION_SECONDS || 300);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 300) {
    throw new Error('MAX_MISSION_SECONDS must be an integer from 1 to 300.');
  }
  return seconds;
}

export function parseMissionText(args) {
  const missionArgs = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--duration') {
      index += 1;
      continue;
    }
    if (argument === '--wait-before-mission') {
      continue;
    }
    missionArgs.push(argument);
  }
  return missionArgs.join(' ').trim();
}

export function parseMissionDuration(args) {
  const durationIndex = args.indexOf('--duration');
  if (durationIndex === -1) {
    return getMissionDuration();
  }

  const seconds = Number(args[durationIndex + 1]);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 300) {
    throw new Error('--duration must be an integer from 1 to 300 seconds.');
  }
  return seconds;
}

export function getRunLimits() {
  const aiCalls = Number(process.env.MAX_AI_CALLS || 6);
  const toolCalls = Number(process.env.MAX_TOOL_CALLS || 20);

  if (!Number.isInteger(aiCalls) || aiCalls < 1 || aiCalls > 300) {
    throw new Error('MAX_AI_CALLS must be an integer from 1 to 300.');
  }
  if (!Number.isInteger(toolCalls) || toolCalls < 1 || toolCalls > 1000) {
    throw new Error('MAX_TOOL_CALLS must be an integer from 1 to 1000.');
  }

  return { aiCalls, toolCalls };
}

export function createRunTracker(maxAiCalls) {
  const metrics = {
    aiCalls: 0,
    toolCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  };

  const callback = {
    handleLLMStart: async () => {
      metrics.aiCalls += 1;
      if (metrics.aiCalls > maxAiCalls) {
        throw new Error(`MAX_AI_CALLS reached: ${maxAiCalls}.`);
      }
    },
    handleLLMEnd: async (output) => {
      const usage = output?.llmOutput?.tokenUsage
        || output?.llmOutput?.usage
        || output?.usageMetadata;
      if (!usage) {
        return;
      }

      metrics.inputTokens += Number(usage.promptTokens ?? usage.inputTokens ?? 0);
      metrics.outputTokens += Number(usage.completionTokens ?? usage.outputTokens ?? 0);
      metrics.totalTokens += Number(usage.totalTokens ?? 0);
    },
  };

  return { metrics, callback };
}

export function countToolCalls(messages) {
  return (messages || []).reduce((count, message) => {
    return count + (message.tool_calls?.length || 0);
  }, 0);
}

export function countMessageUsage(messages, metrics) {
  if (!messages || metrics.totalTokens > 0) {
    return;
  }

  for (const message of messages) {
    const usage = message?.usage_metadata;
    if (!usage) {
      continue;
    }
    metrics.inputTokens += Number(usage.input_tokens ?? usage.inputTokens ?? 0);
    metrics.outputTokens += Number(usage.output_tokens ?? usage.outputTokens ?? 0);
    metrics.totalTokens += Number(usage.total_tokens ?? usage.totalTokens
      ?? ((usage.input_tokens ?? usage.inputTokens ?? 0) + (usage.output_tokens ?? usage.outputTokens ?? 0)));
  }
}

export function findMcpTool(tools, toolName) {
  const tool = tools.find((candidate) => candidate.name === toolName
    || candidate.name.endsWith(`_${toolName}`));
  if (!tool) {
    throw new Error(`MCP tool not found: ${toolName}`);
  }
  return tool;
}

export async function getInventorySnapshot(tools) {
  const inventoryTool = findMcpTool(tools, 'get_inventory');
  const result = await inventoryTool.invoke({});

  const candidates = [
    result,
    result?.content,
    result?.content?.[0]?.text,
    result?.text,
  ];
  for (const candidate of candidates) {
    if (candidate == null) {
      continue;
    }
    if (Array.isArray(candidate)) {
      return candidate;
    }
    if (typeof candidate === 'string') {
      try {
        const parsed = JSON.parse(candidate);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      } catch {
        continue;
      }
    }
  }
  return result;
}

export function printRunSummary(framework, mission, startedAt, metrics, toolCalls, result) {
  const durationSeconds = ((Date.now() - startedAt) / 1000).toFixed(2);
  const summary = {
    framework,
    mission,
    durationSeconds: Number(durationSeconds),
    aiCalls: metrics.aiCalls,
    toolCalls,
    inputTokens: metrics.inputTokens,
    outputTokens: metrics.outputTokens,
    totalTokens: metrics.totalTokens,
    result: typeof result === 'string' ? result.slice(0, 500) : '(structured result)',
  };

  console.log(`Run summary: ${JSON.stringify(summary)}`);
  return { summary, durationSeconds };
}

export async function appendRunCsv(
  framework,
  mission,
  durationSeconds,
  toolCalls,
  metrics,
  result,
  missionSeconds = 60,
  stoppedByTimeout = false,
  inventoryBefore = '',
  inventoryAfter = '',
) {
  const csvPath = resolve(process.cwd(), 'evaluation', 'experiment-results.csv');
  const clean = (value) => {
    const text = typeof value === 'object'
      ? JSON.stringify(value)
      : String(value ?? '');
    return `"${text.replaceAll('"', '""').replaceAll('\n', ' ')}"`;
  };
  const now = new Date().toISOString();
  const row = [
    framework,
    mission,
    now,
    now,
    durationSeconds,
    missionSeconds,
    stoppedByTimeout,
    toolCalls,
    metrics.aiCalls,
    metrics.inputTokens,
    metrics.outputTokens,
    metrics.totalTokens,
    inventoryBefore,
    inventoryAfter,
    result,
    '',
  ].map(clean).join(',');

  await appendFile(csvPath, `${row}\n`, 'utf8');
}
