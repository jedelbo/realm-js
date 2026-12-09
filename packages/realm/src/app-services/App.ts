////////////////////////////////////////////////////////////////////////////
//
// Copyright 2022 Realm Inc.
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

import type { AnyFetch } from "@realm/fetch";

import { binding } from "../binding";
import { assert } from "../assert";
import { injectIndirect } from "../indirect";
import type { BaseConfiguration } from "../Configuration";
import { Listeners } from "../Listeners";
import { deviceInfo, fs } from "../platform";
import { type AnyUser, User } from "./User";
import type { Credentials } from "./Credentials";
import { createNetworkTransport } from "./NetworkTransport";

export type AnyApp = App;

/**
 * Persistence modes for metadata.
 */
export enum MetadataMode {
  /**
   * Persist {@link User} objects, but do not encrypt them.
   */
  NoEncryption = "noEncryption",
  /**
   * Persist {@link User} objects in an encrypted store.
   */
  Encryption = "encryption",
  /**
   * Do not persist {@link User} objects.
   * @deprecated will be removed; use `InMemory` instead.
   */
  NoMetadata = "noMetadata",
  /**
   * Do not persist {@link User} objects.
   */
  InMemory = "inMemory",
}

/**
 * Configuration for how to handle the `App`'s metadata.
 */
export type Metadata = {
  /**
   * The different modes for storing meta data in Realm Apps.
   * @since 12.2.0
   */
  mode: MetadataMode;
  /**
   * The 512-bit (64-byte) encryption key used to encrypt and decrypt meta data in Realm Apps.
   * This will not change the encryption key for individual Realms. This should still be set in
   * {@link BaseConfiguration.encryptionKey} when opening the Realm.
   * @since 12.2.0
   */
  encryptionKey?: ArrayBuffer;
};

/** internal */
function toBindingMetadataMode(arg: MetadataMode): binding.MetadataMode {
  const bindingMetadataMode = inverseTranslationTable[arg];
  assert(bindingMetadataMode !== undefined, `Unexpected metadata mode: ${arg}`);
  return bindingMetadataMode;
}

const translationTable: Record<binding.MetadataMode, MetadataMode> = {
  [binding.MetadataMode.NoEncryption]: MetadataMode.NoEncryption,
  [binding.MetadataMode.Encryption]: MetadataMode.Encryption,
  [binding.MetadataMode.InMemory]: MetadataMode.InMemory,
};

const inverseTranslationTable: Record<MetadataMode, binding.MetadataMode> = {
  [MetadataMode.Encryption]: binding.MetadataMode.Encryption,
  [MetadataMode.NoEncryption]: binding.MetadataMode.NoEncryption,
  [MetadataMode.NoMetadata]: binding.MetadataMode.InMemory,
  [MetadataMode.InMemory]: binding.MetadataMode.InMemory,
} as Record<MetadataMode, binding.MetadataMode>;

/** @internal */
export function fromBindingMetadataModeToMetaDataMode(arg: binding.MetadataMode): MetadataMode {
  return translationTable[arg];
}

/**
 * This describes the options used to create a Realm App instance.
 */
export type AppConfiguration = {
  /**
   * An ID for the app. Apps are cached by ID and base URL, and the ID names
   * the directory that synced Realms and the user metadata are stored in.
   * @since v10.0.0
   */
  id: string;

  /**
   * The URL of the token issuer (`realm-token-issuer serve`), e.g.
   * `"http://127.0.0.1:8080"` or `"https://auth.example.com"`. Users log in
   * there, and the issuer tells the app where the sync server is.
   */
  baseUrl: string;

  /**
   * The timeout for requests (in milliseconds)
   * @since v10.0.0
   */
  timeout?: number;

  /**
   * Use the same underlying connection towards the server across multiple sync sessions.
   * This uses less resources on the server and provides a small increase in speed when opening subsequent synced Realms.
   * @default true
   */
  multiplexSessions?: boolean;

  /**
   * Specify where synced Realms and metadata is stored. If not specified, the current work directory is used.
   * @since v11.7.0
   */
  baseFilePath?: string;

  /**
   * Specify how meta data should be stored.
   * @since 12.2.0
   */
  metadata?: Metadata;

  /**
   * Overrides the fetch function used to perform network requests.
   */
  fetch?: AnyFetch;
};

export type AppChangeCallback = () => void;

type AppListenerToken = binding.AppSubscriptionToken;

/**
 * An app that logs users in at a token issuer (`realm-token-issuer`) and
 * syncs their Realms with the sync server (`realm-sync-server`) that the
 * issuer points to.
 *
 * ```js
 * const app = new App({ id: "notes", baseUrl: "http://127.0.0.1:8080" });
 * const user = await app.logIn(Credentials.usernamePassword("alice", password));
 * ```
 */
export class App {
  private static appByUserId = new Map<string, binding.WeakRef<AnyApp>>();

  /** @internal */
  public static deviceInfo = deviceInfo.create();
  /** @internal */
  public static userAgent = `RealmJS/${App.deviceInfo.sdkVersion} (v${App.deviceInfo.platformVersion})`;

  /** @internal */
  public static getAppByUser(userInternal: binding.User): App {
    const app = App.appByUserId.get(userInternal.userId)?.deref();
    if (!app) {
      throw new Error(`Cannot determine which app is associated with user (id = ${userInternal.userId})`);
    }
    return app;
  }

