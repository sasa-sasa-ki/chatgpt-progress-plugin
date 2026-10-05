import { readFile, writeFile } from "node:fs/promises";

const path = "plugin/.app.json";
const alias = "progress";
const runtimePattern = /^asdk_app_[A-Za-z0-9][A-Za-z0-9_-]*$/;
const chatgptPattern = /^plugin_(asdk_app_[A-Za-z0-9][A-Za-z0-9_-]*)$/;

function normalize(value) {
  if (runtimePattern.test(value)) return value;
  const match = value.match(chatgptPattern);
  if (match) return match[1];
  throw new Error(
    "Progress App id must be plugin_asdk_app_... or asdk_app_.... " +
      "Do not pass a URL, credential, or guessed id.",
  );
}

const argument = process.argv[2];
if (!argument || process.argv.length !== 3) {
  console.error(
    "Usage: npm run bind:app -- <plugin_asdk_app_...|asdk_app_...>\n" +
      "       npm run bind:app -- --clear",
  );
  process.exitCode = 1;
} else {
  JSON.parse(await readFile(path, "utf8"));

  const apps =
    argument === "--clear"
      ? {}
      : {
          [alias]: {
            id: normalize(argument),
            required: true,
          },
        };

  await writeFile(path, JSON.stringify({ apps }, null, 2) + "\n", "utf8");

  console.log(
    argument === "--clear"
      ? "Progress App binding cleared."
      : `Progress App binding written: ${alias} -> ${apps[alias].id}`,
  );
}
