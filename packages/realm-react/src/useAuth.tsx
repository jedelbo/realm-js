////////////////////////////////////////////////////////////////////////////
//
// Copyright 2023 Realm Inc.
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

import Realm from "realm";
import { useCallback } from "react";

import { AuthOperationName, AuthResult } from "./types";
import { useApp, useAuthResult } from "./AppProvider";
import { useAuthOperation } from "./useAuthOperation";

interface UseAuth {
  /**
   * Log in at the token issuer with a {@link Realm.Credentials} instance.
   * If this is called when a user is currently logged in, it will switch the user.
   */
  logIn(credentials: Realm.Credentials): void;

  /**
   * Log in at the token issuer with a username and password.
   */
  logInWithUsernamePassword(credentials: { username: string; password: string }): void;

  /**
   * Log out the current user.
   */
  logOut(): void;

  /**
   * The {@link AuthResult} of the current (or last) operation performed
   * for this hook. There is one {@link AuthResult} for all operations within
   * a given `AppProvider` context, as only one can be in progress at a time.
   */
  result: AuthResult;
}

/**
 * Hook providing operations and corresponding state for logging in at the
 * token issuer of the app.
 *
 * The {@link AuthResult} values returned from this hook (e.g. `state`, `pending`, etc.) are
 * shared across all components under a given `AppProvider`, as only one operation can be in
 * progress at a given time (i.e. we will store the values on the context). This means that,
 * for example, multiple components can use the `useAuth` hook to access
 * `loginResult.pending` to render a spinner when login is in progress, without
 * needing to pass that state around or store it somewhere global in their app
 * code.
 * @returns An object containing operations and state for logging in and out.
 */
export function useAuth(): UseAuth {
  const app = useApp();
  const [result] = useAuthResult();

  const logIn = useAuthOperation({
    operation: useCallback((credentials: Realm.Credentials) => app.logIn(credentials), [app]),
    operationName: AuthOperationName.LogIn,
  });

  const logInWithUsernamePassword = useAuthOperation({
    operation: useCallback(
      (credentials: { username: string; password: string }) =>
        app.logIn(Realm.Credentials.usernamePassword(credentials)),
      [app],
    ),
    operationName: AuthOperationName.LogInWithUsernamePassword,
  });

  const logOut = useAuthOperation({
    operation: useCallback(async () => app.currentUser?.logOut(), [app]),
    operationName: AuthOperationName.LogOut,
  });

  return {
    result,
    logIn,
    logInWithUsernamePassword,
    logOut,
  };
}
