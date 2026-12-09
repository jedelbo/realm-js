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

import type { App } from "./App";
import { binding } from "../binding";
import { assert } from "../assert";

/**
 * Credentials to log in at the token issuer with {@link App.logIn}: a
 * username and password of a user added to `realm-token-issuer`.
 */
export class Credentials {
  /** @internal */
  public internal: binding.AppCredentials;

  /** @internal */
  private constructor(internal: binding.AppCredentials) {
    this.internal = internal;
  }

  /**
   * Creates credentials from a username and a password.
   * @returns An instance of `Credentials` that can be used in {@link App.logIn}.
   */
  static usernamePassword(credentials: { username: string; password: string }): Credentials;
  static usernamePassword(username: string, password: string): Credentials;
  static usernamePassword(arg1: { username: string; password: string } | string, password?: string): Credentials {
    if (typeof arg1 === "string") {
      assert.string(password, "password");
      return new Credentials(binding.AppCredentials.usernamePassword(arg1, password));
    } else {
      assert.object(arg1, "credentials");
      assert.string(arg1.username, "username");
      assert.string(arg1.password, "password");
      return new Credentials(binding.AppCredentials.usernamePassword(arg1.username, arg1.password));
    }
  }
}
