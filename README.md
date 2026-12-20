# Minecraft LangChain vs LangGraph

A local Minecraft comparison project using Mineflayer, MCP, LangChain, and LangGraph.

Two remote bots run the same wood-gathering mission:

- `LangChain`: implicit LangChain tool-calling loop
- `LangGraph`: explicit state graph with model and tool nodes

The image and recording workflow should show both bots in the same Minecraft world.

<p align="center">
  <img src="docs/assets/image.png" alt="LangChain and LangGraph bots in Minecraft" width="720">
</p>

## Architecture

The AI model never controls Minecraft directly. The runner can inspect the world and move the bot only by calling the tools exposed through MCP.

```mermaid
flowchart LR
    LC[LangChain runner] -->|stdio MCP calls| LCMCP[MCP server process]
    LG[LangGraph runner] -->|stdio MCP calls| LGMCP[MCP server process]
    LCMCP --> LCC[Mineflayer controller]
    LGMCP --> LGC[Mineflayer controller]
    LCC -->|Minecraft protocol| Paper[Paper server]
    LGC -->|Minecraft protocol| Paper
    LC --> Model[OpenAI model]
    LG --> Model
```

The runners are executed separately. Each runner starts a new `src/mcp-server.js` child process over standard input/output, creates a Mineflayer controller, and joins Paper using its configured bot username. The MCP server and controller implementation are shared in source code, but the LangChain and LangGraph runs do not share one live bot process.

This separation is intentional:

- `src/langchain-agent.mjs` and `src/langgraph-agent.mjs` decide what to do next.
- `src/mcp-server.js` validates tool inputs and delegates tool calls to the controller.
- `src/minecraft-controller.js` performs navigation, block scanning, breaking, pickup, and inventory access with Mineflayer.
- Paper holds the Minecraft world and receives normal Minecraft player actions from each bot.

Both frameworks discover the same MCP tools:

- `get_position`: return the bot's current coordinates and orientation.
- `get_inventory`: return the items and quantities currently held by the bot.
- `scan_area`: inspect nearby non-air blocks around the bot.
- `find_wood`: return the lower coordinates of nearby tree trunks.
- `move`: walk or strafe for a limited duration.
- `move_to`: pathfind to a walkable side of an absolute target coordinate.
- `jump`: make a short jump while moving or standing.
- `place_block`: place an allowed block from the bot's inventory.
- `break_block`: break a reachable wood log and attempt to collect its drop.
- `stop_movement`: cancel Mineflayer movement and pathfinding.
- `chat`: send a short in-game message.

The model chooses tools and arguments from these descriptions. The MCP server returns JSON text for successful calls and marked error results for rejected or failed actions.

## Setup

Copy the environment template:

```powershell
Copy-Item .env.example .env
npm install
```

Set these values in `.env`:

```env
MINECRAFT_HOST=127.0.0.1
MINECRAFT_PORT=25565
MINECRAFT_AUTH=offline
LANGCHAIN_BOT_USERNAME=LangChain
LANGGRAPH_BOT_USERNAME=LangGraph
OPENAI_API_KEY=your-new-key
OPENAI_MODEL=gpt-4.1-mini
MAX_AI_CALLS=100
MAX_TOOL_CALLS=300
MAX_MISSION_SECONDS=300
```

Use a newly rotated OpenAI key. Never commit `.env`.

For a separate flat world and arena setup, follow [WORLD_SETUP.md](WORLD_SETUP.md).

## Run separately

Stop any direct `npm start` bot before starting a framework runner.

Open a terminal for LangChain:

```powershell
npm run langchain -- --wait-before-mission --duration 300 "Continuously find, collect, and verify nearby wood until the five-minute timer expires. Reassess and choose a new log after each collection."
```

After the LangChain run finishes, open another terminal for LangGraph:

```powershell
npm run langgraph -- --wait-before-mission --duration 300 "Continuously find, collect, and verify nearby wood until the five-minute timer expires. Reassess and choose a new log after each collection."
```

