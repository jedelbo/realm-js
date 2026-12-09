////////////////////////////////////////////////////////////////////////////
//
// Copyright 2020 Realm Inc.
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

import Realm, { AppConfiguration, BSON, Credentials } from "realm";

import { printWarningBox } from "../utils/print-warning-box";
import { syncServerUsers } from "../utils/sync-server-users";

const REALM_LOG_LEVELS = ["all", "trace", "debug", "detail", "info", "warn", "error", "fatal", "off"];

const { syncLogLevel = "warn", missingServer, flexibleSync } = environment;

/**
 * The URL of the token issuer the tests run against, which tells clients where the sync server is.
 * The test harness (scripts/with-sync-server.ts) sets it when it starts the servers.
 */
export const baseUrl = typeof environment.baseUrl === "string" ? environment.baseUrl : undefined;

/** The password of every user in {@link syncServerUsers}. */
export const syncPassword = typeof environment.syncPassword === "string" ? environment.syncPassword : "";

/** Are the tests running without a server, in which case every test which needs one is skipped? */
export const serverMissing = Boolean(missingServer) || !baseUrl;

/** Credentials of a user who can read and write every Realm on the server. */
export function adminCredentials(index = 0): Credentials {
  return Credentials.usernamePassword(syncServerUsers.admins[index], syncPassword);
}

/**
 * A new app id. The sync server holds the Realms of an app below the app's path, so an app with a new id has Realms
 * of its own on the server, and its users have local files of their own.
 */
export function generateAppId(): string {
  return `realm-js-tests-${new BSON.ObjectId().toHexString()}`;
}

/** Ensure we'll only ever install a single after hook with this warning */
let skippedServerTestsAfterHookInstalled = false;
function ensureSkippedServerTestsAfterHook() {
  if (!skippedServerTestsAfterHookInstalled && missingServer === undefined) {
    skippedServerTestsAfterHookInstalled = true;
    after(function (this: Mocha.Context) {
      printWarningBox(
        "No sync server was given (the baseUrl context variable) - skipped the tests needing one",
        "Run the tests with REALM_CORE_BUILD_DIR set to start one, or with `CONTEXT=missingServer` to silence this",
      );
    });
  }
}

export type AppBeforeOptions = {
  /** The suite needs a server with flexible sync, which realm-sync-server doesn't have: skip it unless the `flexibleSync` context variable is set. */
  flexibleSync?: boolean;
};

/**
 * Creates an app with a new id, which logs in at the token issuer given by the `baseUrl` context variable.
 * Skips the test or suite of the context when there is no server, or when it needs flexible sync and the server doesn't have it.
 */
function createApp(context: Mocha.Context, sdkConfig: Partial<AppConfiguration>, options: AppBeforeOptions) {
  if (serverMissing) {
    ensureSkippedServerTestsAfterHook();
    context.skip();
  }
  if (options.flexibleSync && !flexibleSync) {
    context.skip();
  }
  const app = new Realm.App({ id: generateAppId(), baseUrl: baseUrl as string, ...sdkConfig });

  Realm.App.Sync.setLogLevel(app, syncLogLevel);
  // Set a default logger as Android does not forward stdout
  Realm.App.Sync.setLogger(app, (level, message) => {
    const time = new Date().toISOString().split("T")[1].replace("Z", "");
    const magentaTime = `\x1b[35m${time}`;
    const greenLogLevel = `\x1b[32m${REALM_LOG_LEVELS[level].toUpperCase()}`;
    const whiteMessage = `\x1b[37m${message}}`;

    console.log(`${magentaTime}: ${greenLogLevel}:\t${whiteMessage}`);
  });
  return app;
}

async function removeUsers(app: Realm.App) {
  await Promise.all(Object.values(app.allUsers).map((user) => app.removeUser(user)));
}

/**
 * Creates an app before the suite runs and stores an `App` instance on the test context (accessible via `this.app` of a test).
 * The app logs in at the token issuer given by the `baseUrl` context variable.
 * The app has a new id, so the suite syncs Realms of its own on the server, which its tests share unless they pick
 * partitions of their own, and users stored by apps of other suites are kept out of this one.
 * The suite is skipped when there is no server, or when it needs flexible sync and the server doesn't have it.
 */
export function appBefore(sdkConfig: Partial<AppConfiguration> = {}, options: AppBeforeOptions = {}): void {
  before(appBefore.name, function (this: AppContext & Mocha.Context) {
    const app = createApp(this, sdkConfig, options);
    if (this.app) {
      throw new Error("Unexpected app on context, use only one appBefore per test");
    }
    this.app = app;
  });

  after("removeUsersAfter", async function (this: Partial<AppContext> & Mocha.Context) {
    if (this.app) {
      await removeUsers(this.app);
    }
  });
}

/**
 * Like {@link appBefore}, but creates a new app before each test, so each test syncs Realms of its own on the
 * server, and has sessions and users of its own.
 * Hooks which need the app before all tests of the suite, such as `authenticateUserBefore`, can't be used with it.
 */
export function appBeforeEach(sdkConfig: Partial<AppConfiguration> = {}, options: AppBeforeOptions = {}): void {
  beforeEach(appBeforeEach.name, function (this: AppContext & Mocha.Context) {
    const app = createApp(this, sdkConfig, options);
    if (this.app) {
      throw new Error("Unexpected app on context, use only one appBefore or appBeforeEach per test");
    }
    this.app = app;
  });

  afterEach("removeUsersAfterEach", async function (this: Partial<AppContext> & Mocha.Context) {
    const { app } = this;
    delete this.app;
    if (app) {
      await removeUsers(app);
    }
  });
}
