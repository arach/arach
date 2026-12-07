import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildPlugins,
  deployManifest,
  inspectHosts,
  loadManifest,
  normalizeHost,
  planHermesMcpConfig,
  planJsonMcpServerEntry,
  planZedMcpConfig,
  registerServer,
  scaffoldProject,
  type ShipManifest,
} from "./mcp-ship.ts";

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe("mcp-ship", () => {
  test("normalizeHost resolves aliases and rejects unknown hosts", () => {
    expect(normalizeHost("agy")).toBe("antigravity");
    expect(normalizeHost("t3-code")).toBe("t3");
    expect(normalizeHost("claude-code")).toBe("claude");
    expect(normalizeHost("hermes")).toBe("hermes");
    expect(() => normalizeHost("not-a-host")).toThrow(/Unknown host/);
  });

  test("scaffoldProject + buildPlugins generates all 8 ADE bundles with UI vs CLI env split", () => {
    const repo = makeTempDir("mcp-ship-repo-");
    try {
      const init = scaffoldProject({ cwd: repo, id: "lattices", name: "Lattices", command: "lats" });
      expect(existsSync(init.manifestPath)).toBe(true);

      const { manifest, baseDir } = loadManifest(init.manifestPath);
      const custom: ShipManifest = {
        ...manifest,
        server: {
          name: "lattices",
          transport: "stdio",
          command: "lats",
          args: ["mcp"],
          env: { LATTICES_MODE: "local" },
          uiEnv: { LATTICES_MCP_UI: "1" },
          cliEnv: { LATTICES_MCP_UI: "0" },
        },
        hosted: {
          name: "lattices-cloud",
          transport: "http",
          url: "https://mcp.lattices.dev/mcp",
        },
      };

      const built = buildPlugins(custom, baseDir);
      expect(built.targets).toEqual([
        "antigravity",
        "claude-code",
        "claude-desktop",
        "t3-code",
        "cursor",
        "codex",
        "opencode",
        "hermes",
      ]);

      // UI-capable hosts get uiEnv
      const agy = JSON.parse(readFileSync(join(built.outputRoot, "antigravity/mcp_config.json"), "utf8"));
      expect(agy.mcpServers.lattices.env).toEqual({ LATTICES_MODE: "local", LATTICES_MCP_UI: "1" });
      expect(agy.mcpServers["lattices-cloud"].url).toBe("https://mcp.lattices.dev/mcp");

      const desktop = JSON.parse(readFileSync(join(built.outputRoot, "claude-desktop/manifest.json"), "utf8"));
      expect(desktop.manifest_version).toBe("0.3");
      expect(desktop.server.mcp_config.env.LATTICES_MCP_UI).toBe("1");

      const t3 = JSON.parse(readFileSync(join(built.outputRoot, "t3-code/settings.json"), "utf8"));
      expect(t3.mcpServers.lattices.env.LATTICES_MCP_UI).toBe("1");
      expect(existsSync(join(built.outputRoot, "t3-code/skills/lattices/SKILL.md"))).toBe(true);

      const cursor = JSON.parse(readFileSync(join(built.outputRoot, "cursor/mcp.json"), "utf8"));
      expect(cursor.mcpServers.lattices.env.LATTICES_MCP_UI).toBe("1");
      expect(existsSync(join(built.outputRoot, "cursor/.cursor/rules/lattices.mdc"))).toBe(true);

      // CLI hosts get cliEnv
      const codexToml = readFileSync(join(built.outputRoot, "codex/config.toml"), "utf8");
      expect(codexToml).toContain('LATTICES_MCP_UI = "0"');

      const oc = JSON.parse(readFileSync(join(built.outputRoot, "opencode/opencode.json"), "utf8"));
      expect(oc.mcp.lattices.type).toBe("local");
      expect(oc.mcp.lattices.command).toEqual(["lats", "mcp"]);
      expect(oc.mcp.lattices.environment.LATTICES_MCP_UI).toBe("0");
      expect(oc.mcp["lattices-cloud"].type).toBe("remote");

      const hermes = readFileSync(join(built.outputRoot, "hermes/config.yaml"), "utf8");
      expect(hermes).toContain('command: "lats"');
      expect(hermes).toContain('LATTICES_MCP_UI: "0"');

      const index = JSON.parse(readFileSync(join(built.outputRoot, "manifest.index.json"), "utf8"));
      expect(index.targets).toHaveLength(8);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  test("planners handle idempotency, conflict detection, force override, and comment preservation", () => {
    // JSON planner
    const initial = JSON.stringify({ mcpServers: { other: { command: "x" } } }, null, 2);
    const added = planJsonMcpServerEntry(initial, {
      rootKey: "mcpServers",
      serverName: "demo",
      entry: { command: "demo", args: ["mcp"] },
    });
    expect(added.status).toBe("updated");
    const same = planJsonMcpServerEntry(added.content!, {
      rootKey: "mcpServers",
      serverName: "demo",
      entry: { command: "demo", args: ["mcp"] },
    });
    expect(same.status).toBe("unchanged");
    const conflict = planJsonMcpServerEntry(added.content!, {
      rootKey: "mcpServers",
      serverName: "demo",
      entry: { command: "demo-v2", args: ["mcp"] },
    });
    expect(conflict.status).toBe("conflict");
    const forced = planJsonMcpServerEntry(added.content!, {
      rootKey: "mcpServers",
      serverName: "demo",
      entry: { command: "demo-v2", args: ["mcp"] },
      force: true,
    });
    expect(forced.status).toBe("updated");
    expect(forced.content).toContain('"other"');
    expect(forced.content).toContain('"demo-v2"');

    // Hermes YAML planner
    const yamlInitial = "# Personal Hermes config\nmodel: claude-opus\n";
    const yamlAdded = planHermesMcpConfig(yamlInitial, {
      serverName: "demo",
      spec: { name: "demo", command: "demo", args: ["mcp"] },
      envForHost: { FOO: "bar" },
    });
    expect(yamlAdded.status).toBe("updated");
    expect(yamlAdded.content).toContain("# Personal Hermes config");
    expect(yamlAdded.content).toContain("model: claude-opus");
    expect(yamlAdded.content).toContain('command: "demo"');
    const yamlSame = planHermesMcpConfig(yamlAdded.content!, {
      serverName: "demo",
      spec: { name: "demo", command: "demo", args: ["mcp"] },
      envForHost: { FOO: "bar" },
    });
    expect(yamlSame.status).toBe("unchanged");
    const yamlConflict = planHermesMcpConfig(yamlAdded.content!, {
      serverName: "demo",
      spec: { name: "demo", command: "demo2", args: ["mcp"] },
      envForHost: {},
    });
    expect(yamlConflict.status).toBe("conflict");

    // Zed JSONC planner preserves comments
    const zedInitial = '{\n  // My theme\n  "theme": "One Dark"\n}\n';
    const zedAdded = planZedMcpConfig(zedInitial, {
      serverName: "demo",
      entry: { command: { path: "demo", args: ["mcp"] } },
    });
    expect(zedAdded.status).toBe("updated");
    expect(zedAdded.content).toContain("// My theme");
    expect(zedAdded.content).toContain('"context_servers"');
    const zedSame = planZedMcpConfig(zedAdded.content!, {
      serverName: "demo",
      entry: { command: { path: "demo", args: ["mcp"] } },
    });
    expect(zedSame.status).toBe("unchanged");
  });

  test("deployManifest syncs plugins, skills, and MCP configs cleanly into an isolated HOME", () => {
    const repo = makeTempDir("mcp-ship-deploy-repo-");
    const fakeHome = makeTempDir("mcp-ship-deploy-home-");
    const fakeBinDir = join(fakeHome, "bin");
    try {
      mkdirSync(fakeBinDir, { recursive: true });
      writeFileSync(join(fakeBinDir, "codex"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      writeFileSync(join(fakeBinDir, "claude"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });

      // Seed detected host directories
      mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
      mkdirSync(join(fakeHome, "Library", "Application Support", "Claude"), { recursive: true });
      mkdirSync(join(fakeHome, ".t3", "userdata"), { recursive: true });
      writeFileSync(join(fakeHome, ".t3", "userdata", "settings.json"), '{"theme":"dark"}\n', "utf8");
      mkdirSync(join(fakeHome, ".cursor"), { recursive: true });
      mkdirSync(join(fakeHome, ".config", "opencode"), { recursive: true });
      mkdirSync(join(fakeHome, ".hermes"), { recursive: true });
      writeFileSync(join(fakeHome, ".hermes", "config.yaml"), "# Keep me\nmodel: sonnet\n", "utf8");
      mkdirSync(join(fakeHome, ".config", "zed"), { recursive: true });

      const init = scaffoldProject({ cwd: repo, id: "dewey", name: "Dewey", command: "dewey" });
      const { manifest, baseDir } = loadManifest(init.manifestPath);
      const env: NodeJS.ProcessEnv = {
        HOME: fakeHome,
        XDG_CONFIG_HOME: join(fakeHome, ".config"),
        PATH: fakeBinDir,
      };

      const cliCalls: Array<[string, string[]]> = [];
      const actions = deployManifest({
        manifest,
        baseDir,
        env,
        platform: "darwin",
        run: (command, args) => {
          cliCalls.push([command, args]);
          if (args[0] === "mcp" && args[1] === "get") {
            return { status: 1, stdout: "", stderr: "not found" };
          }
          return { status: 0, stdout: "ok", stderr: "" };
        },
      });

      expect(actions.every((a) => a.status === "installed")).toBe(true);
      expect(existsSync(join(fakeHome, ".gemini/config/plugins/dewey-antigravity/plugin.json"))).toBe(true);
      expect(existsSync(join(fakeHome, ".t3/skills/dewey/SKILL.md"))).toBe(true);
      expect(existsSync(join(fakeHome, ".cursor/skills/dewey/SKILL.md"))).toBe(true);
      expect(existsSync(join(fakeHome, ".config/opencode/skills/dewey/SKILL.md"))).toBe(true);
      expect(existsSync(join(fakeHome, ".hermes/skills/dewey/SKILL.md"))).toBe(true);
      expect(existsSync(join(fakeHome, ".t3/userdata/settings.json.mcp-ship-backup"))).toBe(true);

      const t3Saved = JSON.parse(readFileSync(join(fakeHome, ".t3/userdata/settings.json"), "utf8"));
      expect(t3Saved.theme).toBe("dark");
      expect(t3Saved.mcpServers.dewey.command).toBe("dewey");

      const desktopSaved = JSON.parse(
        readFileSync(join(fakeHome, "Library/Application Support/Claude/claude_desktop_config.json"), "utf8"),
      );
      expect(desktopSaved.mcpServers.dewey.command).toBe("dewey");

      const ocSaved = JSON.parse(readFileSync(join(fakeHome, ".config/opencode/opencode.json"), "utf8"));
      expect(ocSaved.mcp.dewey.command).toEqual(["dewey", "mcp"]);

      const hermesSaved = readFileSync(join(fakeHome, ".hermes/config.yaml"), "utf8");
      expect(hermesSaved).toContain("# Keep me");
      expect(hermesSaved).toContain('command: "dewey"');

      expect(cliCalls.some(([cmd, args]) => cmd.endsWith("codex") && args[1] === "add")).toBe(true);
      expect(cliCalls.some(([cmd, args]) => cmd.endsWith("claude") && args[1] === "add")).toBe(true);

      // inspectHosts picks up the deployed entries
      const inspected = inspectHosts(env, "darwin");
      const t3Info = inspected.find((h) => h.host === "t3")!;
      expect(t3Info.detected).toBe(true);
      expect(t3Info.configuredServers).toEqual(["dewey"]);
      const agyInfo = inspected.find((h) => h.host === "antigravity")!;
      expect(agyInfo.configuredServers).toContain("dewey-antigravity");
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  test("registerServer supports ad-hoc HTTP MCP servers across detected hosts without a manifest", () => {
    const fakeHome = makeTempDir("mcp-ship-adhoc-");
    try {
      mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
      mkdirSync(join(fakeHome, ".t3", "userdata"), { recursive: true });
      mkdirSync(join(fakeHome, ".config", "opencode"), { recursive: true });
      const env: NodeJS.ProcessEnv = {
        HOME: fakeHome,
        XDG_CONFIG_HOME: join(fakeHome, ".config"),
        PATH: "",
      };

      const reports = registerServer({
        spec: { name: "linear", transport: "http", url: "https://mcp.linear.app/mcp" },
        env,
        platform: "darwin",
      });

      expect(reports.map((r) => r.host).sort()).toEqual(["antigravity", "opencode", "t3"]);
      expect(reports.every((r) => r.status === "installed")).toBe(true);
      expect(existsSync(join(fakeHome, ".gemini/config/plugins/linear/plugin.json"))).toBe(true);
      const oc = JSON.parse(readFileSync(join(fakeHome, ".config/opencode/opencode.json"), "utf8"));
      expect(oc.mcp.linear.type).toBe("remote");
      expect(oc.mcp.linear.url).toBe("https://mcp.linear.app/mcp");
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});
