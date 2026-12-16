import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mappings = [
  ["index.js", "index-script.html"],
  ["map.js", "map-script.html"],
  ["map-geo.js", "map-geo-script.html"],
  ["map-render.js", "map-render-script.html"],
  ["map-routing.js", "map-routing-script.html"],
  ["map-ui.js", "map-ui-script.html"],
  ["briefing3d.js", "briefing3d-script.html"],
];

const changed = [];
for (const [sourceName, wrapperName] of mappings) {
  const source = await readFile(path.join(projectRoot, sourceName), "utf8");
  const wrapper = "<script>\n" + source + "\n</script>\n";
  const wrapperPath = path.join(projectRoot, wrapperName);
  let current = "";
  try {
    current = await readFile(wrapperPath, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (current !== wrapper) {
    await writeFile(wrapperPath, wrapper, "utf8");
    changed.push(wrapperName);
  }
}

console.log(changed.length
  ? "Synchronized GAS wrappers: " + changed.join(", ")
  : "GAS wrappers already match their browser sources.");
