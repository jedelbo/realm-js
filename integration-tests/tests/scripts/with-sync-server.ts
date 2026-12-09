////////////////////////////////////////////////////////////////////////////
//
// Copyright 2026 Realm Inc.
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
// http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
//
////////////////////////////////////////////////////////////////////////////

/**
 * Runs a command (the test runner) with a realm-token-issuer and a realm-sync-server running.
 *
 *   REALM_CORE_BUILD_DIR=~/realm-core/build tsx scripts/with-sync-server.ts mocha --exit
 *
 * The servers are taken from REALM_CORE_BUILD_DIR, a CMake build directory of the Realm Core fork which contains
 * them. They listen on free loopback ports and keep their files in a temporary directory. The users in
 * src/utils/sync-server-users.ts are added with a random password and granted their apps. The sync server holds the
 * Realms of an app below "/<app id>", one per partition. The command runs with the `baseUrl` and `syncPassword`
 * context variables added to CONTEXT and MOCHA_REMOTE_CONTEXT, and the servers are stopped when it exits.
 *
 * Without REALM_CORE_BUILD_DIR the command runs without servers, and the tests that need one are skipped.
 */

import { spawn, spawnSync, ChildProcess } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { restrictedAppId, syncServerUsers } from "../src/utils/sync-server-users";

const SERVER_DIR = join("src", "realm", "sync", "noinst", "server");
const STARTUP_TIMEOUT_MS = 30_000;

const [command, ...commandArgs] = process.argv.slice(2);
if (!command) {
  console.error("Usage: with-sync-server.ts COMMAND [ARGS...]");
  process.exit(2);
}

function addToContext(context: string | undefined, values: Record<string, string>) {
  const pairs = Object.entries(values).map(([key, value]) => `${key}=${value}`);
  return [context, ...pairs].filter(Boolean).join(",");
}

function runCommand(env: NodeJS.ProcessEnv): Promise<number> {
  const child = spawn(command, commandArgs, { stdio: "inherit", env, shell: process.platform === "win32" });
  const forward = (signal: NodeJS.Signals) => child.kill(signal);
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
  return new Promise((resolve) => {
    child.once("exit", (code, signal) => {
      process.off("SIGINT", forward);
      process.off("SIGTERM", forward);
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === "object") {
          resolve(address.port);
        } else {
          reject(new Error("Could not find a free port"));
        }
      });
    });
  });
}

function canConnect(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

async function issuerIsUp(baseUrl: string) {
  try {
    const response = await fetch(`${baseUrl}/location`);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitFor(name: string, server: ChildProcess, isUp: () => Promise<boolean>) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (!(await isUp())) {
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error(`${name} exited during startup`);
    }
    if (Date.now() > deadline) {
      throw new Error(`${name} did not start within ${STARTUP_TIMEOUT_MS / 1000} seconds`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function addUser(issuer: string, usersFile: string, user: string, password: string, options: string[]) {
  const result = spawnSync(issuer, ["add-user", "--users", usersFile, "--user", user, ...options, "--password-stdin"], {
    input: `${password}\n`,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`Adding the user ${user} failed: ${result.error?.message ?? result.stderr}`);
  }
}

function startServer(binary: string, args: string[], logFile: string) {
  const log = createWriteStream(logFile);
  const server = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"] });
  server.stdout?.pipe(log);
  server.stderr?.pipe(log);
  return server;
}

async function main() {
  const buildDir = process.env.REALM_CORE_BUILD_DIR;
  if (!buildDir) {
    console.warn(
      "REALM_CORE_BUILD_DIR is not set: running without a sync server, so the tests needing one are skipped",
    );
    return runCommand(process.env);
  }

  const issuer = resolve(buildDir, SERVER_DIR, "realm-token-issuer");
  const syncServer = resolve(buildDir, SERVER_DIR, "realm-sync-server");
  for (const binary of [issuer, syncServer]) {
    if (!existsSync(binary)) {
      throw new Error(`Missing ${binary}: build the RealmTokenIssuer and RealmSyncServer targets`);
    }
  }

  const dataDir = mkdtempSync(join(tmpdir(), "realm-js-sync-server-"));
  const servers: ChildProcess[] = [];
  let exitCode = 1;
  try {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const privateKeyFile = join(dataDir, "private.pem");
    const publicKeyFile = join(dataDir, "public.pem");
    writeFileSync(privateKeyFile, privateKey, { mode: 0o600 });
    writeFileSync(publicKeyFile, publicKey);

    const password = randomBytes(16).toString("hex");
    const usersFile = join(dataDir, "users.json");
    for (const user of syncServerUsers.admins) {
      addUser(issuer, usersFile, user, password, ["--all-apps"]);
    }
    addUser(issuer, usersFile, syncServerUsers.restricted, password, ["--app", restrictedAppId]);
    addUser(issuer, usersFile, syncServerUsers.readOnly, password, ["--all-apps", "--access", "download"]);

    const issuerPort = await freePort();
    const syncPort = await freePort();
    const baseUrl = `http://127.0.0.1:${issuerPort}`;

    const syncServerProcess = startServer(
      syncServer,
      [
        "--root",
        join(dataDir, "realms"),
        "--public-key",
        publicKeyFile,
        "--address",
        "127.0.0.1",
        "--port",
        String(syncPort),
        "--require-token-expiry",
      ],
      join(dataDir, "sync-server.log"),
    );
    servers.push(syncServerProcess);
    const issuerProcess = startServer(
      issuer,
      [
        "serve",
        "--users",
        usersFile,
        "--key",
        privateKeyFile,
        "--address",
        "127.0.0.1",
        "--port",
        String(issuerPort),
        "--sync-url",
        `ws://127.0.0.1:${syncPort}/realm-sync`,
      ],
      join(dataDir, "token-issuer.log"),
    );
    servers.push(issuerProcess);

    await waitFor("realm-sync-server", syncServerProcess, () => canConnect(syncPort));
    await waitFor("realm-token-issuer", issuerProcess, () => issuerIsUp(baseUrl));
    console.log(`Token issuer at ${baseUrl}, sync server at ws://127.0.0.1:${syncPort}, files in ${dataDir}`);

    const context = { baseUrl, syncPassword: password };
    exitCode = await runCommand({
      ...process.env,
      CONTEXT: addToContext(process.env.CONTEXT, context),
      MOCHA_REMOTE_CONTEXT: addToContext(process.env.MOCHA_REMOTE_CONTEXT, context),
    });
    return exitCode;
  } finally {
    for (const server of servers) {
      server.kill("SIGTERM");
    }
    if (exitCode === 0 && !process.env.REALM_KEEP_SYNC_SERVER_FILES) {
      rmSync(dataDir, { recursive: true, force: true });
    } else {
      console.log(`Server files and logs kept in ${dataDir}`);
    }
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
