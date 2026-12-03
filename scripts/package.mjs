// Builds torrent-stream.tar.gz, the package install.sh and install.ps1
// install: the built app with only the dependency files its server loads.
// It builds the app first.
//
// Next's standalone output (`output: "standalone"`) lists those files on
// every build; dist/server.js, which runs in place of Next's own server.js,
// adds its imports. The browser libraries are already bundled into .next.
// The native modules are left out: the installers install them from npm on
// the machine that runs the app, at the versions in native.json.
//
// Usage: node scripts/package.mjs <channel> [output folder]

import { execFileSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const [channel, out = "dist-package"] = process.argv.slice(2);
if (!channel) {
	console.error("usage: node scripts/package.mjs <channel> [output folder]");
	process.exit(1);
}

const root = resolve(import.meta.dirname, "..");
const standalone = join(root, ".next/standalone");
rmSync(standalone, { recursive: true, force: true });
// Building runs the app's settings code, which creates its config folder:
// a scratch one, as the default (/config) may not be writable here.
const buildConfig = mkdtempSync(join(tmpdir(), "torrent-stream-build-"));
try {
	execFileSync("bun", ["run", "build"], {
		cwd: root,
		stdio: "inherit",
		env: {
			...process.env,
			NEXT_STANDALONE: "1",
			CONFIG_PATH: buildConfig,
			DATA_PATH: join(buildConfig, "data"),
		},
	});
} finally {
	rmSync(buildConfig, { recursive: true, force: true });
}
const require = createRequire(join(root, "package.json"));
const { nodeFileTrace } = require("next/dist/compiled/@vercel/nft");

const nativeModules = ["utp-native", "node-datachannel"];
const version = (name) =>
	JSON.parse(readFileSync(join(root, "node_modules", name, "package.json")))
		.version;

const stage = mkdtempSync(join(tmpdir(), "torrent-stream-package-"));
try {
	const options = { recursive: true, verbatimSymlinks: true };
	cpSync(standalone, stage, options);
	// Next's server.js is replaced by ours; .env is this checkout's.
	rmSync(join(stage, "server.js"));
	rmSync(join(stage, ".env"), { force: true });
	cpSync(join(root, ".next/static"), join(stage, ".next/static"), options);
	// The aliases Next links its external packages under: copies instead,
	// as Windows unpacks no symlinks without Developer Mode.
	const aliases = join(stage, ".next/node_modules");
	if (existsSync(aliases)) {
		for (const name of readdirSync(aliases)) {
			const link = join(aliases, name);
			if (!lstatSync(link).isSymbolicLink()) continue;
			const target = realpathSync(link);
			rmSync(link);
			cpSync(target, link, { recursive: true, dereference: true });
		}
	}
	for (const path of [
		"dist",
		"public",
		"scripts/torrent-stream.sh",
		"scripts/torrent-stream.ps1",
	]) {
		cpSync(join(root, path), join(stage, path), options);
	}

	// What dist/server.js imports outside Next.
	const server = await nodeFileTrace([join(root, "dist/server.js")], {
		base: root,
		ignore: (path) => path.startsWith("node_modules/next/"),
	});
	for (const file of server.fileList) {
		const target = join(stage, file);
		if (!file.startsWith("node_modules/") || existsSync(target)) continue;
		if (statSync(join(root, file)).isDirectory()) continue;
		mkdirSync(dirname(target), { recursive: true });
		cpSync(join(root, file), target, options);
	}

	for (const name of nativeModules) {
		rmSync(join(stage, "node_modules", name), { recursive: true, force: true });
	}
	writeFileSync(
		join(stage, "native.json"),
		`${JSON.stringify(Object.fromEntries(nativeModules.map((name) => [name, version(name)])), null, "\t")}\n`,
	);
	writeFileSync(join(stage, "channel"), `${channel}\n`);

	const links = execFileSync("find", [stage, "-type", "l"], {
		encoding: "utf8",
	});
	if (links.trim()) throw new Error(`Symlinks left in the package:\n${links}`);

	mkdirSync(out, { recursive: true });
	const archive = resolve(out, "torrent-stream.tar.gz");
	// Without macOS's file attributes, which other systems' tar warns about.
	execFileSync("tar", ["--no-xattrs", "-czf", archive, "-C", stage, "."], {
		env: { ...process.env, COPYFILE_DISABLE: "1" },
	});
	console.log(`${archive}: ${(statSync(archive).size / 1e6).toFixed(1)} MB`);
} finally {
	rmSync(stage, { recursive: true, force: true });
}
