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
import Realm, { AppConfiguration, BSON, MetadataMode } from "realm";

import { adminCredentials, appBefore, baseUrl, generateAppId, syncPassword } from "../../hooks";
import { createPromiseHandle } from "../../utils/promise-handle";
import { syncServerUsers } from "../../utils/sync-server-users";

const TestObjectSchema: Realm.ObjectSchema = {
  primaryKey: "_id",
  name: "TestObject",
  properties: {
    _id: "objectId",
    doubleCol: "double",
  },
};

const PersonForSyncSchema: Realm.ObjectSchema = {
  name: "Person",
  primaryKey: "_id",
  properties: {
    _id: "objectId",
    age: "int",
    dogs: "Dog[]",
    firstName: "string",
    lastName: "string",
    realm_id: "string?",
  },
};

const DogForSyncSchema: Realm.ObjectSchema = {
  name: "Dog",
  primaryKey: "_id",
  properties: {
    _id: "objectId",
    breed: "string?",
    name: "string",
    realm_id: "string?",
  },
};

interface IPersonForSyncSchema {
  _id: BSON.ObjectId;
  age: number;
  dogs: IDogForSyncSchema[];
  firstName: string;
  lastName: string;
  realm_id: string | undefined;
}

interface IDogForSyncSchema {
  _id: BSON.ObjectId;
  breed: string | undefined;
  name: string;
  realm_id: string | undefined;
}

// Nothing listens on port 1, so apps using this can be created but never log in
const unreachableBaseUrl = "http://127.0.0.1:1";

function unreachableAppConfig(): Realm.AppConfiguration {
  return { id: new BSON.UUID().toString(), baseUrl: unreachableBaseUrl };
}

