// Explicit one-time import; passwords and device tokens are intentionally excluded.
require("dotenv").config();
const store = require("../src/services/userStore");
const { RESIDENTS, DRIVER_IDS } = require("../src/config/hardcodedUsers");
(async () => {
  for (const resident of RESIDENTS) {
    if (!(await store.getResidentByPhone(resident.phoneNumber || resident.id)))
      await store.createResident({
        ...resident,
        phoneNumber: resident.phoneNumber || resident.id,
      });
  }
  for (const id of DRIVER_IDS) {
    if (!(await store.isValidDriver(id))) await store.addDriver(id);
  }
  console.log(
    "Import complete. Add rider phone numbers in the admin panel before rider login.",
  );
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
