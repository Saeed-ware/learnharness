import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const electronBinary = require("electron");
const devUrl = process.env.LH_DEV_URL || "http://localhost:3000";

const child = spawn(electronBinary, ["."], {
	stdio: "inherit",
	env: {
		...process.env,
		LH_DEV_URL: devUrl,
	},
});

const forwardSignal = (signal) => {
	if (!child.killed) child.kill(signal);
};
process.on("SIGINT", () => forwardSignal("SIGINT"));
process.on("SIGTERM", () => forwardSignal("SIGTERM"));

child.on("exit", (code, signal) => {
	if (signal) process.kill(process.pid, signal);
	process.exit(code ?? 0);
});
