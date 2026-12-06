const test = require("node:test");
const assert = require("node:assert/strict");
const store = require("../src/services/userStore");
const router = require("../src/routes/mobileRoutes");
function invoke(method, path, body) {
  const route = router.stack.find(
    (layer) => layer.route?.path === path && layer.route.methods[method],
  ).route;
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(value) {
        resolve({ status: this.statusCode, body: value });
      },
    };
    route.stack
      .at(-1)
      .handle(
        {
          body,
          identity: { user: { id: "verified-user", phone: "919876543210" } },
        },
        res,
        reject,
      );
  });
}
test("onboarding binds profile to verified phone and ignores admin communications field", async () => {
  store.claimProfile = async () => null;
  let captured;
  store.createResident = async (data, id) => {
    captured = { data, id };
    return { id: "new-profile" };
  };
  const response = await invoke("post", "/profile", {
    name: "Resident",
    address: "Home",
    locality: "Area",
    street: "Street",
    pincode: "560001",
    latitude: 12,
    longitude: 77,
    phoneNumber: "+919999999999",
    communicationsEnabled: true,
  });
  assert.equal(response.status, 201);
  assert.equal(captured.id, "verified-user");
  assert.equal(captured.data.phoneNumber, "+919876543210");
  assert.equal(captured.data.communicationsEnabled, undefined);
});
test("editing targets the authenticated profile rather than a submitted resident ID", async () => {
  let lookup, updated;
  store.getByAuth = async (id) => {
    lookup = id;
    return { id: "owned-profile" };
  };
  store.updateResident = async (id, data) => {
    updated = { id, data };
    return { id };
  };
  const response = await invoke("patch", "/profile", {
    id: "someone-else",
    name: "Changed",
    phoneNumber: "+919999999999",
    communicationsEnabled: true,
  });
  assert.equal(response.status, 200);
  assert.equal(lookup, "verified-user");
  assert.equal(updated.id, "owned-profile");
  assert.equal(updated.data.phoneNumber, undefined);
  assert.equal(updated.data.communicationsEnabled, undefined);
});
test("onboarding refuses incomplete collection addresses", async () => {
  store.claimProfile = async () => null;
  const response = await invoke("post", "/profile", { name: "Resident" });
  assert.equal(response.status, 400);
});
