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

import { expect } from "chai";
import Realm, { BSON } from "realm";
import { adminCredentials, appBefore, authenticateUserBefore, baseUrl, generateAppId, syncPassword } from "../../hooks";
import { generatePartition } from "../../utils/generators";
import { restrictedAppId, syncServerUsers } from "../../utils/sync-server-users";

const Dog = {
  name: "Dog",
  primaryKey: "_id",
  properties: {
    _id: "objectId",
    breed: "string?",
    name: "string",
  },
};

const createConfig = (user: Realm.User, partition?: string): Realm.Configuration => ({
  schema: [Dog],
  sync: {
    user,
    ...(partition === undefined ? {} : { partition }),
    //@ts-expect-error SessionStopPolicy is a const enum which is removed at runtime.
    _sessionStopPolicy: "immediately", // Make it safe to delete files after realm.close()
  },
});

async function countDogs(config: Realm.Configuration): Promise<number> {
  const realm = await Realm.open(config);
  try {
    await realm.syncSession?.downloadAllServerChanges();
    return realm.objects("Dog").length;
  } finally {
    realm.close();
  }
}

/** The last segments of the path of a Realm's file. */
function pathEnd(realm: Realm): string[] {
  return realm.path.split(/[\\/]/).slice(-4);
}

// The sync server holds the Realms of an app below the app's path, and the partition picks one of them.
describe("Realms of an app", () => {
  appBefore();
  authenticateUserBefore();
  afterEach(() => Realm.clearTestState());

  it("is stored as default.realm in the user's directory of the app", function (this: AppContext & UserContext) {
    const realm = new Realm(createConfig(this.user));
    try {
      expect(pathEnd(realm)).deep.equals(["realm-sync", this.app.id, this.user.id, "default.realm"]);
      expect(realm.syncSession?.config.partition).equals("default");
    } finally {
      realm.close();
    }
  });

  it("of a partition is stored as <partition>.realm, with '/' encoded", function (this: AppContext & UserContext) {
    const realm = new Realm(createConfig(this.user, "teams/red"));
    try {
      expect(pathEnd(realm)).deep.equals(["realm-sync", this.app.id, this.user.id, "teams%2Fred.realm"]);
      expect(realm.syncSession?.config.partition).equals("teams/red");
      expect(Realm.App.Sync.getSyncSession(this.user, "teams/red")?.config.partition).equals("teams/red");
      expect(Realm.App.Sync.getSyncSession(this.user)).to.be.null;
    } finally {
      realm.close();
    }
  });

  it("can't be chosen with a partition value or a path on the server", function (this: AppContext & UserContext) {
    for (const removed of ["logicalPath", "partitionValue"]) {
      const config = createConfig(this.user);
      Object.assign(config.sync as object, { [removed]: "/alice/notes" });
      expect(() => new Realm(config), removed).throws(
        `'${removed}' on realm sync configuration is no longer supported: use 'partition' to pick a Realm of the user's app.`,
      );
    }
  });

  it("can't be picked by an invalid partition", function (this: AppContext & UserContext) {
    for (const partition of [1, true, null, {}, ["teams"]]) {
      expect(() => new Realm(createConfig(this.user, partition as unknown as string)), String(partition)).throws(
        "Expected 'partition' on realm sync configuration to be a string",
      );
    }
    const invalid = [
      "",
      "/teams",
      "teams/",
      "teams//red",
      "teams/../red",
      ".hidden",
      "teams red",
      "teams\\red",
      "røde",
      "notes.realm",
      "notes.realm.lock",
      "notes.realm.management",
      "x".repeat(129),
    ];
    for (const partition of invalid) {
      expect(() => new Realm(createConfig(this.user, partition)), partition).throws(`Invalid partition '${partition}'`);
    }
  });

  it("is shared by the users of the app who pick its partition", async function (this: AppContext & UserContext) {
    const partition = generatePartition();
    const realm = await Realm.open(createConfig(this.user, partition));
    realm.write(() => {
      realm.create("Dog", { _id: new BSON.ObjectId(), name: "King" });
    });
    await realm.syncSession?.uploadAllLocalChanges();
    realm.close();

    const otherUser = await this.app.logIn(adminCredentials(1));
    expect(otherUser.id).not.equals(this.user.id);
    expect(await countDogs(createConfig(otherUser, partition))).equals(1);
    // another partition is another Realm
    expect(await countDogs(createConfig(otherUser, generatePartition()))).equals(0);
  });

  it("is synced, and another app has another one", async function (this: Mocha.Context & AppContext & UserContext) {
    const config = createConfig(this.user);
    // ensure clean starting point
    Realm.deleteFile(config);

    const realm1 = await Realm.open(config);
    realm1.write(() => {
      realm1.create("Dog", { _id: new BSON.ObjectId(), name: "King" });
    });
    const dogsBefore = realm1.objects("Dog").length;
    expect(dogsBefore).greaterThan(0);
    await realm1.syncSession?.uploadAllLocalChanges();
    realm1.close();

    // cleanup, re-sync & check changes are synced
    Realm.deleteFile(config);
    const realm2 = await Realm.open(config);
    await realm2.syncSession?.downloadAllServerChanges();
    expect(realm2.objects("Dog").length).equals(dogsBefore);
    realm2.close();

    // the same user, logged in to another app, syncs another Realm
    const otherApp = new Realm.App({ id: generateAppId(), baseUrl: baseUrl as string });
    const otherUser = await otherApp.logIn(adminCredentials());
    try {
      const realm3 = await Realm.open(createConfig(otherUser));
      await realm3.syncSession?.downloadAllServerChanges();
      expect(realm3.objects("Dog").length).equals(0);
      realm3.close();
    } finally {
      await otherUser.logOut();
    }
  });

  it("is synced only by users granted the app", async function (this: AppContext) {
    const credentials = Realm.Credentials.usernamePassword(syncServerUsers.restricted, syncPassword);
    await expect(this.app.logIn(credentials)).rejectedWith("access_denied");

    const restrictedApp = new Realm.App({ id: restrictedAppId, baseUrl: baseUrl as string });
    const user = await restrictedApp.logIn(credentials);
    try {
      const config = createConfig(user);
      // The app's id is the same in every run, but the server is new
      Realm.deleteFile(config);
      const realm = await Realm.open(config);
      expect(realm.syncSession?.user.id).equals(user.id);
      realm.close();
    } finally {
      await restrictedApp.removeUser(user);
    }
  });
});
