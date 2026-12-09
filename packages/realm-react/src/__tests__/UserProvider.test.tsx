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

import { act, renderHook, waitFor } from "@testing-library/react-native";
import Realm, { App } from "realm";
import React, { useEffect } from "react";

import { AppProvider } from "../AppProvider";
import { useAuth } from "../useAuth";
import { baseUrl, testPassword, testUsername } from "./helpers";
import { UserProvider, useUser } from "../UserProvider";

const appId = "user-provider-test";

const Login = () => {
  const { logInWithUsernamePassword, result } = useAuth();

  useEffect(() => {
    if (!result.pending && !result.success && !result.error) {
      logInWithUsernamePassword({ username: testUsername, password: testPassword });
    }
  }, [logInWithUsernamePassword, result]);

  return null;
};

function renderUserProvider() {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AppProvider id={appId} baseUrl={baseUrl} metadata={{ mode: Realm.MetadataMode.InMemory }}>
      <UserProvider fallback={<Login />}>{children}</UserProvider>
    </AppProvider>
  );
  return renderHook(() => useUser(), { wrapper });
}

// Needs a token issuer at REALM_BASE_URL with the user REALM_TEST_USERNAME /
// REALM_TEST_PASSWORD (see ./helpers.ts).
describe("UserProvider", () => {
  it("it returns the current logged in user", async () => {
    const { result } = renderUserProvider();
    await waitFor(() => expect(result.current).not.toBe(null));
    expect(result.current.id).toEqual(testUsername);
  });

  it("it can login twice", async () => {
    const { result } = renderUserProvider();
    await waitFor(() => expect(result.current).not.toBe(null));

    const realmApp = new App({ id: appId, baseUrl, metadata: { mode: Realm.MetadataMode.InMemory } });
    await act(async () => {
      await realmApp.logIn(Realm.Credentials.usernamePassword(testUsername, testPassword));
    });

    await waitFor(() => expect(result.current.refreshToken).toEqual(realmApp.currentUser?.refreshToken));
    expect(result.current.id).toEqual(realmApp.currentUser?.id);
  });
});
