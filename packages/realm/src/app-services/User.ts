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

import { binding } from "../binding";
import { assert } from "../assert";
import { indirect, injectIndirect } from "../indirect";
import { Listeners } from "../Listeners";
import type { App } from "./App";

export type UserChangeCallback = () => void;

/**
 * The state of a user.
 */
export enum UserState {
  /**
   * Authenticated and available to communicate with services.
   * @deprecated Will be removed in v13. Please use {@link UserState.LoggedIn}
   */
  Active = "active",
  /** Authenticated and available to communicate with services. */
  LoggedIn = "LoggedIn",
  /** Logged out, but ready to be logged in. */
  LoggedOut = "LoggedOut",
  /** Removed from the app entirely. */
  Removed = "Removed",
}

export type AnyUser = User;

type UserListenerToken = binding.UserSubscriptionToken;

/**
 * Representation of a user of an {@link App}, logged in at the token issuer.
 */
export class User {
  /** @internal */
  public readonly app: App;

  /** @internal */
  public readonly internal: binding.User;

  /** @internal */
  private readonly listeners = new Listeners<UserChangeCallback, UserListenerToken>({
    add: (callback: () => void): UserListenerToken => {
      return this.internal.subscribe(callback);
    },
    remove: (token) => {
      this.internal.unsubscribe(token);
    },
  });

  /** @internal */
  public static get(internal: binding.User, app?: App) {
    // Update the static user reference to the current app
    if (app) {
      indirect.App.setAppByUser(internal, app);
    }
    // TODO: Use a WeakRef to memoize the SDK object
    return new User(internal, indirect.App.getAppByUser(internal));
  }

  /** @internal */
  constructor(internal: binding.User, app: App) {
    this.internal = internal;
    this.app = app;

    Object.defineProperty(this, "listeners", {
      enumerable: false,
      configurable: false,
      writable: false,
    });
    Object.defineProperty(this, "internal", {
      enumerable: false,
      configurable: false,
      writable: false,
    });
    Object.defineProperty(this, "app", {
      enumerable: false,
      configurable: false,
      writable: false,
    });
  }

  /**
   * The ID of the user, which is the username at the token issuer.
   * @returns The user ID as a string.
   */
  get id(): string {
    return this.internal.userId;
  }

  /**
   * The state of the user.
   * @returns The state as an enumerated string.
   */
  get state(): UserState {
    const state = this.internal.state;
    switch (state) {
      case binding.SyncUserState.LoggedIn:
        return UserState.LoggedIn;
      case binding.SyncUserState.LoggedOut:
        return UserState.LoggedOut;
      case binding.SyncUserState.Removed:
        return UserState.Removed;
      default:
        throw new Error(`Unsupported SyncUserState value: ${state}`);
    }
  }

  /**
   * The logged in state of the user.
   * @returns `true` if the user is logged in, `false` otherwise.
   */
  get isLoggedIn(): boolean {
    const syncUser = binding.Helpers.appUserAsSyncUser(this.internal);
    assert(syncUser);
    return syncUser.isLoggedIn;
  }

  /**
   * The access token used when requesting a new access token.
   * @returns The access token as a string or `null`.
   */
  get accessToken(): string | null {
    return this.internal.accessToken;
  }

  /**
   * The refresh token used when requesting a new access token.
   * @returns The refresh token as a string or `null`.
   */
  get refreshToken(): string | null {
    return this.internal.refreshToken;
  }

  /**
   * Log out the user.
   * @returns A promise that resolves once the user has been logged out of the app.
   */
  async logOut(): Promise<void> {
    await this.app.internal.logOutUser(this.internal);
  }

  /**
   * Adds a listener that will be fired on various user related events.
   * This includes access token refresh and logout.
   * @param callback - The callback to be fired when the event occurs.
   */
  addListener(callback: UserChangeCallback): void {
    this.listeners.add(callback);
  }

  /**
   * Removes an event listener previously added via {@link User.addListener}.
   * @param callback - The callback to be removed.
   */
  removeListener(callback: UserChangeCallback): void {
    this.listeners.remove(callback);
  }

  /**
   * Removes all event listeners previously added via {@link User.addListener}.
   */
  removeAllListeners(): void {
    this.listeners.removeAll();
  }
}

injectIndirect("User", User);
