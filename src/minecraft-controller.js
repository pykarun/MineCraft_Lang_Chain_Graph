const mineflayer = require('mineflayer');
const Vec3 = require('vec3');
const { Movements, goals, pathfinder } = require('mineflayer-pathfinder');

const movementControls = ['forward', 'back', 'left', 'right'];
const woodLogTypes = new Set([
  'oak_log', 'spruce_log', 'birch_log', 'jungle_log', 'acacia_log',
  'dark_oak_log', 'mangrove_log', 'cherry_log', 'pale_oak_log',
]);
const allowedBlockTypes = new Set([
  'cobblestone', 'oak_planks', 'dirt', 'stone', 'white_wool', ...woodLogTypes,
]);
const placeFaces = [
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
  [-1, 0, 0],
  [1, 0, 0],
];

function createMinecraftController() {
  const bot = mineflayer.createBot({
    host: process.env.MINECRAFT_HOST || '127.0.0.1',
    port: Number(process.env.MINECRAFT_PORT || 25565),
    username: process.env.MINECRAFT_USERNAME || 'MinecraftAgent',
    auth: process.env.MINECRAFT_AUTH || 'offline',
    ...(process.env.MINECRAFT_VERSION
      ? { version: process.env.MINECRAFT_VERSION }
      : {}),
  });
  bot.loadPlugin(pathfinder);

  let movementTimer;
  let jumpTimer;
  let spawnedResolve;
  let spawnedReject;
  const spawned = new Promise((resolve, reject) => {
    spawnedResolve = resolve;
    spawnedReject = reject;
  });
  let actionQueue = Promise.resolve();
  const visitedTargets = new Map();
  const failedTargets = new Map();

  function serialize(action) {
    return (...args) => {
      const result = actionQueue.then(() => action(...args), () => action(...args));
      actionQueue = result.catch(() => undefined);
      return result;
    };
  }

  bot.once('spawn', () => {
    const movements = new Movements(bot);
    movements.canDig = false;
    movements.allow1by1towers = false;
    movements.allowParkour = true;
    movements.allowSprinting = true;
    movements.maxDropDown = 4;
    bot.pathfinder.setMovements(movements);
    spawnedResolve();
  });
  bot.once('kicked', (reason) => spawnedReject(new Error(`Bot was kicked: ${reason}`)));
  bot.once('end', () => spawnedReject(new Error('Bot disconnected before spawning.')));
  bot.on('error', (error) => {
    spawnedReject(error);
    console.error('Minecraft connection error:', error.message);
  });

  function getPosition() {
    if (!bot.entity) {
      throw new Error('The bot has not spawned yet.');
    }

    const { x, y, z } = bot.entity.position;
    return {
      x,
      y,
      z,
      yaw: bot.entity.yaw,
      pitch: bot.entity.pitch,
      onGround: bot.entity.onGround,
    };
  }

  function stopMovement() {
    clearTimeout(movementTimer);
    clearTimeout(jumpTimer);
    movementTimer = undefined;
    jumpTimer = undefined;
    bot.pathfinder?.setGoal(null);
    if (bot.entity) {
      for (const control of movementControls) {
        bot.setControlState(control, false);
      }
      bot.setControlState('jump', false);
    }
  }

  async function move(direction, seconds = 1, jump = false) {
    if (!movementControls.includes(direction)) {
      throw new Error('Direction must be forward, back, left, or right.');
    }
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 10) {
      throw new Error('Duration must be greater than 0 and no more than 10 seconds.');
    }
    if (jump && seconds > 1.5) {
      throw new Error('A jump movement must be no more than 1.5 seconds.');
    }

    await spawned;
    if (jump && !bot.entity.onGround) {
      throw new Error('The bot must be on the ground before jumping.');
    }

    stopMovement();
    bot.setControlState(direction, true);
    if (jump) {
      bot.setControlState('jump', true);
      jumpTimer = setTimeout(() => {
        bot.setControlState('jump', false);
        jumpTimer = undefined;
      }, 250);
    }

    return new Promise((resolve) => {
      movementTimer = setTimeout(() => {
        bot.setControlState(direction, false);
        bot.setControlState('jump', false);
        movementTimer = undefined;
        jumpTimer = undefined;
        resolve(getPosition());
      }, seconds * 1000);
    });
  }

  async function jump(direction = 'forward') {
    return move(direction, 0.6, true);
  }

  async function getInventory() {
    await spawned;
    return bot.inventory.items().map(({ name, count }) => ({ name, count }));
  }

  async function scanArea(radius = 2) {
    if (!Number.isInteger(radius) || radius < 1 || radius > 4) {
      throw new Error('Scan radius must be an integer from 1 to 4 blocks.');
    }

    await spawned;
    const origin = bot.entity.position.floored();
    const blocks = [];

    for (let x = -radius; x <= radius; x += 1) {
      for (let y = -1; y <= 2; y += 1) {
        for (let z = -radius; z <= radius; z += 1) {
          const position = origin.offset(x, y, z);
          const block = bot.blockAt(position);
          if (block && block.name !== 'air' && block.name !== 'cave_air' && block.name !== 'void_air') {
            blocks.push({ x: position.x, y: position.y, z: position.z, name: block.name });
          }
        }
      }
    }

    return { origin: getPosition(), radius, blocks };
  }

  async function findWood(maxDistance = 12) {
    if (!Number.isInteger(maxDistance) || maxDistance < 1 || maxDistance > 16) {
      throw new Error('Wood search distance must be an integer from 1 to 16 blocks.');
    }

    await spawned;
    const positions = bot.findBlocks({
      matching: (block) => woodLogTypes.has(block.name),
      maxDistance,
      count: 10,
    });
    const lowestByColumn = new Map();
    for (const position of positions) {
      const block = bot.blockAt(position);
      if (!block || !woodLogTypes.has(block.name)) {
        continue;
      }

      const columnKey = `${block.position.x},${block.position.z}`;
      const existing = lowestByColumn.get(columnKey);
      if (!existing || block.position.y < existing.position.y) {
        lowestByColumn.set(columnKey, block);
      }
    }

    const now = Date.now();
    const logs = [...lowestByColumn.values()].map((block) => ({
      x: block.position.x,
      y: block.position.y,
      z: block.position.z,
      name: block.name,
      distance: Number(Math.hypot(
        bot.entity.position.x - block.position.x,
        bot.entity.position.z - block.position.z,
      ).toFixed(2)),
      visited: visitedTargets.has(`${block.position.x},${block.position.y},${block.position.z}`),
    })).filter((log) => {
      const key = `${log.x},${log.y},${log.z}`;
      const failedUntil = failedTargets.get(key) || 0;
      return failedUntil <= now;
    }).sort((first, second) => {
      if (first.visited !== second.visited) {
        return first.visited ? 1 : -1;
      }
      return first.distance - second.distance;
    });

    return { maxDistance, logs };
  }

  async function moveTo(x, y, z) {
    if (![x, y, z].every(Number.isInteger)) {
      throw new Error('Navigation coordinates must be integers.');
    }

    await spawned;

    const logPosition = new Vec3(x, y, z);
    if (bot.entity.position.distanceTo(logPosition) > 16) {
      throw new Error('Navigation target must be within 16 blocks.');
    }

    const targetKey = `${x},${y},${z}`;
    visitedTargets.set(targetKey, Date.now());

    const sideOffsets = [
      [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1],
      [1, 0, 1], [-1, 0, -1], [1, 0, -1], [-1, 0, 1],
    ];
    const sideTargets = sideOffsets
      .map(([dx, dz]) => logPosition.offset(dx, 0, dz))
      .filter((position) => {
        const feet = bot.blockAt(position);
        const head = bot.blockAt(position.offset(0, 1, 0));
        return feet?.name !== 'water'
          && head?.name !== 'water'
          && (!feet || feet.boundingBox !== 'block')
          && (!head || head.boundingBox !== 'block');
      })
      .sort((first, second) => bot.entity.position.distanceTo(first) - bot.entity.position.distanceTo(second));

    if (sideTargets.length === 0) {
      throw new Error('No walkable side found beside the log.');
    }

    let timeout;
    try {
      try {
        await Promise.race([
          bot.pathfinder.goto(new goals.GoalNear(sideTargets[0].x, sideTargets[0].y, sideTargets[0].z, 1)),
          new Promise((_, reject) => {
            timeout = setTimeout(() => {
              bot.pathfinder.setGoal(null);
              reject(new Error('Navigation timed out after 20 seconds.'));
            }, 20000);
          }),
        ]);
      } catch (error) {
        failedTargets.set(targetKey, Date.now() + 30000);
        await move('forward', 0.6, true);
        await Promise.race([
          bot.pathfinder.goto(new goals.GoalNear(sideTargets[0].x, sideTargets[0].y, sideTargets[0].z, 1)),
          new Promise((_, reject) => {
            timeout = setTimeout(() => {
              bot.pathfinder.setGoal(null);
              reject(new Error('Navigation timed out after another 20 seconds.'));
            }, 20000);
          }),
        ]);
      }
    } finally {
      clearTimeout(timeout);
    }

    failedTargets.delete(targetKey);
    return getPosition();
  }

  function getTargetPosition(x, y, z) {
    if (![x, y, z].every(Number.isInteger)) {
      throw new Error('Block coordinates must be integers.');
    }
    return new Vec3(x, y, z);
  }

  function checkReach(position) {
    const targetCenter = position.offset(0.5, 0.5, 0.5);
    if (bot.entity.position.distanceTo(targetCenter) > 4.5) {
      throw new Error('Target block is out of reach (maximum 4.5 blocks).');
    }
  }

  async function placeBlock(x, y, z, blockType) {
    if (!allowedBlockTypes.has(blockType)) {
      throw new Error(`Block type must be one of: ${[...allowedBlockTypes].join(', ')}.`);
    }

    await spawned;
    const targetPosition = getTargetPosition(x, y, z);
    checkReach(targetPosition);

    const target = bot.blockAt(targetPosition);
    if (!target || !['air', 'cave_air', 'void_air'].includes(target.name)) {
      throw new Error(`Target is not empty: ${target?.name || 'unloaded block'}.`);
    }

    const item = bot.inventory.items().find((inventoryItem) => inventoryItem.name === blockType);
    if (!item) {
      throw new Error(`No ${blockType} in the bot inventory.`);
    }

    let reference;
    let faceVector;
    for (const [dx, dy, dz] of placeFaces) {
      const referencePosition = targetPosition.offset(dx, dy, dz);
      const candidate = bot.blockAt(referencePosition);
      if (candidate?.boundingBox === 'block') {
        reference = candidate;
        faceVector = targetPosition.minus(referencePosition);
        break;
      }
    }

    if (!reference) {
      throw new Error('No solid neighboring block to support placement.');
    }

    await bot.equip(item, 'hand');
    await bot.placeBlock(reference, faceVector);
    return { x, y, z, name: blockType, placed: true };
  }

  async function breakBlock(x, y, z) {
    await spawned;
    const targetPosition = getTargetPosition(x, y, z);
    checkReach(targetPosition);

    const block = bot.blockAt(targetPosition);
    if (!block || block.boundingBox !== 'block') {
      throw new Error(`No solid block at ${x}, ${y}, ${z}.`);
    }
    if (!allowedBlockTypes.has(block.name) && !woodLogTypes.has(block.name)) {
      throw new Error(`Breaking ${block.name} is disabled; only demo blocks and wood logs may be removed.`);
    }

    await bot.dig(block);

    const harvestName = block.name;
    const inventoryBefore = bot.inventory.items()
      .filter((item) => item.name === harvestName)
      .reduce((total, item) => total + item.count, 0);

    let inventoryCount = inventoryBefore;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      inventoryCount = bot.inventory.items()
        .filter((item) => item.name === harvestName)
        .reduce((total, item) => total + item.count, 0);
      if (inventoryCount > inventoryBefore) {
        break;
      }
    }

    return {
      x,
      y,
      z,
      name: harvestName,
      broken: true,
      inventoryBefore,
      inventoryCount,
      collected: inventoryCount - inventoryBefore,
    };
  }

  async function chat(message) {
    const text = message.trim();
    if (!text || text.length > 200) {
      throw new Error('Chat message must contain 1 to 200 characters.');
    }

    await spawned;
    bot.chat(text);
    return `Sent chat message: ${text}`;
  }

  return {
    bot,
    waitForSpawn: () => spawned,
    getPosition: serialize(getPosition),
    move: serialize(move),
    jump: serialize(jump),
    getInventory: serialize(getInventory),
    scanArea: serialize(scanArea),
    findWood: serialize(findWood),
    moveTo: serialize(moveTo),
    placeBlock: serialize(placeBlock),
    breakBlock: serialize(breakBlock),
    chat: serialize(chat),
    stopMovement,
  };
}

module.exports = { createMinecraftController };