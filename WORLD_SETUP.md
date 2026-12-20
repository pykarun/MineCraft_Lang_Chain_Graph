# Flat Minecraft Test World

Use a separate world named `wood-test` for consistent LangChain and LangGraph runs.

## Server setup

Stop Paper:

```text
stop
```

In `C:\minecraft-server\server.properties`, set:

```properties
level-name=wood-test
gamemode=survival
difficulty=peaceful
spawn-protection=0
```

Start Paper:

```powershell
cd C:\minecraft-server
java -jar paper.jar
```

The server creates the world when it starts. A fresh world is not automatically flat unless the server or a flat-world plugin is configured to use a flat generator.

## Flat arena

Create a 50×50 flat grass arena:

- Keep every block at the same y-level.
- Put the human player and both bots at the same y-level.
- Place four to eight oak logs within 16 blocks of the starting point.
- Leave at least three blocks above each log clear.
- Avoid hills, water, fences, walls, and enclosed trunks.

Use this concept for an initial arrangement:

```text
Human, LangChain, and LangGraph
          ↓
  4 to 8 accessible oak logs
          ↓
  50 × 50 flat grass arena
```

## Resetting after a run

Stop Paper:

```text
stop
```

Back up the test world if needed:

```powershell
Copy-Item "C:\minecraft-server\wood-test" "C:\minecraft-server\wood-test-backup-$(Get-Date -Format yyyyMMdd-HHmmss)" -Recurse
```

Delete or rename the old world, then restart Paper:

```powershell
Rename-Item "C:\minecraft-server\wood-test" "wood-test-old-$(Get-Date -Format yyyyMMdd-HHmmss)"
cd C:\minecraft-server
java -jar paper.jar
```

Paper creates a new `wood-test` world on startup.

Do not delete or reset the main `world` directory. Keep the flat test world separate so valuable or existing progress remains untouched.

## Create the arena in Minecraft

After Paper starts and the human player is in the arena center, use operator chat commands.

Clear a 50×50 area and set grass one block below the player:

```text
/fill ~-25 ~-1 ~-25 ~25 ~-1 ~25 grass_block
/fill ~-25 ~ ~-25 ~25 ~5 ~25 air
```

Place eight reachable oak logs:

```text
/setblock ~-8 ~ ~-8 oak_log
/setblock ~ ~ ~-8 oak_log
/setblock ~8 ~ ~-8 oak_log
/setblock ~-8 ~ ~ oak_log
/setblock ~ ~ ~ oak_log
/setblock ~8 ~ ~ oak_log
/setblock ~-8 ~ ~8 oak_log
/setblock ~ ~ ~8 oak_log
/setblock ~8 ~ ~8 oak_log
```

For a one-command repeat baseline, place the same nine logs in the same location each run after clearing them. Players and logs must be on the same y-level for consistent pathfinding.
