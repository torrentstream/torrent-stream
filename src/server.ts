import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { parse } from "node:url";
import next from "next";
import { deploymentConfig } from "./lib/config/deployment";
import { forwardContentLength } from "./lib/content-length";
import { logger } from "./lib/logging/logger";

const { port, dev } = deploymentConfig;

// A production build carries its settings in required-server-files.json.
// Handed to Next the way its own standalone server does, they spare it
// loading next.config.ts and the build tools that needs, which the installed
// app (see scripts/package.mjs) leaves out.
const serverFiles = ".next/required-server-files.json";
if (!dev && existsSync(serverFiles)) {
	process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(
		JSON.parse(readFileSync(serverFiles, "utf8")).config,
	);
}
const app = next({ dev });
const handle = app.getRequestHandler();

app.prepare().then(() => {
	createServer((req, res) => {
		forwardContentLength(res);
		const parsedUrl = parse(req.url as string, true);
		handle(req, res, parsedUrl);
	}).listen(port);
	logger.info(`Server listening at http://localhost:${port}`);
});
