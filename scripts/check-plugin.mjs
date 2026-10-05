import { access, readFile } from "node:fs/promises";

const releaseMode = process.argv.includes("--release");
const fail = (message) => {
  throw new Error(message);
};

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    fail(`${path} is not valid JSON: ${error.message}`);
  }
}

async function assertAbsent(path) {
  try {
    await access(path);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  fail(`${path} must not exist`);
}

const root = await readJson("plugin/plugin.json");
const codex = await readJson("plugin/.codex-plugin/plugin.json");
const app = await readJson("plugin/.app.json");
const pkg = await readJson("package.json");

if (root?.extensions?.["com.openai"]?.apps !== "./.app.json") {
  fail("plugin/plugin.json must reference ./.app.json");
}
if (codex.apps !== "./.app.json") {
  fail("plugin/.codex-plugin/plugin.json must reference ./.app.json");
}
if (root.version !== codex.version || root.version !== pkg.version) {
  fail("plugin manifests and root package.json versions must match");
}
if (
  root?.extensions?.["com.openai"]?.mcpServers !== undefined ||
  codex.mcpServers !== undefined
) {
  fail("Progress Plugin must not declare mcpServers");
}
if (
  !app ||
  typeof app !== "object" ||
  Array.isArray(app) ||
  !app.apps ||
  typeof app.apps !== "object" ||
  Array.isArray(app.apps)
) {
  fail("plugin/.app.json must contain an apps object");
}

const entries = Object.entries(app.apps);
if (entries.length > 1) fail("Progress Plugin may bind only one App");
if (releaseMode && entries.length !== 1) {
  fail("release validation requires one verified Progress App binding");
}

const idPattern = /^asdk_app_[A-Za-z0-9][A-Za-z0-9_-]*$/;
for (const [appAlias, value] of entries) {
  if (appAlias !== "progress") fail('App alias must be "progress"');
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail("Progress App binding must be an object");
  }
  if (typeof value.id !== "string" || !idPattern.test(value.id)) {
    fail("Progress App id must be asdk_app_...");
  }
  if (value.required !== true) fail("Progress App binding must be required");
  for (const key of [
    "url",
    "endpoint",
    "mcp",
    "mcpServer",
    "mcpServers",
    "token",
    "secret",
  ]) {
    if (value[key] !== undefined) {
      fail(`Progress App binding must not contain ${key}`);
    }
  }
}

await assertAbsent("plugin/mcp.json");
await assertAbsent("plugin/.mcp.json");

const skill = (await readFile("plugin/skills/progress/SKILL.md", "utf8"))
  .replace(/\r\n?/g, "\n");
if (!skill.startsWith("---\n") || !skill.includes("\nname: progress\n")) {
  fail("Progress skill frontmatter is invalid");
}

console.log(
  releaseMode
    ? "progress-plugin release check: ok"
    : "progress-plugin package check: ok",
);
