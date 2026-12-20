import { createInterface } from 'node:readline/promises';

export async function waitBeforeMission(botUsername) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  await terminal.question(
    `${botUsername} is spawned and waiting. Teleport near it, then press Enter to start the AI mission. `,
  );
  terminal.close();
}

export async function waitToDisconnect(botUsername) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  await terminal.question(`${botUsername} is still online. Press Enter to disconnect it. `);
  terminal.close();
}
