# Minecraft LangChain vs LangGraph

A local Minecraft comparison project using Mineflayer, MCP, LangChain, and LangGraph.

Two remote bots run the same wood-gathering mission:

- `LangChain`: implicit LangChain tool-calling loop
- `LangGraph`: explicit state graph with model and tool nodes

The image and recording workflow should show both bots in the same Minecraft world.

<p align="center">
  <img src="docs/assets/two-bots.png" alt="LangChain and LangGraph bots in Minecraft" width="720">
</p>

## Architecture

```mermaid
flowchart LR
    Minecraft[Minecraft Java / Paper] <--> LangChain[LangChain bot]
    Minecraft <--> LangGraph[LangGraph bot]
    LangChain <--> MCP[Shared MCP server]
    LangGraph <--> MCP
    MCP <--> Controller[Mineflayer controller]
```

Both frameworks discover the same MCP tools:

- `get_position`
- `get_inventory`
- `scan_area`
- `find_wood`
- `move`
- `move_to`
- `jump`
- `place_block`
- `break_block`
- `stop_movement`
- `chat`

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

### LangChain

LangChain uses `createAgent` with an implicit tool-calling loop:

```text
model -> tool call -> tool result -> model -> next tool call -> final result
```

It decides the next action repeatedly until it reaches a final answer, call limit, or 300-second mission timeout.

### LangGraph

LangGraph uses an explicit state graph:

```mermaid
flowchart LR
    START[Start] --> Model[Model node]
    Model -->|Tool call| Tools[Tool node]
    Tools --> Model
    Model -->|No tool call| Verify[Inventory and result]
    Verify --> END[End]
```

It can loop through model and tool nodes while preserving graph state. LangGraph differs from LangChain by making nodes, edges, and routing explicit.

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
