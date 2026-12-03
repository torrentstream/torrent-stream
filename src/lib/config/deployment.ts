import { loadEnvConfig } from "@next/env";
import { parseEnum } from "../enum";
import { LogLevel } from "../logging/level";

// What the environment sets, read once. Kept apart from the settings in
// `runtime.ts`, which the logger and profile storage would otherwise import
// back.

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

export const deploymentConfig = {
	port: Number(process.env.PORT) || 3000,
	// 0 lets the system pick a free port on every start.
	torrentPort: Number(process.env.TORRENT_PORT) || 0,
	dev: process.env.NODE_ENV !== "production",
	logLevel: parseEnum(LogLevel, process.env.LOG_LEVEL, LogLevel.Info),
	encryptionKey: process.env.ENCRYPTION_KEY || "torrent_stream_default_key",
	configPath: process.env.CONFIG_PATH || "/config",
	// Where downloads go when no storage path is saved yet.
	dataPath: process.env.DATA_PATH || "/data",
};