## Place the bots

1. Start Paper and join the flat test world.
2. Run the LangChain command and wait for `LangChain is spawned and waiting`.
3. Teleport `LangChain` beside your character:

```text
/tp LangChain ~2 ~ ~
```

4. Press Enter in the LangChain terminal to start the mission.
5. After the run ends, run the LangGraph command in the same world.
6. Wait for `LangGraph is spawned and waiting`, teleport it beside you, and press Enter.

## How the framework modes work

Both runners use the same OpenAI model, mission text, starting controls, MCP tools, AI/tool limits, and mission timer. Their main difference is who controls the model/tool loop: the LangChain agent abstraction or an explicit LangGraph state graph.

### LangChain

LangChain creates the runner with `createAgent`, gives it the MCP tools, and supplies a system prompt for continuous wood collection. The agent manages the internal tool-calling cycle:

```mermaid
flowchart LR
    Mission[Mission prompt] --> Model[OpenAI model]
    Model -->|Requests tool calls| Tools[LangChain executes MCP tools]
    Tools --> Results[Tool JSON or error result]
    Results --> Model
    Model -->|No tool call or final response| RoundEnd[Agent invocation ends]
```

A normal collection cycle is:

1. Call `find_wood` for nearby lower-trunk coordinates.
2. Call `move_to` with the selected absolute log coordinate.
3. Wait for navigation to finish, including automatic alternate-side and stuck-recovery attempts.
4. Call `break_block` after the bot is within reach.
5. The controller detects the dropped item, approaches it, and waits for pickup.
6. Call `get_inventory` to verify that the log count increased.
7. Search for another log.

If the model stops with a final response after one log, the outer runner starts another agent invocation with a continuation prompt. It can perform up to 12 collection rounds, while the mission timer and configured call limits still apply. This prevents a normal final answer from ending the five-minute mission early.

### LangGraph

LangGraph builds a `StateGraph` whose state is a message history. The `model` node invokes the OpenAI model with the MCP tools bound to it. A router examines the final model message: tool calls go to the `tools` node, while a response without tool calls goes to `END`.

```mermaid
flowchart LR
    START --> Model[Model node]
    Model -->|Message has tool calls| Tools[ToolNode executes MCP tools]
    Tools -->|Tool results added to messages| Model
    Model -->|No tool calls| END
```

The graph therefore exposes the loop directly: model decision, tool execution, updated state, and model decision again. LangGraph preserves the same message state while moving through those nodes. When the graph reaches `END`, the outer runner uses the same up-to-12-round continuation logic as LangChain so a single completed graph invocation does not necessarily finish the whole mission.

### Shared mission lifecycle

The framework runners perform the same outer lifecycle:

1. Load `.env` and parse the mission text and optional duration.
2. Discover the same MCP tools from the child server process.
3. Optionally wait for `--wait-before-mission` so the human can teleport the bot into position.
4. Read the bot's starting inventory.
5. Start the mission timer and perform collection rounds.
6. Stop pathfinding if the timer expires.
7. Read the ending inventory.
8. Print a run summary and append the result to `evaluation/experiment-results.csv`.

The model is instructed not to report collection as successful until inventory verification confirms an increase. `MAX_AI_CALLS`, `MAX_TOOL_CALLS`, and `MAX_MISSION_SECONDS` constrain the run, while `--duration` can select a shorter mission within the allowed 1–300 second range.

## Recording

Record each framework separately:

- Minecraft Game Capture
- Framework terminal Window Capture
- Same mission text
- Same starting position
- Same 300-second duration
- Same AI/tool limits
- Same flat world and log layout

Save timing, inventory, token, and tool counts in [evaluation/experiment-results.csv](evaluation/experiment-results.csv).

## Commands

```powershell
npm run check
npm start
```

The AI model key belongs only in `.env`. Rotate any key that was previously exposed, and never add it to README, terminal screenshots, or commits.
