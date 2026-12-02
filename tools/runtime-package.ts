import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { isRecord } from "../source/core/validation.ts";

const OPTIONS_ASSETS = ["dist/options.js", "styles/options.css"];
const PNG_SIGNATURE = "89504e470d0a1a0a";

interface RuntimePackage {
    manifest: Record<string, unknown>;
    version: string;
    worker: string;
    files: Map<string, Buffer>;
}

function packagePath(value: unknown, directory: string, extension: string): string {
    if (typeof value !== "string" ||
        !value.startsWith(directory + "/") || !value.endsWith(extension) ||
        value.split("/").some((part) => !/^[\w.-]+$/.test(part) || part === "." || part === "..")) {
        throw new Error(`Invalid package path in ${directory}: ${String(value)}`);
    }
    return value;
}

function validVersion(value: unknown): value is string {
    if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){0,3}$/.test(value)) {
        return false;
    }
    const parts = value.split(".").map(Number);
    return parts.some((part) => part > 0) && parts.every((part) => part <= 65535);
}

export async function readRuntimePackage(directory: string): Promise<RuntimePackage> {
    const root = await realpath(directory);
    async function read(name: string): Promise<Buffer> {
        const path = await realpath(join(root, name));
        const location = relative(root, path);
        if (isAbsolute(location) || location === ".." || location.startsWith(".." + sep)) {
            throw new Error(`Package file escapes the project root: ${name}`);
        }
        const bytes = await readFile(path);
        if (!bytes.length) throw new Error(`Package file is empty: ${name}`);
        return bytes;
    }

    const manifestBytes = await read("manifest.json");
    const manifest: unknown = JSON.parse(manifestBytes.toString("utf8"));
    if (!isRecord(manifest) || manifest.manifest_version !== 3 || !validVersion(manifest.version) ||
        !isRecord(manifest.background) || !isRecord(manifest.options_ui) ||
        !Array.isArray(manifest.content_scripts) || !isRecord(manifest.icons)) {
        throw new Error("Invalid root manifest for a Chromium release");
    }

    const worker = packagePath(manifest.background.service_worker, "dist", ".js");
    const options = packagePath(manifest.options_ui.page, "templates", ".html");
    const names = new Set([worker, options, ...OPTIONS_ASSETS]);
    for (const script of manifest.content_scripts as unknown[]) {
        if (!isRecord(script)) throw new Error("Invalid content_scripts entry");
        for (const [key, folder, extension] of [["js", "dist", ".js"], ["css", "styles", ".css"]] as const) {
            const paths = script[key];
            if (paths === undefined) continue;
            if (!Array.isArray(paths)) throw new Error(`Invalid content_scripts.${key}`);
            for (const path of paths as unknown[]) names.add(packagePath(path, folder, extension));
        }
    }

    const iconSizes = new Map<string, number>();
    for (const size of [16, 32, 48, 128]) {
        if (!Object.hasOwn(manifest.icons, size)) throw new Error(`Missing ${size}px icon`);
    }
    for (const [key, value] of Object.entries(manifest.icons)) {
        const size = Number(key);
        if (!Number.isSafeInteger(size) || size <= 0 || String(size) !== key) {
            throw new Error(`Invalid icon size: ${key}`);
        }
        const icon = packagePath(value, "assets/icons", ".png");
        const previousSize = iconSizes.get(icon);
        if (previousSize !== undefined && previousSize !== size) {
            throw new Error(`Icon is declared for different sizes: ${icon}`);
        }
        iconSizes.set(icon, size);
        names.add(icon);
    }

    const files = new Map([["manifest.json", manifestBytes]]);
    for (const name of names) {
        const bytes = await read(name);
        const size = iconSizes.get(name);
        if (size !== undefined && (bytes.length < 24 || bytes.toString("hex", 0, 8) !== PNG_SIGNATURE ||
            bytes.readUInt32BE(16) !== size || bytes.readUInt32BE(20) !== size)) {
            throw new Error(`Expected a ${size}×${size} PNG: ${name}`);
        }
        files.set(name, bytes);
    }
    return { manifest, version: manifest.version, worker, files };
}

export async function writeRuntimePackage(directory: string, files: ReadonlyMap<string, Buffer>): Promise<void> {
    for (const [name, bytes] of files) {
        const path = join(directory, name);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, bytes);
    }
}
