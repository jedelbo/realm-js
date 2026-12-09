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
import Realm, { BSON, SessionStopPolicy } from "realm";
import path from "node:path";
import os from "node:os";
import { existsSync } from "node:fs";

import { appBefore, authenticateUserBefore } from "../hooks";

const getAbsolutePath = () => os.tmpdir() + path.sep + new BSON.UUID().toHexString();
const getRelativePath = () => "testFiles" + path.sep + new BSON.UUID().toHexString();

const schema = {
  name: "MixedClass",
  primaryKey: "_id",
  properties: {
    _id: "objectId",
    value: "mixed?",
  },
};

describe("path configuration (local)", function () {
  it("relative path", function () {
    const filename = getRelativePath();
    const realm = new Realm({ path: filename, schema: [schema] });
    const realmPath = realm.path;
    expect(realmPath.endsWith(filename)).to.be.true;
    realm.close();
    Realm.deleteFile({ path: realmPath });
  });

  it("absolute path", function () {
    const filename = getAbsolutePath();
    const realm = new Realm({ path: filename, schema: [schema] });
    const realmPath = realm.path;
    expect(realmPath).to.equal(filename);
    realm.close();
    Realm.deleteFile({ path: realmPath });
  });
});

describe("app configuration of root directory", async function () {
  this.timeout(60_000);
  const tmpdir = getAbsolutePath();
  appBefore({ baseFilePath: tmpdir });
  authenticateUserBefore();

  it("directory and file created where expected", async function (this: AppContext & UserContext) {
    expect(existsSync(tmpdir)).to.be.true; // appBefore will create `tmpdir`
    const config: Realm.Configuration = {
      schema: [schema],
      sync: {
        // @ts-expect-error Using an internal API
        _sessionStopPolicy: SessionStopPolicy.Immediately,
        user: this.user,
      },
    };
    const realm = new Realm(config);
    expect(existsSync(tmpdir)).to.be.true;
    // The Realm of the default partition
    expect(realm.path).equals(path.join(tmpdir, "realm-sync", this.app.id, this.user.id, "default.realm"));
    realm.close();
    Realm.deleteFile(config);
  });
});

describe("path configuration (partition based sync)", function () {
  appBefore();
  authenticateUserBefore();

  it("absolute path", async function () {
    const filename = getAbsolutePath();
    const realm = await Realm.open({
      path: filename,
      schema: [schema],
      sync: {
        user: this.user,
      },
    });
    expect(realm.path).to.equal(filename);
    expect(Realm.exists({ path: filename })).to.be.true;
    realm.close();
    Realm.deleteFile({ path: filename });
  });

  it("relative path", async function () {
    const filename = getRelativePath();
    const realm = await Realm.open({
      path: filename,
      schema: [schema],
      sync: {
        user: this.user,
      },
    });
    // Realm Core will add a ".realm" suffix and url encode the path, if path is relative and sync is configured
    const realmPath = realm.path;
    expect(Realm.exists({ path: realmPath })).to.be.true;
    realm.close();
    Realm.deleteFile({ path: realmPath });
  });
});

describe("path configuration (flexible sync)", function () {
  appBefore({}, { flexibleSync: true });
  authenticateUserBefore();

  it("absolute path", async function () {
    this.longTimeout();
    const filename = getAbsolutePath();
    const realm = await Realm.open({
      path: filename,
      schema: [schema],
      sync: {
        flexible: true,
        user: this.user,
      },
    });
    expect(realm.path).to.equal(filename);
    expect(Realm.exists({ path: filename })).to.be.true;
    realm.close();
    Realm.deleteFile({ path: filename });
  });

  it("relative path", async function () {
    this.longTimeout();
    const filename = getRelativePath();
    const realm = await Realm.open({
      path: filename,
      schema: [schema],
      sync: {
        flexible: true,
        user: this.user,
      },
    });
    // Realm Core will add a ".realm" suffix and url encode the path, if path is relative and sync is configured
    const realmPath = realm.path;
    expect(Realm.exists({ path: realmPath })).to.be.true;
    realm.close();
    Realm.deleteFile({ path: realmPath });
  });
});
