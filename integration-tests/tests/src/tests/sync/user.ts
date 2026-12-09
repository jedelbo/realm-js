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
import Realm, { UserState } from "realm";

import { adminCredentials, appBefore, baseUrl, syncPassword } from "../../hooks";
import { syncServerUsers } from "../../utils/sync-server-users";

type AnyUser = Realm.User;

function expectIsUser(user: Realm.User) {
  expect(user).to.be.an("object");
  expect(user.accessToken).to.be.a("string");
  expect(user.refreshToken).to.be.a("string");
  expect(user.id).to.be.a("string");
  expect(user).instanceOf(Realm.User);
}

function expectIsSameUser(value: AnyUser, user: AnyUser | null) {
  expectIsUser(value);
  expect(value.accessToken).equals(user?.accessToken);
  expect(value.id).equals(user?.id);
}

function expectUserFromAll(all: Record<string, AnyUser>, user: Realm.User) {
  expectIsSameUser(all[user.id], user);
}

/** The token issuer refuses an unknown user and a wrong password alike, so neither tells which users exist. */
async function expectInvalidPassword(login: Promise<Realm.User>) {
  const error = await login.catch((err) => err);
  expect(error).instanceOf(Error);
  expect(error.message).equals("invalid_grant");
  expect(error.code).equals(4349); // InvalidPassword
}

async function logIn(app: Realm.App, index = 0) {
  const user = await app.logIn(adminCredentials(index));
  expectIsUser(user);
  expectIsSameUser(user, app.currentUser);
  return user;
}

function removeExistingUsers(): void {
  beforeEach(async function (this: AppContext & Partial<UserContext>) {
    if (this.app) {
      const users = this.app.allUsers;
      for (const userId of Object.keys(this.app.allUsers)) {
        await this.app.removeUser(users[userId]);
      }
    }
  });
}

