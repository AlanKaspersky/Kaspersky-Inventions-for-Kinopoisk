import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { build } from "esbuild";
import { isRecord } from "../../../source/core/validation.ts";
import { readRuntimePackage, writeRuntimePackage } from "../../runtime-package.ts";

const chromium =
    process.env.CINEMETRICS_CHROMIUM_PATH ??
    (process.platform === "win32"
        ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
        : "/usr/bin/chromium");

async function prepareExtension(path: string): Promise<void> {
    const { manifest, worker, files } = await readRuntimePackage(".");
    await writeRuntimePackage(path, files);
    assert.equal(manifest.permissions, undefined, "No special permission in the production manifest");
    assert(isRecord(manifest.action), "The manifest declares a toolbar action");
    assert.equal(manifest.action.default_popup, undefined, "The toolbar click reaches the options handler");
    const background = manifest.background;
    assert(isRecord(background));
    await writeFile(
        join(path, "manifest.json"),
        JSON.stringify({
            ...manifest,
            permissions: ["debugger"],
            background: { ...background, service_worker: "test-launcher.js" },
        }),
    );
    await writeFile(
        join(path, "test-runner.html"),
        '<!doctype html><script type="module" src="test-runner.js"></script>',
    );
    const shared = {
        bundle: true,
        format: "esm",
        platform: "browser",
        target: "chrome120",
    } as const;
    await Promise.all([
        build({ ...shared, entryPoints: ["tools/tests/browser/runner.ts"], outfile: join(path, "test-runner.js") }),
        build({
            ...shared,
            entryPoints: ["tools/tests/browser/launcher.ts"],
            outfile: join(path, "test-launcher.js"),
            banner: { js: `import ${JSON.stringify("./" + worker)};` },
        }),
    ]);
}

function runBrowser(directory: string, extension: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
        const child = spawn(
            chromium,
            [
                "--headless=new",
                "--enable-logging=stderr",
                "--log-level=0",
                "--disable-background-networking",
                "--disable-component-update",
                "--no-first-run",
                "--disable-background-timer-throttling",
                "--host-resolver-rules=MAP * ~NOTFOUND",
                `--user-data-dir=${join(directory, "profile")}`,
                `--load-extension=${extension}`,
                "about:blank",
            ],
            { stdio: ["ignore", "ignore", "pipe"], windowsHide: true },
        );
        let tail = "";
        let outcome: unknown;
        const timeout = setTimeout(() => {
            child.kill();
            reject(new Error(`Browser test timed out.\n${tail}`));
        }, 35000);
        child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
            tail = (tail + chunk).slice(-12000);
            const encoded = /CINEMETRICS_BROWSER_RESULT:([^\s"]+)"/.exec(tail)?.[1];
            if (encoded) {
                try {
                    outcome = JSON.parse(decodeURIComponent(encoded)) as unknown;
                } catch (error) {
                    reject(error);
                }
                child.kill();
            }
        });
        child.once("error", (error) => {
            clearTimeout(timeout);
            reject(error);
        });
        child.once("close", (code) => {
            clearTimeout(timeout);
            if (outcome !== undefined) resolve(outcome);
            else reject(new Error(`Chromium stopped before reporting results (${code}).\n${tail}`));
        });
    });
}

test("loads the unpacked extension in Chromium and verifies the core flows", { timeout: 50000 }, async (t) => {
    await access(chromium);
    const temp = await realpath(tmpdir());
    const directory = await mkdtemp(join(temp, "cinemetrics-test-"));
    const extension = join(directory, "extension");
    t.after(async () => {
        const target = await realpath(directory);
        assert.equal(dirname(target), temp, "Cleanup is restricted to the generated test directory");
        assert(relative(temp, target).startsWith("cinemetrics-test-"));
        await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    });
    await prepareExtension(extension);
    const response = await runBrowser(directory, extension);
    assert(isRecord(response), "Invalid browser test result");
    assert.equal(response.error, undefined);
    assert.deepEqual(response.results, [
        "IndexedDB transactions, isolation and persistence",
        "MV3 messaging, SPA lifecycle, profile resolution and options",
    ]);
});
