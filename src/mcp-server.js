require('dotenv').config();

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const { createMinecraftController } = require('./minecraft-controller.js');

const controller = createMinecraftController();
const server = new McpServer({ name: 'minecraft-tools', version: '1.0.0' });
const maxToolCalls = Number(process.env.MAX_TOOL_CALLS || 20);
let toolCallCount = 0;

if (!Number.isInteger(maxToolCalls) || maxToolCalls < 1 || maxToolCalls > 1000) {
  throw new Error('MAX_TOOL_CALLS must be an integer from 1 to 1000.');
}

function enforceToolLimit() {
  toolCallCount += 1;
  if (toolCallCount > maxToolCalls) {
    throw new Error(`MAX_TOOL_CALLS reached: ${maxToolCalls}.`);
  }
}

function textResult(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}

function errorResult(error) {
  return {
    isError: true,
    content: [{ type: 'text', text: error.message }],
  };
}

server.registerTool(
  'get_position',
  {
    description: 'Get the Minecraft bot current x, y, and z coordinates.',
    inputSchema: z.object({}),
  },
  async () => {
    try {
      enforceToolLimit();
      await controller.waitForSpawn();
      return textResult(controller.getPosition());
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  'get_inventory',
  {
    description: 'List the Minecraft bot inventory items and their counts.',
    inputSchema: z.object({}),
  },
  async () => {
    try {
      enforceToolLimit();
      return textResult(await controller.getInventory());
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  'scan_area',
  {
    description: 'List non-air blocks in a small area around the bot, from ground level to two blocks above.',
    inputSchema: z.object({ radius: z.number().int().min(1).max(4).default(2) }),
  },
  async ({ radius }) => {
    try {
      enforceToolLimit();
      return textResult(await controller.scanArea(radius));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  'find_wood',
  {
    description: 'Find nearby lower trunk log coordinates for the nearest tree column. Return absolute x, y, z values and horizontal distance.',
    inputSchema: z.object({ maxDistance: z.number().int().min(1).max(16).default(12) }),
  },
  async ({ maxDistance }) => {
    try {
      enforceToolLimit();
      return textResult(await controller.findWood(maxDistance));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  'move',
  {
    description: 'Walk or strafe in a direction for up to 10 seconds, then return the new position.',
    inputSchema: z.object({
      direction: z.enum(['forward', 'back', 'left', 'right']),
      seconds: z.number().min(0.1).max(10),
    }),
  },
  async ({ direction, seconds }) => {
    try {
      enforceToolLimit();
      return textResult(await controller.move(direction, seconds));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  'move_to',
  {
    description: 'Approach a walkable adjacent side of an absolute x, y, z log or ground coordinate within 16 blocks. Do not modify blocks while navigating.',
    inputSchema: z.object({
      x: z.number().int(),
      y: z.number().int(),
      z: z.number().int(),
    }),
  },
  async ({ x, y, z: targetZ }) => {
    try {
      enforceToolLimit();
      return textResult(await controller.moveTo(x, y, targetZ));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  'jump',
  {
    description: 'Make one short jump in place or while moving in a direction.',
    inputSchema: z.object({
      direction: z.enum(['forward', 'back', 'left', 'right']).default('forward'),
    }),
  },
  async ({ direction }) => {
    try {
      enforceToolLimit();
      return textResult(await controller.jump(direction));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  'place_block',
  {
    description: 'Place an allowed block at an empty integer coordinate within reach, if a solid support block is adjacent and the item is in inventory.',
    inputSchema: z.object({
      x: z.number().int(),
      y: z.number().int(),
      z: z.number().int(),
      blockType: z.enum(['cobblestone', 'oak_planks', 'dirt', 'stone', 'white_wool']),
    }),
  },
  async ({ x, y, z: blockZ, blockType }) => {
    try {
      enforceToolLimit();
      return textResult(await controller.placeBlock(x, y, blockZ, blockType));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  'break_block',
  {
    description: 'Break the log at the original absolute integer trunk coordinate. Call move_to first to reach an adjacent walkable side.',
    inputSchema: z.object({ x: z.number().int(), y: z.number().int(), z: z.number().int() }),
  },
  async ({ x, y, z: blockZ }) => {
    try {
      enforceToolLimit();
      return textResult(await controller.breakBlock(x, y, blockZ));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  'stop_movement',
  {
    description: 'Stop all Mineflayer movement and pathfinding without disconnecting the bot.',
    inputSchema: z.object({}),
  },
  async () => {
    try {
      enforceToolLimit();
      controller.stopMovement();
      return textResult({ stopped: true, position: controller.getPosition() });
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  'chat',
  {
    description: 'Send a short chat message in the Minecraft world.',
    inputSchema: z.object({ message: z.string().min(1).max(200) }),
  },
  async ({ message }) => {
    try {
      enforceToolLimit();
      return textResult(await controller.chat(message));
    } catch (error) {
      return errorResult(error);
    }
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);

  controller.waitForSpawn()
    .then(() => process.stderr.write('Minecraft bot connected for MCP tools.\n'))
    .catch((error) => process.stderr.write(`Minecraft bot connection failed: ${error.message}\n`));

  let stopping = false;
  const stop = () => {
    if (stopping) {
      return;
    }
    stopping = true;
    controller.stopMovement();
    controller.bot.quit?.('MCP client disconnected');
  };

  process.stdin.once('end', stop);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

main().catch((error) => {
  process.stderr.write(`MCP server failed: ${error.message}\n`);
  controller.bot.quit?.('MCP server stopped');
  process.exitCode = 1;
});