describe("App", () => {
  describe("instantiation", function () {
    afterEach(async () => {
      Realm.clearTestState();
    });

    it("from config", () => {
      // The server isn't contacted before logging in
      const app = new Realm.App(unreachableAppConfig());
      expect(app).instanceOf(Realm.App);
    });

    it("throws on undefined app", function () {
      //@ts-expect-error creating an app without a config should fail
      expect(() => new Realm.App()).throws("Expected 'config' to be an object, got undefined");
    });

    it("throws on invalid input", function () {
      //@ts-expect-error creating an app with an invalid config should fail
      expect(() => new Realm.App(1234)).throws("Expected 'config' to be an object, got a number");
    });

    it("throws without a base URL", function () {
      //@ts-expect-error creating an app without a base URL should fail
      expect(() => new Realm.App({ id: "test-app" })).throws("Expected 'baseUrl' to be a string, got undefined");
      expect(() => new Realm.App({ id: "test-app", baseUrl: "" })).throws(
        "Expected 'baseUrl' to be the URL of the token issuer.",
      );
    });

    it("uses fetch passed through config", async function () {
      async function fakeFetch(): Promise<never> {
        throw new Error("Boom!");
      }
      const app = new Realm.App({ id: "test-app", baseUrl: unreachableBaseUrl, fetch: fakeFetch });
      await expect(app.logIn(Realm.Credentials.usernamePassword("user", "password"))).eventually.rejectedWith("Boom!");
    });

    it("logging in throws on unreachable baseURL", async function () {
      const app = new Realm.App(unreachableAppConfig());
      const credentials = Realm.Credentials.usernamePassword("user", "password");
      await expect(app.logIn(credentials)).to.be.rejected;
      expect(app.currentUser).to.be.null;
    });
  });

  describe("how to handle metadata", () => {
    afterEach(() => {
      Realm.clearTestState();
    });

    it("is accessible", () => {
      expect(MetadataMode).deep.equals({
        NoEncryption: "noEncryption",
        InMemory: "inMemory",
        Encryption: "encryption",
        NoMetadata: "noMetadata",
      });
    });

    it("persists a user but does not encrypt it", () => {
      const config: AppConfiguration = {
        id: "smurf",
        baseUrl: unreachableBaseUrl,
        metadata: { mode: MetadataMode.NoEncryption },
      };
      const app = new Realm.App(config);
      expect(app).instanceOf(Realm.App);
    });

    it("persists and encrypts a user", () => {
      const encryptionKey = new ArrayBuffer(64);
      // as metadata is cached within the same process, we need to use another app id
      // see also https://github.com/realm/realm-core/issues/7876
      const config: AppConfiguration = {
        id: "cryptosmurf",
        baseUrl: unreachableBaseUrl,
        metadata: {
          mode: MetadataMode.Encryption,
          encryptionKey,
        },
      };
      const app = new Realm.App(config);
      expect(app).instanceOf(Realm.App);
    });

    it("request encryption without encryption key", () => {
      const config: AppConfiguration = {
        id: "smurf",
        baseUrl: unreachableBaseUrl,
        metadata: { mode: MetadataMode.Encryption },
      };
      expect(() => new Realm.App(config)).to.throw("encryptionKey is required");
    });

    it("does not persist a user", () => {
      const config: AppConfiguration = {
        id: "smurf",
        baseUrl: unreachableBaseUrl,
        metadata: { mode: MetadataMode.NoMetadata },
      };
      const app = new Realm.App(config);
      expect(app).instanceOf(Realm.App);
    });
  });

  describe("with valid app", async () => {
    appBefore();

    it("logging in throws on an app the user is not granted", async function () {
      // Admins are granted every app, so only a user granted some apps can be refused one
      const app = new Realm.App({ id: generateAppId(), baseUrl: baseUrl as string });
      const credentials = Realm.Credentials.usernamePassword(syncServerUsers.restricted, syncPassword);
      const error = await app.logIn(credentials).catch((err) => err);
      expect(error).instanceOf(Error);
      expect(error.message).equals("access_denied");
      expect(error.code).equals(4302); // UserAppDomainMismatch
      expect(app.currentUser).to.be.null;
    });

    it("logins successfully ", async function (this: Mocha.Context & AppContext & RealmContext) {
      let user;
      try {
        expect(this.app).instanceOf(Realm.App);
        user = await this.app.logIn(adminCredentials());
        expect(user).instanceOf(Realm.User);
        expect(user.isLoggedIn).to.be.true;
      } finally {
        await user?.logOut();
      }
    });

    it("logout and allUsers works", async function (this: Mocha.Context & AppContext & RealmContext) {
      const user = await this.app.logIn(adminCredentials());
      expect(this.app.allUsers[user.id]?.isLoggedIn).to.be.true;
      await user.logOut();

      // The app still knows the user after logging out, until the user is removed
      expect(this.app.allUsers[user.id]?.isLoggedIn).to.be.false;
      await this.app.removeUser(user);
      expect(this.app.allUsers[user.id]).to.be.undefined;
    });

    it("double login", async function (this: Mocha.Context & AppContext & RealmContext) {
      const credentials = adminCredentials();
      const user1 = await this.app.logIn(credentials);
      const user2 = await this.app.logIn(credentials);
      expect(user1.id).equals(user2.id);

      await user2.logOut();
      await user1.logOut();
    });

    it("currentUser works", async function (this: Mocha.Context & AppContext & RealmContext) {
      expect(this.app.currentUser).to.be.null;

      const credentials = adminCredentials();

      const user1 = await this.app.logIn(credentials);
      const user2 = this.app.currentUser;
      expect(user1.id).equals(user2?.id);

      await user1.logOut();
      expect(this.app.currentUser).to.be.null;
    });

    it("currentUser is available from an App listener", async function (this: Mocha.Context &
      AppContext &
      RealmContext) {
      expect(this.app.currentUser).to.be.null;

      const credentials = adminCredentials();

      const handle = createPromiseHandle();
      const listener = () => {
        expect(this.app.currentUser).instanceOf(Realm.User);
        this.app.removeListener(listener);
        handle.resolve();
      };

      this.app.addListener(listener);
      await this.app.logIn(credentials);

      await this.app.currentUser?.logOut();
      expect(this.app.currentUser).to.be.null;

      await handle;
    });

    it("changeListeners works", async function (this: Mocha.Context & AppContext & RealmContext) {
      let eventListenerCalls = 0;
      expect(this.app).instanceOf(Realm.App);

      const listenerEvent = () => {
        eventListenerCalls += 1;
      };

      this.app.addListener(listenerEvent);

      const credentials = adminCredentials();
      let user = await this.app.logIn(credentials);
      expect(eventListenerCalls).equals(1);

      await user.logOut();
      expect(eventListenerCalls).equals(2);
      user = await this.app.logIn(credentials);
      expect(eventListenerCalls).equals(3);

      // Remove the listener and verify that the event listener was not fired
      this.app.removeListener(listenerEvent);
      await user.logOut();
      expect(eventListenerCalls).equals(3);

      // Test remove all
      let eventListener1Calls = 0;
      let eventListener2Calls = 0;
      const listenerEvent1 = () => {
        eventListener1Calls += 1;
      };
      const listenerEvent2 = () => {
        eventListener2Calls += 1;
      };
      this.app.addListener(listenerEvent1);
      this.app.addListener(listenerEvent2);

      user = await this.app.logIn(credentials);
      expect(eventListener1Calls).equals(1);
      expect(eventListener2Calls).equals(1);

      this.app.removeAllListeners();
      await user.logOut();
      expect(eventListener1Calls).equals(1);
      expect(eventListener2Calls).equals(1);
    });
  });

  describe("with sync", () => {
    appBefore();

    it("migration while sync is enabled throws", async function (this: Mocha.Context & AppContext & RealmContext) {
      const user = await this.app.logIn(adminCredentials());
      const config = {
        schema: [TestObjectSchema],
        sync: { user },
        deleteRealmIfMigrationNeeded: true,
      };

      expect(() => new Realm(config)).throws(
        "The realm configuration options 'deleteRealmIfMigrationNeeded' and 'sync' cannot both be defined.",
      );
      await user.logOut();
    });

    it("sync works", async function (this: Mocha.Context & AppContext & RealmContext) {
      const dogNames = ["King", "Rex"]; // must be sorted
      let nCalls = 0;

      const credentials = adminCredentials();
      const user = await this.app.logIn(credentials);
      const realmConfig = {
        schema: [PersonForSyncSchema, DogForSyncSchema],
        shouldCompact: () => {
          nCalls++;
          return true;
        },
        sync: {
          user: user,
          _sessionStopPolicy: "immediately", // Make it safe to delete files after realm.close()
        },
      };
      Realm.deleteFile(realmConfig);
      const realm = await Realm.open(realmConfig);
      expect(nCalls).equals(1);
      realm.write(() => {
        const tmpDogs: IDogForSyncSchema[] = [];
        dogNames.forEach((n) => {
          const dog = realm.create<IDogForSyncSchema>(DogForSyncSchema.name, { _id: new BSON.ObjectId(), name: n });
          tmpDogs.push(dog);
          return tmpDogs;
        });
        realm.create(PersonForSyncSchema.name, {
          _id: new BSON.ObjectId(),
          age: 12,
          firstName: "John",
          lastName: "Smith",
          dogs: tmpDogs,
        });
      });

      await realm.syncSession?.uploadAllLocalChanges();
      expect(realm.objects("Dog").length).equals(2);
      realm.close();

      Realm.deleteFile(realmConfig);

      const realm2 = await Realm.open(realmConfig);
      expect(nCalls).equals(2);
      await realm2.syncSession?.downloadAllServerChanges();

      const dogs = realm2.objects<IDogForSyncSchema>(DogForSyncSchema.name).sorted("name");
      expect(dogs.length).equals(dogNames.length);
      for (let i = 0; i < dogNames.length; i++) {
        expect(dogs[i].name).equals(dogNames[i]);
      }
      const persons = realm2.objects<IPersonForSyncSchema>(PersonForSyncSchema.name);
      expect(persons.length).equals(1);
      expect(persons[0].dogs.length).equals(dogNames.length);
      realm2.close();
      await user.logOut();
    });
  });
});
