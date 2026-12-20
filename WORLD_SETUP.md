# Flat Minecraft Test World

Use a separate world named `world-flat-trees` for consistent LangChain and LangGraph runs.

## Server setup

Stop Paper:

```text
stop
```

In `C:\minecraft-server\server.properties`, set:

```properties
level-name=world-flat-trees
level-type=minecraft\:flat
generator-settings={}
generate-structures=false
gamemode=survival
difficulty=peaceful
spawn-protection=0
```

Start Paper after editing the file:

```powershell
cd C:\minecraft-server
java -jar paper.jar
```

Changing `level-type` only affects a newly created world. Use a new `level-name` when switching from a normal world to a flat world. Do not delete or reset the main `world` directory.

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
Copy-Item "C:\minecraft-server\world-flat-trees" "C:\minecraft-server\world-flat-trees-backup-$(Get-Date -Format yyyyMMdd-HHmmss)" -Recurse
```

Delete or rename the old world, then restart Paper:

```powershell
Rename-Item "C:\minecraft-server\world-flat-trees" "world-flat-trees-old-$(Get-Date -Format yyyyMMdd-HHmmss)"
cd C:\minecraft-server
java -jar paper.jar
```

Paper creates a new `world-flat-trees` world on startup.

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

## Build 121 uniform trees

For a larger full-tree test, this project includes a Paper 1.21.11 datapack at:

```text
C:\minecraft-server\world-flat-trees\datapacks\uniform_trees
```

Its `tree_test:build_grid` function creates a flat `11 x 11` grid containing 121 trees:

- Every trunk base is at the same y-level.
- Every trunk is four oak logs tall.
- Leaves begin at four blocks above the ground, above normal walking height.
- Trees are spaced 10 blocks apart in both directions.
- Leaves are persistent, so they do not decay.
- The function clears a 110 x 110 area around the placement center.

Stand in the center of the desired grid, then run:

```text
/reload
/execute at coolster_365 run function tree_test:build_grid
```

Run the second command only while standing in the flat test world. It replaces terrain and clears blocks in the build area. The generated tree trunks share the same ground height, and the elevated leaves leave open walking space between the trunks for Mineflayer pathfinding.

## Prepare the players and bots

After both framework bots have spawned, run these operator commands while `coolster_365` is in the desired starting location:

```text
/tp LangChain coolster_365
/tp LangGraph coolster_365
/give @a minecraft:diamond_axe
/time set day
```

The `/give @a` command gives a diamond axe to every connected player and bot. Run the teleport commands after each bot has joined; offline or disconnected players cannot be teleported.
