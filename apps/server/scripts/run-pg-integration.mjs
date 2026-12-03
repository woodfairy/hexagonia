import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(__dirname, "..");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runCommand(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: serverDir,
      env,
      stdio: "inherit"
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${cmd} ${args.join(" ")} exited with code ${code}`));
      }
    });
  });
}

async function runIntegrationSuite(databaseUrl) {
  const tsxBin = path.join(serverDir, "node_modules/.bin/tsx");
  await runCommand(tsxBin, ["--test", "tests/postgres.integration.test.ts"], {
    ...process.env,
    DATABASE_URL: databaseUrl
  });
}

if (process.env.DATABASE_URL) {
  await runIntegrationSuite(process.env.DATABASE_URL);
  process.exit(0);
}

// Spin up an isolated ephemeral PostgreSQL 16 container on an ephemeral host port
const containerName = `hexagonia-pg16-test-${randomBytes(4).toString("hex")}`;
const pgPassword = `test-${randomBytes(8).toString("hex")}`;
let containerId = "";

try {
  containerId = execFileSync(
    "docker",
    [
      "run",
      "-d",
      "--rm",
      "--name",
      containerName,
      "-e",
      "POSTGRES_DB=hexagonia_test",
      "-e",
      "POSTGRES_USER=hexagonia",
      "-e",
      `POSTGRES_PASSWORD=${pgPassword}`,
      "-p",
      "127.0.0.1::5432",
      "postgres:16-alpine"
    ],
    { encoding: "utf8" }
  ).trim();

  const portMapping = execFileSync("docker", ["port", containerId, "5432/tcp"], {
    encoding: "utf8"
  })
    .trim()
    .split("\n")[0];
  const hostPort = portMapping.split(":").pop();
  if (!hostPort || !/^\d+$/.test(hostPort)) {
    throw new Error(`Could not resolve ephemeral PostgreSQL port from: ${portMapping}`);
  }

  const databaseUrl = `postgres://hexagonia:${pgPassword}@127.0.0.1:${hostPort}/hexagonia_test`;
  const { Pool } = await import("pg");
  let ready = false;
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const probe = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 1500 });
    try {
      await probe.query("select 1");
      ready = true;
      break;
    } catch {
      await sleep(300);
    } finally {
      await probe.end().catch(() => {});
    }
  }
  if (!ready) {
    throw new Error("Timed out waiting for ephemeral PostgreSQL 16 container to accept TCP queries.");
  }

  console.log(`[pg-integration] Ephemeral PostgreSQL 16 ready on 127.0.0.1:${hostPort}`);
  await runIntegrationSuite(databaseUrl);
} finally {
  if (containerId) {
    try {
      execFileSync("docker", ["rm", "-f", containerId], { stdio: "ignore" });
    } catch {
      // Container already removed
    }
  }
}
