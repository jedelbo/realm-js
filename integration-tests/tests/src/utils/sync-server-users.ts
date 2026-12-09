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
 * The users which the test harness (scripts/with-sync-server.ts) adds to the token issuer before the tests run.
 * They all share one password, which the harness passes to the tests as the `syncPassword` context variable.
 * The token issuer lets a user log in to the apps they have been granted, and the sync server holds the Realms of an
 * app below the app's path.
 */
export const syncServerUsers = {
  /** Users granted every app, who can read and write the Realms of any app. */
  admins: ["test-user-1", "test-user-2", "test-user-3"],
  /** A user granted only the app {@link restrictedAppId}. */
  restricted: "test-user-restricted",
  /** A user granted every app, who can read, but not write, their Realms. */
  readOnly: "test-user-read-only",
} as const;

/** The only app {@link syncServerUsers.restricted} has been granted. */
export const restrictedAppId = "realm-js-tests-restricted";
