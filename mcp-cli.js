#!/usr/bin/env node
// mcp-cli.js — minimal local MCP CLI
// Usage examples:
//   node mcp-cli.js list
//   node mcp-cli.js run fetchGmail --count 3 --q "in:inbox category:primary"

const fs = require("fs");
const path = require("path");
require("dotenv").config(); // load .env if present

function parseArgs(argv) {
  const args = argv.slice(2);
  const cmd = args[0];
  const rest = args.slice(1);
  const flags = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const key = a.replace(/^--/, "");
      const val = rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[++i] : true;
      flags[key] = val;
    } else {
      positional.push(a);
    }
  }
  return { cmd, positional, flags };
}

function loadConfig(fp) {
  const full = path.resolve(fp || "./mcp.local.json");
  if (!fs.existsSync(full)) {
    console.error(`❌ Config not found: ${full}`);
    process.exit(1);
  }
  const cfg = JSON.parse(fs.readFileSync(full, "utf8"));
  if (!cfg.base_url || !Array.isArray(cfg.tools)) {
    console.error("❌ Invalid config: must contain base_url and tools[]");
    process.exit(1);
  }
  return cfg;
}

function findTool(cfg, name) {
  const tool = cfg.tools.find(t => t.name === name);
  if (!tool) {
    console.error(`❌ Tool not found: ${name}`);
    console.log("Available tools:", cfg.tools.map(t => t.name).join(", "));
    process.exit(1);
  }
  return tool;
}

function toQuery(params) {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") usp.set(k, String(v));
  }
  return usp.toString();
}

async function main() {
  const { cmd, positional, flags } = parseArgs(process.argv);
  const cfg = loadConfig(flags.config);
  const base = cfg.base_url.replace(/\/+$/, "");

  if (!cmd || cmd === "help") {
    console.log(`MCP-CLI (local) for ${cfg.name}
Usage:
  node mcp-cli.js list [--config mcp.local.json]
  node mcp-cli.js run <toolName> [--key value ...] [--config mcp.local.json]
`);
    process.exit(0);
  }

  if (cmd === "list") {
    console.log(`Tools in ${cfg.name} (base: ${cfg.base_url})`);
    for (const t of cfg.tools) {
      console.log(`- ${t.name} [${t.method || "GET"}] ${t.path} — ${t.description || ""}`);
      if (t.params) {
        for (const [k, meta] of Object.entries(t.params)) {
          console.log(`    --${k} (default: ${meta.default !== undefined ? meta.default : "none"})`);
        }
      }
    }
    process.exit(0);
  }

  if (cmd === "run") {
    const name = positional[0];
    if (!name) {
      console.error("❌ Missing tool name. Example: node mcp-cli.js run fetchGmail --count 3");
      process.exit(1);
    }
    const tool = findTool(cfg, name);

    // merge defaults + flags
    const input = {};
    if (tool.params) {
      for (const [k, meta] of Object.entries(tool.params)) {
        input[k] = flags[k] !== undefined ? flags[k] : meta.default;
      }
    }

    const pathPart = tool.path.startsWith("/") ? tool.path : `/${tool.path}`;
    const url = new URL(base + pathPart);

    let resp;
    try {
      if ((tool.method || "GET").toUpperCase() === "GET") {
        const qs = toQuery(input);
        if (qs) url.search = qs;
        resp = await fetch(url, { method: "GET" });
      } else {
        resp = await fetch(url, {
          method: tool.method.toUpperCase(),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
      }
      if (!resp.ok) {
        const txt = await resp.text();
        console.error(`❌ ${resp.status} ${resp.statusText}\n${txt}`);
        process.exit(1);
      }
      const data = await resp.json();
      console.log(JSON.stringify(data, null, 2));
    } catch (e) {
      console.error("❌ Request failed:", e.message);
      process.exit(1);
    }
    process.exit(0);
  }

  console.error(`❌ Unknown command: ${cmd}`);
  process.exit(1);
}

main();