  /** @internal */
  public static setAppByUser(userInternal: binding.User, currentApp: AnyApp): void {
    App.appByUserId.set(userInternal.userId, new binding.WeakRef(currentApp));
  }

  /** @internal */
  public internal: binding.App;

  private listeners = new Listeners<AppChangeCallback, AppListenerToken>({
    add: (callback: () => void): AppListenerToken => {
      return this.internal.subscribe(callback);
    },
    remove: (token) => {
      this.internal.unsubscribe(token);
    },
  });

  /**
   * Constructs a new {@link App} instance, used to log in at a token issuer.
   * @param config - The configuration of the app.
   * @throws an {@link Error} If no {@link AppConfiguration.id | app id} or
   * {@link AppConfiguration.baseUrl | base URL} is provided.
   */
  constructor(config: AppConfiguration) {
    assert.object(config, "config");
    const { id, baseUrl, timeout, multiplexSessions = true, baseFilePath, metadata, fetch } = config;
    assert.string(id, "id");
    assert.string(baseUrl, "baseUrl");
    assert(baseUrl.length > 0, "Expected 'baseUrl' to be the URL of the token issuer.");
    if (timeout !== undefined) {
      assert.number(timeout, "timeout");
    }
    assert.boolean(multiplexSessions, "multiplexSessions");
    if (baseFilePath !== undefined) {
      assert.string(baseFilePath, "baseFilePath");
    }
    if (metadata !== undefined) {
      assert.object(metadata, "metadata");
      if (metadata.mode === MetadataMode.Encryption) {
        assert(metadata.encryptionKey, "encryptionKey is required");
      }
    }
    if (fetch !== undefined) {
      assert.function(fetch, "fetch");
    }

    fs.ensureDirectoryForFile(fs.joinPaths(baseFilePath || fs.getDefaultDirectoryPath(), "realm-sync"));
    // TODO: This used getSharedApp in the legacy SDK, but it's failing AppTests
    this.internal = binding.App.getApp(binding.AppCacheMode.Enabled, {
      appId: id,
      transport: createNetworkTransport(fetch),
      baseUrl,
      defaultRequestTimeoutMs: timeout ? binding.Int64.numToInt(timeout) : undefined,
      baseFilePath: baseFilePath ? baseFilePath : fs.getDefaultDirectoryPath(),
      metadataMode: metadata ? toBindingMetadataMode(metadata.mode) : binding.MetadataMode.NoEncryption,
      customEncryptionKey: metadata?.encryptionKey,
      syncClientConfig: {
        multiplexSessions,
        userAgentBindingInfo: App.userAgent,
      },
    });
  }

  /**
   * @returns The app ID.
   */
  public get id(): string {
    return this.internal.config.appId;
  }

  /**
   * Log in a user at the token issuer.
   * @param credentials - The user's username and password, from {@link Credentials.usernamePassword}.
   * @returns A promise that resolves to the logged in {@link User}.
   * @throws An {@link Error} if the login failed.
   */
  public async logIn(credentials: Credentials): Promise<User> {
    const userInternal = await this.internal.logInWithCredentials(credentials.internal);
    return User.get(userInternal, this);
  }

  /**
   * The last user to log in or being switched to.
   * @returns A {@link User} object representing the currently logged in user. If no user is logged in, `null` is returned.
   */
  public get currentUser(): User | null {
    const currentUser = this.internal.currentUser;
    return currentUser ? User.get(currentUser, this) : null;
  }

  /**
   * All users that have logged into the device and have not been removed.
   * @returns A mapping from user ID to user.
   */
  public get allUsers(): Readonly<Record<string, User>> {
    return Object.fromEntries(this.internal.allUsers.map((user) => [user.userId, User.get(user, this)]));
  }

  /**
   * Switches the current user to the one specified in {@link user}.
   * @throws an {@link Error} if the new user is logged out or removed.
   * @param user - The user to switch to.
   */
  public switchUser(user: AnyUser): void {
    this.internal.switchUser(user.internal);
  }

  /**
   * Logs out and removes a user from the client.
   * @returns A promise that resolves once the user has been logged out and removed from the app.
   */
  public async removeUser(user: AnyUser): Promise<void> {
    await this.internal.removeUser(user.internal);
  }

  /**
   * Adds a listener that will be fired on various user events.
   * This includes login, logout and switching users.
   * @param callback - A callback function that will be called when the event occurs.
   */
  public addListener(callback: AppChangeCallback): void {
    this.listeners.add(callback);
  }

  /**
   * Removes an event listener previously added via {@link App.addListener}.
   * @param callback - The callback to remove.
   */
  public removeListener(callback: AppChangeCallback): void {
    this.listeners.remove(callback);
  }

  /**
   * Removes all event listeners previously added via {@link App.addListener}.
   */
  public removeAllListeners() {
    this.listeners.removeAll();
  }
}

injectIndirect("App", App);

import type * as CredentialsNS from "./Credentials";
import { Sync as SyncNS } from "./Sync";

// eslint-disable-next-line @typescript-eslint/no-namespace
export namespace App {
  /**
   * Credentials for logging in at the token issuer.
   */
  export type Credentials = CredentialsNS.Credentials;
  export import Sync = SyncNS;
}
