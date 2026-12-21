import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import mariadb from "mariadb";
import { privateToolEnvironment } from "../../src/server/backup/mysql-tools.mjs";

// Opt-in portable Windows distribution only. Never accept a database URL, existing datadir or service.
export async function withIsolatedMariaDb(binary, run) {
  const env = privateToolEnvironment();
  const execute = promisify(execFile);
  const flags = { env, windowsHide: true, timeout: 60_000 };
  const version = await execute(binary, ["--no-defaults", "--version"], flags);
  if (process.platform !== "win32" || !/11\.4\.\d+-MariaDB/iu.test(version.stdout)) throw new Error("Expected MariaDB 11.4 for Windows.");
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((done) => listener.close(done));
  const workspace = await realpath(".");
  const root = join(workspace, ".tmp");
  await mkdir(root, { recursive: true });
  if (await realpath(root) !== root) throw new Error("Unexpected temporary directory.");
  const directory = await mkdtemp(join(root, "retention-mariadb-"));
  const data = join(directory, "data");
  let child, admin;
  try {
    await execute(join(dirname(binary), "mariadb-install-db.exe"), [`--datadir=${data}`, `--port=${port}`, "--silent"], flags);
    child = spawn(binary, ["--no-defaults", `--datadir=${data}`, `--port=${port}`, "--bind-address=127.0.0.1",
      "--skip-log-bin", "--innodb-buffer-pool-size=32M", "--console"], { env, windowsHide: true, stdio: "ignore" });
    await once(child, "spawn");
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      try {
        admin = await mariadb.createConnection({ host: "127.0.0.1", port, user: "root", connectTimeout: 500, multipleStatements: true });
        break;
      } catch { await wait(100); }
    }
    async function assertOwned() {
      const [server] = await admin?.query("SELECT @@datadir AS directory, @@port AS port") ?? [];
      if (!server || Number(server.port) !== port || await realpath(resolve(server.directory)) !== await realpath(data) ||
          child.exitCode !== null || child.signalCode !== null) throw new Error("No verified private MariaDB instance.");
    }
    await assertOwned();
    await admin.query("CREATE DATABASE goal_hint_test; USE goal_hint_test");
    const connection = ["--no-defaults", "--protocol=TCP", "--host=127.0.0.1", `--port=${port}`, "--user=root"];
    // Only the small, synthetic test schema is supported. Never accept connection arguments or file paths from callers.
    async function tool(name, args, input) {
      await assertOwned();
      return execFileSync(join(dirname(binary), name), [...connection, ...args, "goal_hint_test"],
        { ...flags, input, stdio: "pipe", maxBuffer: 4 * 1024 * 1024 });
    }
    await run({ port, executeAdmin: (sql) => admin.query(sql), directory,
      snapshot: () => tool("mariadb-dump.exe", ["--single-transaction", "--skip-comments", "--triggers",
        "--skip-add-drop-table", "--skip-add-locks", "--skip-disable-keys", "--hex-blob"]),
      restoreFresh: async (sql) => {
        const [row] = await admin.query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()");
        if (Number(row.n) !== 0 || !Buffer.isBuffer(sql) || sql.length > 4 * 1024 * 1024) throw new Error("Fresh target required.");
        await tool("mariadb.exe", ["--binary-mode", "--local-infile=0", "--skip-reconnect"], sql);
      },
    });
  } finally {
    await admin?.end().catch(() => {});
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
    if (dirname(directory) !== root || await realpath(directory) !== directory) throw new Error("Unexpected test directory.");
    await rm(directory, { recursive: true, maxRetries: 5, retryDelay: 200 });
  }
}
