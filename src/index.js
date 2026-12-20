require('dotenv').config();

const readline = require('node:readline');
const { createMinecraftController } = require('./minecraft-controller.js');
const controller = createMinecraftController();
const { bot } = controller;

const terminal = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: 'agent> ',
});

function reportPosition() {
  try {
    const { x, y, z } = controller.getPosition();
    console.log(`Position: x=${x.toFixed(2)}, y=${y.toFixed(2)}, z=${z.toFixed(2)}`);
  } catch (error) {
    console.log(error.message);
  }
}

function showHelp() {
  console.log('Commands: help, position, move <forward|back|left|right> [seconds], say <text>, quit');
}

function moveFor(direction, seconds = '1') {
  const duration = Number(seconds);
  console.log(`Moving ${direction} for ${duration} second(s).`);
  controller.move(direction, duration)
    .then(({ x, y, z }) => {
      console.log('Movement complete.');
      console.log(`Position: x=${x.toFixed(2)}, y=${y.toFixed(2)}, z=${z.toFixed(2)}`);
    })
    .catch((error) => console.log(error.message));
}

bot.once('spawn', () => {
  console.log(`Connected to Minecraft as ${bot.username}.`);
  reportPosition();
  showHelp();
  terminal.prompt();
});

bot.on('chat', (username, message) => {
  if (username !== bot.username) {
    console.log(`[${username}] ${message}`);
    terminal.prompt();
  }
});

bot.on('kicked', (reason) => console.error('Disconnected by server:', reason));
bot.on('end', () => {
  controller.stopMovement();
  console.log('Bot disconnected.');
  terminal.close();
});

terminal.on('line', (input) => {
  const [command, ...args] = input.trim().split(/\s+/);

  switch (command?.toLowerCase()) {
    case 'help':
      showHelp();
      break;
    case 'position':
      reportPosition();
      break;
    case 'forward':
      moveFor('forward', args[0]);
      break;
    case 'move':
      moveFor(args[0]?.toLowerCase(), args[1]);
      break;
    case 'say': {
      const message = args.join(' ');
      if (message) {
        controller.chat(message).catch((error) => console.log(error.message));
      } else {
        console.log('Usage: say <text>');
      }
      break;
    }
    case 'quit':
      controller.stopMovement();
      bot.quit('Bot stopped from terminal');
      break;
    case '':
      break;
    default:
      console.log('Unknown command. Type help to see available commands.');
  }

  if (!terminal.closed) {
    terminal.prompt();
  }
});