describe("User", () => {
  describe("username password", () => {
    appBefore();
    removeExistingUsers();

    it("login without username throws", async function (this: AppContext & RealmContext) {
      //@ts-expect-error username cannot be undefined.
      expect(() => Realm.Credentials.usernamePassword({ username: undefined, password: "password" })).throws(
        "Expected 'username' to be a string, got undefined",
      );
    });

    it("login without password throws", async function (this: AppContext & RealmContext) {
      const username = new Realm.BSON.UUID().toHexString();
      //@ts-expect-error password cannot be undefined.
      expect(() => Realm.Credentials.usernamePassword({ username, password: undefined })).throws(
        "Expected 'password' to be a string, got undefined",
      );
    });

    it("login with non existing user throws", async function (this: AppContext & RealmContext) {
      const credentials = Realm.Credentials.usernamePassword("no-such-user", "password");
      await expectInvalidPassword(this.app.logIn(credentials));
      expect(this.app.currentUser).to.be.null;
    });

    it("login with wrong password throws", async function (this: AppContext & RealmContext) {
      const credentials = Realm.Credentials.usernamePassword(syncServerUsers.admins[0], `${syncPassword}-wrong`);
      await expectInvalidPassword(this.app.logIn(credentials));
      expect(this.app.currentUser).to.be.null;
    });

    it("login and logout works", async function (this: AppContext & RealmContext) {
      const user = await logIn(this.app);
      expect(user.isLoggedIn).to.be.true;
      await user.logOut();
      // Is now logged out.
      expect(user.isLoggedIn).to.be.false;
      expect(this.app.currentUser).to.be.null;
    });

    it("can log in with credentials given as an object", async function (this: AppContext & RealmContext) {
      const credentials = Realm.Credentials.usernamePassword({
        username: syncServerUsers.admins[0],
        password: syncPassword,
      });
      const user = await this.app.logIn(credentials);
      expectIsSameUser(user, this.app.currentUser);
      await user.logOut();
    });
  });

  describe("properties and methods", () => {
    appBefore();
    removeExistingUsers();

    it("can fetch allUsers", async function (this: AppContext & RealmContext) {
      let all = this.app.allUsers;
      expect(Object.keys(all).length).equals(0, "Noone to begin with");

      const user1 = await logIn(this.app, 0);
      all = this.app.allUsers;
      expect(Object.keys(all).length).equals(1, "One user");
      expectUserFromAll(all, user1);
      const user2 = await logIn(this.app, 1);
      all = this.app.allUsers;
      expect(Object.keys(all).length).equals(2, "Two users");
      // NOTE: the list of users is in latest-first order.
      expectUserFromAll(all, user2);
      expectUserFromAll(all, user1);

      await user2.logOut();
      all = this.app.allUsers;
      expectUserFromAll(all, user2);
      expectUserFromAll(all, user1);
      expect(user2.isLoggedIn).to.be.false;
      expect(user1.isLoggedIn).to.be.true;
      expect(Object.keys(all).length).equals(2, "still holds references to both users");

      await user1.logOut();
      all = this.app.allUsers;
      expect(user1.isLoggedIn).to.be.false;
      expect(user2.isLoggedIn).to.be.false;
      expect(Object.keys(all).length).equals(2, "still holds references to both users");
    });

    it("can fetch currentUser", async function (this: AppContext & RealmContext) {
      expect(this.app.currentUser).to.be.null;

      const firstUser = await logIn(this.app, 0);
      expectIsSameUser(firstUser, this.app.currentUser);
      const secondUser = await logIn(this.app, 1);
      expectIsSameUser(secondUser, this.app.currentUser); // the most recently logged in user is considered current
      await secondUser.logOut();
      expectIsSameUser(firstUser, this.app.currentUser); // auto change back to another logged in user
      await firstUser.logOut();
      expect(this.app.currentUser).to.be.null;
    });

    it("can remove a user", async function (this: AppContext & RealmContext) {
      expect(this.app.currentUser, "No users").to.be.null;

      const user1 = await logIn(this.app);
      expect(user1.isLoggedIn).to.be.true;

      await this.app.removeUser(user1);
      expect(user1.isLoggedIn).to.be.false;
      expect(Object.keys(this.app.allUsers)).to.have.lengthOf(0);

      // Expect that the user can still log in
      const user2 = await logIn(this.app);
      expect(user2.isLoggedIn).to.be.true;

      await user2.logOut();
    });

    it("double login", async function (this: AppContext & RealmContext) {
      expect(this.app.currentUser, "No users").to.be.null;

      const user1 = await logIn(this.app);
      const user2 = await logIn(this.app);
      expect(user1.id).equals(user2.id);
      expect(Object.keys(this.app.allUsers)).to.have.lengthOf(1);

      await user2.logOut();
      await user1.logOut();
    });

    it("can switch user", async function (this: Mocha.Context & AppContext & RealmContext) {
      expect(this.app.currentUser).to.be.null;
      expect(Object.keys(this.app.allUsers)).to.have.lengthOf(0);

      const user1 = await logIn(this.app, 0);
      const user2 = await logIn(this.app, 1);

      expect(this.app.currentUser?.id).to.equal(user2.id);
      expect(Object.keys(this.app.allUsers)).to.have.lengthOf(2);

      this.app.switchUser(user1);

      expect(this.app.currentUser?.id).to.equal(user1.id);
      expect(Object.keys(this.app.allUsers)).to.have.lengthOf(2);
      await user1.logOut();
    });

    it("throws when switching to a logged out user", async function (this: Mocha.Context & AppContext & RealmContext) {
      expect(this.app.currentUser).to.be.null;
      expect(Object.keys(this.app.allUsers)).to.have.lengthOf(0);

      const user1 = await logIn(this.app, 0);
      const user2 = await logIn(this.app, 1);

      expect(this.app.currentUser?.id).to.equal(user2.id);

      await user1.logOut();
      expect(() => this.app.switchUser(user1)).to.throw("User is no longer valid or is logged out");

      await user2.logOut();
    });

    it("notifies listeners when logged out", async function (this: AppContext & RealmContext) {
      const user = await logIn(this.app);
      let calls = 0;
      user.addListener(() => calls++);
      await user.logOut();
      expect(calls).to.be.greaterThan(0);
      user.removeAllListeners();
    });

    describe("state", () => {
      it("can fetch state when logged in", async function (this: AppContext & RealmContext) {
        expect(this.app.currentUser).to.be.null;
        const user = await logIn(this.app);
        expect(user.state).to.equal(UserState.LoggedIn);
      });

      it("can fetch state when logged out", async function (this: AppContext & RealmContext) {
        const user = await logIn(this.app);
        await user.logOut();
        expect(user.state).to.equal(UserState.LoggedOut);
      });

      it("can fetch state when removed", async function (this: AppContext & RealmContext) {
        const user = await logIn(this.app);
        await this.app.removeUser(user);
        expect(user.state).to.equal(UserState.Removed);
      });
    });
  });

  describe("currentUser", () => {
    appBefore();

    it("persists currentUser on opening the app", async function (this: AppContext & RealmContext) {
      const user = await this.app.logIn(adminCredentials());
      const appId = this.app.id;

      //@ts-expect-error Wanting to prove that a completely new app instance will still return the current logged in user
      delete this.app;
      this.app = new Realm.App({ id: appId, baseUrl: baseUrl as string });

      const currentUser = this.app.currentUser;
      expect(currentUser).not.to.be.null;
      expect(user.id).to.equal(currentUser?.id);
    });
  });
});
