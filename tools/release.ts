import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { readRuntimePackage, writeRuntimePackage } from "./runtime-package.ts";

const windows = process.platform === "win32";
const root = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const { version, files } = await readRuntimePackage(root);
const releases = join(root, "release");
const filename = `Kinopoisk Kaspersky's Inventions-${version}.zip`;
const destination = join(releases, filename);

function runArchiveTool(command: string, args: string[], cwd = root): Buffer {
    return execFileSync(command, args, { cwd, windowsHide: true });
}

function archiveMatches(path: string): boolean {
    const listing = windows ? runArchiveTool("tar.exe", ["-tf", path]) : runArchiveTool("unzip", ["-Z1", path]);
    const names = listing.toString("utf8").trim().split(/\r?\n/);
    if (names.length !== files.size || new Set(names).size !== files.size) return false;
    for (const name of names) {
        const expected = files.get(name);
        if (!expected) return false;
        const actual = windows
            ? runArchiveTool("tar.exe", ["-xOf", path, "--", name])
            : runArchiveTool("unzip", ["-p", path, name]);
        if (!expected.equals(actual)) return false;
    }
    return true;
}

await mkdir(releases, { recursive: true });
if ((await realpath(releases)) !== releases) throw new Error("Release directory must be directly inside the project");
const scratch = await mkdtemp(join(releases, ".stage-"));
try {
    const extension = join(scratch, "extension");
    const candidate = join(scratch, filename);
    await writeRuntimePackage(extension, files);
    const entries = [...files.keys()];
    if (windows) runArchiveTool("tar.exe", ["-caf", candidate, "--", ...entries], extension);
    else runArchiveTool("zip", ["-q", candidate, ...entries], extension);
    if (!archiveMatches(candidate)) throw new Error(`ZIP verification failed: ${filename}`);

    try {
        await copyFile(candidate, destination, constants.COPYFILE_EXCL);
        console.log(`Created ${relative(root, destination)}`);
    } catch (error) {
        if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
        if (!archiveMatches(destination)) {
            throw new Error(
                `Release ${version} already exists with different contents. Update the version in manifest.json.`,
            );
        }
        console.log(`Verified existing ${relative(root, destination)}`);
    }
} finally {
    const resolved = await realpath(scratch);
    if (dirname(resolved) !== releases || !relative(releases, resolved).startsWith(".stage-")) {
        throw new Error("Unexpected release staging path");
    }
    await rm(resolved, { recursive: true, force: true });
}
