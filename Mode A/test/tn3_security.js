"use strict";

require("../../utils/tn3/tn3SecurityScenario")
  .main("A")
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("TN3 security failed:", error.stack ?? error.message);
    process.exit(1);
  });
