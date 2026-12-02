import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import type { BuildOptions } from "esbuild";

const root = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const output = join(root, "dist");
const shared = {
  absWorkingDir: root,
  outdir: output,
  target: "chrome120",
  platform: "browser",
  bundle: true,
  write: false,
  legalComments: "none",
} satisfies BuildOptions;

const licenses = await Promise.all(["parse5", "entities"].map(async (name) => {
  const license = await readFile(join(root, "node_modules", name, "LICENSE"), "utf8");
  return `${name}\n${license.trim()}`;
}));

const [content, extension] = await Promise.all([
  build({
    ...shared,
    entryPoints: { content: "source/modules/content.ts" },
    format: "iife",
    loader: { ".css": "text" },
    banner: { js: `/*!\n${licenses.join("\n\n")}\n*/` },
  }),
  build({
    ...shared,
    entryPoints: { background: "source/modules/background.ts", options: "source/modules/options.ts" },
    format: "esm",
  }),
]);

const existingPath = await realpath(output).catch((error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return output;
  throw error;
});
if (existingPath !== output || dirname(output) !== root) {
  throw new Error("Build directory must be directly inside the project");
}
const files = [...content.outputFiles, ...extension.outputFiles];
if (files.some((file) => dirname(file.path) !== output)) throw new Error("Unexpected output path");
await rm(output, { recursive: true, force: true });
await mkdir(output);
await Promise.all(files.map((file) => writeFile(file.path, file.contents)));
console.log(`Built ${files.length} files in ${relative(root, output)}/`);
